// A new work order and its Planner: the dashboard's "Planejar" and the scheduler's auto intake. planWorkOrder refuses
// first (nothing written, no Herdr call), then writes `<workflows>/<ticket>/state.md` (status planning), opens the
// space `<client> · <ticket> <title>` (a project: `<client> · <title>`, shape parent) in the repo, records it in .runner/spaces.json, starts the Planner in the space's
// `plano` tab on the account, and closes the placeholder tab. A failed space or session marks the state `failed`.
import { existsSync } from "node:fs";
import { mkdir, rename, rm, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";
import { plannerPrompt } from "../runner/prompts";
import { listAccounts, type Account } from "./accounts";
import { canSend } from "./auth";
import { knownRepos, normRepo } from "./client-settings";
import {
  closeTab,
  listSpaces,
  openSession,
  openSpace,
  PLAN_TAB,
  readSpaces,
  reasonOf,
  spaceName,
  terminalName,
  writeSpaces,
} from "./herdr";
import { createLinear } from "./linear";
import { workflowsRoot } from "./paths";
import { resolveLink, type LinkDeps, type PlanLinkError } from "./plan-link";
import { linearToken, linearWorkspace, sessionEnvFrom, shortcutToken, shortcutWorkspace } from "./secrets";
import { createShortcut } from "./shortcut";
import { readStates, type State } from "./sources/states";
import { stamp, updateState } from "./state-write";

export type IntakeInput = {
  ticket: string;
  title: string;
  url: string | null;
  type?: string; // feature (default) | bug
  kind?: "issue" | "project" | "other"; // default issue; a project is a parent, any other value an issue
  account: string;
  repo: string;
  request: string;
  autoIntake: boolean;
  model?: string;
  effort?: string; // low | medium | high (default) | xhigh | max
};
export type IntakeDeps = {
  workflows: string;
  now: Date;
  readStates: () => Promise<State[]>;
  listAccounts: () => Promise<Account[]>;
  knownRepos: () => Promise<string[]>;
  listSpaces: typeof listSpaces;
  openSpace: typeof openSpace;
  openSession: typeof openSession;
  closeTab: typeof closeTab;
  sessionEnvFrom: (account: string) => Promise<Record<string, string[]>>;
};
export type IntakeError = "bad_input" | "unknown_account" | "unknown_repo" | "exists" | "hc_failed";
export type IntakeResult = { ok: true; id: string; address: string } | { error: IntakeError };

export const EFFORTS = ["low", "medium", "high", "xhigh", "max"] as const;
const TICKET = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;
const WORD = /^[A-Za-z0-9][A-Za-z0-9._-]*$/;
const CONTROL = /[\u0000-\u001f\u007f]/;

// The real dependencies, `now` taken at the call.
export const intakeDeps = (): IntakeDeps & LinkDeps => ({
  workflows: workflowsRoot(),
  now: new Date(),
  readStates,
  listAccounts,
  knownRepos,
  listSpaces,
  openSpace,
  openSession,
  closeTab,
  sessionEnvFrom,
  linearWorkspace,
  linearToken,
  createLinear,
  shortcutWorkspace,
  shortcutToken,
  createShortcut,
});

const badInput = (i: IntakeInput) =>
  typeof i.ticket !== "string" ||
  !TICKET.test(i.ticket) ||
  typeof i.title !== "string" ||
  !i.title.trim() ||
  CONTROL.test(i.title) ||
  (i.url !== null && (typeof i.url !== "string" || !/^https?:\/\/\S+$/i.test(i.url) || CONTROL.test(i.url))) ||
  (i.type !== undefined && i.type !== "feature" && i.type !== "bug") ||
  (i.model != null && (typeof i.model !== "string" || !WORD.test(i.model))) ||
  (i.effort != null && !(EFFORTS as readonly unknown[]).includes(i.effort)) ||
  typeof i.request !== "string";

// The state file as the Planner and the parser read it. The title is double-quoted: the parser strips one pair.
const stateText = (i: IntakeInput, repo: string, now: Date) => {
  const t = stamp(now);
  return `---
ticket: ${i.ticket}
title: "${i.title}"
url: ${i.url ?? "none"}
kind: work_order
shape: ${i.kind === "project" ? "parent" : "single"}
parent: none
depends_on: none
score: none
type: ${i.type ?? "feature"}
repo: ${repo}
worktree: none
planner: ${terminalName("planner", i.ticket)}
lead: none
client: ${i.account}
auto: ${i.autoIntake === true}
pr: none
status: planning
updated: ${t}
---

## Score

## Planned files

## Needs you

## Answered

## Decisions

## Files touched

## Log

- ${t} planning: plan requested (${i.autoIntake === true ? "auto intake" : "dashboard"})
`;
};

export async function planWorkOrder(input: IntakeInput, deps: IntakeDeps = intakeDeps()): Promise<IntakeResult> {
  if (badInput(input)) return { error: "bad_input" };
  const account = (await deps.listAccounts()).find((a) => a.name === input.account);
  if (!account) return { error: "unknown_account" };
  const repo = typeof input.repo === "string" ? normRepo(input.repo) : "";
  if (!repo.startsWith("/") || repo === normRepo(homedir()) || !(await deps.knownRepos()).some((r) => normRepo(r) === repo)) return { error: "unknown_repo" };
  const { ticket } = input;
  const dir = join(deps.workflows, ticket);
  if (existsSync(dir) || (await deps.readStates()).some((s) => s.ticket === ticket)) return { error: "exists" };

  // (a) the state file, atomically: a reader never sees half of it; a folder made meanwhile is `exists`.
  const file = join(dir, "state.md");
  try {
    await mkdir(deps.workflows, { recursive: true });
    await mkdir(dir);
  } catch {
    return { error: "exists" };
  }
  const tmp = join(dir, `.state.md.${process.pid}.tmp`);
  await writeFile(tmp, stateText(input, repo, deps.now), { flag: "wx" });
  await rename(tmp, file).catch(async (e) => {
    await rm(tmp, { force: true });
    throw e;
  });

  try {
    // (b) the space, recorded before the session opens, so the scheduler's Leads find it.
    const opened = await deps.openSpace({ name: spaceName(input.account, input.kind === "project" ? input.title : `${ticket} ${input.title}`), folder: repo });
    await writeSpaces(deps.workflows, { ...(await readSpaces(deps.workflows)), [ticket]: opened.space });
    // (c) the Planner, in the space's `plano` tab, on the chosen account.
    const { address } = await deps.openSession({
      space: opened.space,
      tab: PLAN_TAB,
      name: terminalName("planner", ticket),
      cwd: repo,
      role: "planner",
      ticket,
      client: input.account,
      configDir: account.configDir,
      defaultAccount: account.default,
      agent: "opus-high-planner",
      model: input.model ?? undefined,
      effort: input.effort ?? undefined,
      envFrom: await deps.sessionEnvFrom(input.account),
      prompt: plannerPrompt({
        ticket,
        stateFile: file,
        title: input.title,
        url: input.url,
        type: input.type ?? "feature",
        repo,
        worktree: null,
        request: input.request,
        autoIntake: input.autoIntake === true,
      }),
    });
    // (d) the placeholder tab the app opened with the space; an empty tab left behind is harmless.
    await deps.closeTab(opened.tab).catch(() => {});
    return { ok: true, id: ticket, address };
  } catch (e) {
    // The folder stays: a second request for the ticket is `exists` (a retry is a later feature).
    await updateState(file, { fields: { status: "failed" }, log: `failed: could not open the Planner: ${reasonOf(e)}` }, deps.now).catch(() => {});
    return { error: "hc_failed" };
  }
}

// The Planejar action: the owner check, then the link, then a plan on the account the USER chose (AC6). A plan the
// user asked for always waits for approval (AC20): autoIntake false, whatever the input says.
export async function planFromLink(
  input: { url: string; account: string; repo: string; model?: string; effort?: string; headers: Headers | Record<string, string> },
  deps: IntakeDeps & LinkDeps = intakeDeps(),
): Promise<IntakeResult | { error: "forbidden" | PlanLinkError }> {
  if (!canSend(input.headers)) return { error: "forbidden" };
  const link = await resolveLink(input.url, deps);
  if ("error" in link) return link;
  return planWorkOrder(
    {
      ticket: link.ticket,
      title: link.title,
      url: link.url,
      kind: link.kind,
      account: input.account,
      repo: input.repo,
      request: `${link.title} ${link.url}`,
      autoIntake: false,
      model: input.model,
      effort: input.effort,
    },
    deps,
  );
}

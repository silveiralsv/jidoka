// A new work order and its Planner: the dashboard's "Planejar" and the scheduler's auto intake. planWorkOrder refuses
// first (nothing written, no Herdr call), then writes `<workflows>/<ticket>/state.md` (status planning), opens the
// space `<client> · <ticket> <title>` in the repo, records it in .runner/spaces.json, starts the Planner in the space's
// `plano` tab on the account, and closes the placeholder tab. A failed space or session marks the state `failed`.
// An org board's work order (no repo, the account's board has `home`): `repo: none`, the Planner runs in `home` and its
// brief lists the board's repos (reposOf); it picks the repo.
// joinPlan: a ticket of a project (lib/plan-match.ts) becomes a `ready` work order with `plan: <id>`, with no Planner,
// space or session; the scheduler holds it until that plan is registered (runner/decide.ts). A project itself is never
// planned here: its plan comes from outside jidoka.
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
  boardSpace,
  moveSpace,
  openSpace,
  PLAN_TAB,
  readSpaces,
  reasonOf,
  spaceName,
  tabName,
  terminalName,
  writeSpaces,
} from "./herdr";
import { createLinear } from "./linear";
import { planOf, type PlanRef } from "./plan-match";
import { boardOf, listBoards, reposOf, type Board } from "./boards";
import { workflowsRoot } from "./paths";
import { resolveLink, type LinkDeps, type PlanLinkError } from "./plan-link";
import { linearToken, linearWorkspace, sessionEnvFrom, shortcutToken, shortcutWorkspace } from "./secrets";
import { createShortcut } from "./shortcut";
import { execRun, type Run } from "./sources/run";
import { readStates, type State } from "./sources/states";
import { stamp, updateState } from "./state-write";

export type IntakeInput = {
  ticket: string;
  title: string;
  url: string | null;
  type?: string; // feature (default) | bug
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
  listBoards?: () => Promise<Board[]>; // left out: no boards, one space per work order
  openSpace: typeof openSpace;
  moveSpace?: typeof moveSpace;
  openSession: typeof openSession;
  closeTab: typeof closeTab;
  sessionEnvFrom: (account: string) => Promise<Record<string, string[]>>;
  run?: Run; // reposOf's git calls; default the real runner
};
export type IntakeError = "bad_input" | "unknown_account" | "unknown_repo" | "exists" | "hc_failed";
export type IntakeResult = { ok: true; id: string; address: string } | { error: IntakeError };
export type JoinResult = { ok: true; id: string; joined: string } | { error: IntakeError };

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
  listBoards,
  openSpace,
  moveSpace,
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

// The state file as the Planner and the parser read it. The title is double-quoted: the parser strips one pair. With
// `plan`, a ticket of that plan: ready at once, no Planner.
const stateText = (i: IntakeInput, repo: string, now: Date, plan?: string) => {
  const t = stamp(now);
  return `---
ticket: ${i.ticket}
title: "${i.title}"
url: ${i.url ?? "none"}
kind: work_order
plan: ${plan ?? "none"}
paused: none
depends_on: none
score: none
type: ${i.type ?? "feature"}
repo: ${repo}
worktree: none
planner: ${plan ? "none" : terminalName("planner", i.ticket)}
lead: none
client: ${i.account}
auto: ${i.autoIntake === true}
pr: none
status: ${plan ? "ready" : "planning"}
updated: ${t}
---

## Score

## Planned files

## Needs you

## Answered

## Decisions

## Files touched

## Log

- ${t} ${plan ? `ready: a ticket of the plan ${plan}` : `planning: plan requested (${i.autoIntake === true ? "auto intake" : "dashboard"})`}
`;
};

// The state file of a new work order, atomically: a reader never sees half of it. Null (`exists`) when the ticket has
// a folder or a state in any folder, or a folder made meanwhile.
async function writeNew(deps: IntakeDeps, ticket: string, text: string): Promise<string | null> {
  const dir = join(deps.workflows, ticket);
  if (existsSync(dir) || (await deps.readStates()).some((s) => s.ticket === ticket)) return null;
  const file = join(dir, "state.md");
  try {
    await mkdir(deps.workflows, { recursive: true });
    await mkdir(dir);
  } catch {
    return null;
  }
  const tmp = join(dir, `.state.md.${process.pid}.tmp`);
  await writeFile(tmp, text, { flag: "wx" });
  await rename(tmp, file).catch(async (e) => {
    await rm(tmp, { force: true });
    throw e;
  });
  return file;
}

export async function planWorkOrder(input: IntakeInput, deps: IntakeDeps = intakeDeps()): Promise<IntakeResult> {
  if (badInput(input)) return { error: "bad_input" };
  const account = (await deps.listAccounts()).find((a) => a.name === input.account);
  if (!account) return { error: "unknown_account" };
  const board = boardOf(input.account, (await deps.listBoards?.()) ?? []);
  // No repo on an org board: the Planner works in the board's `home` and picks the repo.
  const home = input.repo === "" && board?.home ? board.home : null;
  const repo = typeof input.repo === "string" ? normRepo(input.repo) : "";
  if (!home && (!repo.startsWith("/") || repo === normRepo(homedir()) || !(await deps.knownRepos()).some((r) => normRepo(r) === repo))) return { error: "unknown_repo" };
  // (a) the state file.
  const file = await writeNew(deps, input.ticket, stateText(input, home ? "none" : repo, deps.now));
  if (!file) return { error: "exists" };
  return openPlanner(input, account, board, home ? null : repo, file, deps);
}

// (b) to (d) of planWorkOrder for the work order whose state file is `file` (already `planning`): its space, its
// Planner on `account`, in `repo` (null: the board's `home`). A failed space or session marks the state `failed`.
async function openPlanner(input: IntakeInput, account: Account, board: Board | null, repo: string | null, file: string, deps: IntakeDeps): Promise<IntakeResult> {
  const { ticket } = input;
  const home = repo === null ? board!.home! : null;
  const cwd = home ?? repo!;
  try {
    // (b) the space, recorded before the session opens, so the scheduler's Leads find it: the board's one space, else
    // (an account in no board) a space of the work order's own.
    let opened: { space: string; tab: string | null };
    if (board) {
      const b = await boardSpace(deps.workflows, board, cwd, deps);
      opened = { space: b.space, tab: b.placeholder };
    } else {
      opened = await deps.openSpace({ name: spaceName(input.account, `${ticket} ${input.title}`), folder: cwd });
      await writeSpaces(deps.workflows, { ...(await readSpaces(deps.workflows)), [ticket]: opened.space });
    }
    // (c) the Planner, on the chosen account: in the `plano` tab of the work order's own space, or in a tab of the
    // board's space named with its ticket.
    const { address } = await deps.openSession({
      space: opened.space,
      tab: board ? tabName(ticket, `${PLAN_TAB} ${input.title}`) : PLAN_TAB,
      name: terminalName("planner", ticket),
      cwd,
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
        repo: repo ?? "none",
        worktree: null,
        request: input.request,
        autoIntake: input.autoIntake === true,
        repos: home ? await reposOf(board!, { run: deps.run ?? execRun }) : undefined,
      }),
    });
    // (d) the placeholder tab the app opened with the space; an empty tab left behind is harmless.
    if (opened.tab) await deps.closeTab(opened.tab).catch(() => {});
    return { ok: true, id: ticket, address };
  } catch (e) {
    // The folder stays: a second request for the ticket is `exists` (a retry is a later feature).
    await updateState(file, { fields: { status: "failed" }, log: `failed: could not open the Planner: ${reasonOf(e)}` }, deps.now).catch(() => {});
    return { error: "hc_failed" };
  }
}

// Planejar só este ticket (D1): a ticket that waits for its project's plan leaves the project (`plan: none`) and gets a
// plan of its own, in its own folder: `planning`, then its Planner on its account and repo. `s`: its state, `file`: its
// state.md, `account`: the account it was made on. The caller checks that it waits.
export async function planAlone(s: State, file: string, accountName: string | null, deps: IntakeDeps = intakeDeps()): Promise<IntakeResult> {
  const account = (await deps.listAccounts()).find((a) => a.name === accountName);
  if (!account) return { error: "unknown_account" };
  const board = boardOf(account.name, (await deps.listBoards?.()) ?? []);
  if (!s.repo && !board?.home) return { error: "unknown_repo" };
  const input: IntakeInput = { ticket: s.ticket, title: s.title ?? s.ticket, url: s.url, type: s.type ?? undefined, account: account.name, repo: s.repo ?? "", request: `${s.title ?? s.ticket}${s.url ? ` ${s.url}` : ""}`, autoIntake: false };
  await updateState(file, { fields: { plan: "none", status: "planning", planner: terminalName("planner", s.ticket) }, log: "planning: plan requested for this ticket alone (dashboard)" }, deps.now);
  return openPlanner(input, account, board, s.repo, file, deps);
}

// A ready work order of the plan `plan` on the ticket's own repo (`""`: none): the same refusals as planWorkOrder (but
// the repo), then the state file only. `client` is the input's account, `auto` as given.
export async function joinPlan(input: IntakeInput, plan: string, deps: IntakeDeps = intakeDeps()): Promise<JoinResult> {
  if (badInput(input) || !TICKET.test(plan) || (typeof input.repo === "string" && CONTROL.test(input.repo))) return { error: "bad_input" };
  if (!(await deps.listAccounts()).some((a) => a.name === input.account)) return { error: "unknown_account" };
  const repo = typeof input.repo === "string" && input.repo ? normRepo(input.repo) : "none";
  const file = await writeNew(deps, input.ticket, stateText(input, repo, deps.now, plan));
  return file ? { ok: true, id: input.ticket, joined: plan } : { error: "exists" };
}

// The last step of a Planejar of a ticket (planAssignedTicket, planNotificationItem, planTask): a ticket of a project
// joins its plan (planOf: the open record, or the id that has no record yet) on its own repo, or none when `repo` is
// not a string; else it gets a plan of its own on `repo`. A `repo` that is not a string is the answer when there is no
// repo (a question or an error): it comes back as it is.
export async function joinOrPlan<R extends string | object>(
  plan: Omit<IntakeInput, "repo">,
  repo: R,
  ticket: PlanRef,
  states: State[],
  steps: { planWorkOrder: (input: IntakeInput) => Promise<IntakeResult>; joinPlan: (input: IntakeInput, plan: string) => Promise<JoinResult> },
): Promise<IntakeResult | JoinResult | Exclude<R, string>> {
  const id = planOf(ticket, states);
  if (id) return steps.joinPlan({ ...plan, repo: typeof repo === "string" ? repo : "" }, id);
  return typeof repo === "string" ? steps.planWorkOrder({ ...plan, repo }) : (repo as Exclude<R, string>);
}

// The Planejar action: the owner check, then the link, then a plan on the account the USER chose (AC6). A plan the
// user asked for always waits for approval (AC20): autoIntake false, whatever the input says. A ticket of a project
// joins its plan instead (joinOrPlan); a project or epic link is refused: its plan comes from outside jidoka.
export async function planFromLink(
  input: { url: string; account: string; repo: string; model?: string; effort?: string; headers: Headers | Record<string, string> },
  deps: IntakeDeps & LinkDeps = intakeDeps(),
): Promise<IntakeResult | JoinResult | { error: "forbidden" | "project_needs_plan" | PlanLinkError }> {
  if (!canSend(input.headers)) return { error: "forbidden" };
  const link = await resolveLink(input.url, deps);
  if ("error" in link) return link;
  if (link.kind === "project") return { error: "project_needs_plan" };
  const plan = {
    ticket: link.ticket,
    title: link.title,
    url: link.url,
    account: input.account,
    request: `${link.title} ${link.url}`,
    autoIntake: false,
    model: input.model,
    effort: input.effort,
  };
  return joinOrPlan(plan, input.repo, link, await deps.readStates(), { planWorkOrder: (i) => planWorkOrder(i, deps), joinPlan: (i, p) => joinPlan(i, p, deps) });
}

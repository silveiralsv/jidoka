// Runs ONE action of decide() through injected dependencies: the Herdr module, updateState and a command runner.
// start_lead goes worktree -> space -> state file -> session, so a failure before the session writes nothing, and a
// failed session puts the work order back to `ready`.
import { existsSync } from "node:fs";
import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import type { Account } from "../lib/accounts";
import { spaceName, tabName, terminalName, type closeTab, type findSession, type listSpaces, type openSession, type openSpace } from "../lib/herdr";
import { hc } from "../lib/sources/herdr";
import type { Run } from "../lib/sources/run";
import { stateByTicket, type State } from "../lib/sources/states";
import type { updateState } from "../lib/state-write";
import type { Action } from "./decide";
import { leadPrompt } from "./prompts";

// The only place that names the sweep script (a later ticket moves it).
export const SWEEP_SCRIPT = fileURLToPath(new URL("../../skills/jidoka/worktree-sweep.sh", import.meta.url));

export type ApplyCtx = {
  workflows: string; // the workflows root
  now: Date;
  readStates: () => Promise<State[]>;
  updateState: typeof updateState;
  clientOf: (repo: string | null) => string | null;
  onPrOpen: (repo: string) => string | null; // the repo's saved post-PR skill
  sessionEnvFrom: (client: string) => Promise<Record<string, string[]>>; // the commands that set the client's session variables
  listAccounts: () => Promise<Account[]>;
  findSession: typeof findSession;
  listSpaces: typeof listSpaces;
  openSpace: typeof openSpace;
  openSession: typeof openSession;
  closeTab: typeof closeTab;
  run: Run;
};

// The first line of an error, without the command line of a failed `hc run`: it carries the prompt and the env. Any
// other `KEY=value` left in it becomes `KEY=***`: the value could be a token.
export const reasonOf = (e: unknown) =>
  (e instanceof Error ? e.message : String(e))
    .split(/\r?\n/)[0]
    .replace(/Command failed:.*/, "command failed")
    .replace(/\b([A-Z_][A-Z0-9_]*)=\S+/g, "$1=***")
    .trim();

// <workflows>/.runner/spaces.json: root work order -> the Herdr space its Leads open in.
const spacesFile = (ctx: ApplyCtx) => join(ctx.workflows, ".runner", "spaces.json");
async function readSpaces(ctx: ApplyCtx): Promise<Record<string, string>> {
  try {
    return JSON.parse(await readFile(spacesFile(ctx), "utf8"));
  } catch {
    return {};
  }
}
async function writeSpaces(ctx: ApplyCtx, map: Record<string, string>) {
  await mkdir(join(ctx.workflows, ".runner"), { recursive: true });
  const tmp = `${spacesFile(ctx)}.${process.pid}.tmp`;
  await writeFile(tmp, `${JSON.stringify(map, null, 2)}\n`);
  await rename(tmp, spacesFile(ctx));
}

// `<repo>-<slug>`, as the CTO made it: reused when it exists, else a detached checkout of the origin's default branch.
async function worktree(ctx: ApplyCtx, repo: string, path: string) {
  if (existsSync(path)) return;
  await ctx.run("git", ["-C", repo, "fetch", "-q", "origin"]);
  const head = () => ctx.run("git", ["-C", repo, "symbolic-ref", "--short", "refs/remotes/origin/HEAD"]).then((s) => s.trim());
  // A repo without origin/HEAD (made with `git remote add`) gets it from the remote once.
  const ref = await head().catch(async () => {
    await ctx.run("git", ["-C", repo, "remote", "set-head", "origin", "--auto"]);
    return head();
  });
  if (!ref) throw new Error(`no default branch for ${repo}`);
  await ctx.run("git", ["-C", repo, "worktree", "add", "--detach", path, ref]);
}

async function startLead(ticket: string, ctx: ApplyCtx) {
  // hc down rejects here: it is never taken for "no session" (AC17).
  if (await ctx.findSession({ ticket, role: "lead" })) return;
  const states = await ctx.readStates();
  const byTicket = stateByTicket(states);
  const s = byTicket.get(ticket);
  if (!s) throw new Error("no state file");
  if (s.status !== "ready") return; // changed since the decision (cancelled, or started by hand)
  const client = ctx.clientOf(s.repo);
  if (!s.repo || !client) throw new Error("the repo has no client");
  const configDir = (await ctx.listAccounts()).find((a) => a.name === client)?.configDir;
  if (!configDir) throw new Error(`no account named ${client}`);
  const envFrom = await ctx.sessionEnvFrom(client);

  const repo = s.repo;
  const name = terminalName("lead", ticket);
  const wt = `${repo}-${ticket.toLowerCase()}`;
  const root = s.shape === "child" && s.parent ? s.parent : ticket;
  // A child's plan is its parent's: the folder of that name, else the folder of that ticket.
  const rootState = root === ticket ? s : (states.find((x) => x.folder === root) ?? byTicket.get(root));
  const rootTitle = rootState?.title ?? s.title ?? ticket;
  const stateFile = join(ctx.workflows, s.folder, "state.md");

  await worktree(ctx, repo, wt);

  // The root's space while the app still has it, else a new one; its placeholder tab closes once the Lead is in.
  const map = await readSpaces(ctx);
  let space = map[root];
  let placeholder: string | null = null;
  if (!space || !(await ctx.listSpaces()).some((x) => x.id === space)) {
    const opened = await ctx.openSpace({ name: spaceName(client, rootTitle), folder: repo });
    space = opened.space;
    placeholder = opened.tab;
    await writeSpaces(ctx, { ...map, [root]: space });
  }

  await ctx.updateState(stateFile, { fields: { lead: name, worktree: wt, status: "running" }, log: `lead started: ${name}` }, ctx.now);
  try {
    await ctx.openSession({
      space,
      tab: tabName(ticket, s.title ?? ticket),
      name,
      cwd: wt,
      role: "lead",
      ticket,
      client,
      configDir,
      envFrom,
      prompt: leadPrompt({
        ticket,
        stateFile,
        plan: join(ctx.workflows, rootState?.folder ?? root, "plan.md"),
        title: s.title ?? ticket,
        url: s.url,
        type: s.type,
        repo,
        worktree: wt,
        postPrSkill: ctx.onPrOpen(repo),
      }),
    });
  } catch (e) {
    const reason = reasonOf(e);
    await ctx.updateState(stateFile, { fields: { status: "ready" }, log: `lead failed to start: ${reason}` }, ctx.now).catch(() => {});
    throw new Error(reason);
  }
  // An empty tab left behind is harmless: the Lead is open either way.
  if (placeholder) await ctx.closeTab(placeholder).catch(() => {});
}

export async function apply(action: Action, ctx: ApplyCtx): Promise<void> {
  switch (action.type) {
    case "start_lead":
      return startLead(action.ticket, ctx);
    case "set_status": {
      const folder = stateByTicket(await ctx.readStates()).get(action.ticket)?.folder ?? action.ticket;
      return ctx.updateState(join(ctx.workflows, folder, "state.md"), { fields: { status: action.status }, log: action.log }, ctx.now);
    }
    case "close_session":
      // Never --force.
      await ctx.run(hc(), ["kill", action.address]);
      await ctx.run(hc(), ["rm", action.address]);
      return;
    case "sweep_worktrees":
      await ctx.run("bash", [SWEEP_SCRIPT, action.repo]);
      return;
  }
}

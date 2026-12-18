// Runs ONE action of decide() through injected dependencies: the Herdr module, updateState and a command runner.
// start_lead goes worktree -> space -> state file -> session, so a failure before the session writes nothing, and a
// failed session puts the work order back to `ready`.
import { existsSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import type { Account } from "../lib/accounts";
import type { Board } from "../lib/boards";
import { boardSpace, LEAD_TAB, readSpaces, reasonOf, spaceName, tabName, terminalName, writeSpaces, type closeTab, type findSession, type listSpaces, type moveSpace, type openSession, type openSpace } from "../lib/herdr";
import { hc } from "../lib/sources/herdr";
import type { Run } from "../lib/sources/run";
import { stateByTicket, type State } from "../lib/sources/states";
import { stamp, type updateState } from "../lib/state-write";
import { planRecordOf, repoOf, stackBase, type Action } from "./decide";
import { leadPrompt } from "./prompts";

// The only place that names the sweep script.
export const SWEEP_SCRIPT = fileURLToPath(new URL("./worktree-sweep.sh", import.meta.url));

export type ApplyCtx = {
  workflows: string; // the workflows root
  now: Date;
  readStates: () => Promise<State[]>;
  updateState: typeof updateState;
  clientOf: (repo: string | null) => string | null;
  postPrSkill: (account: string, repo: string) => string | null; // the post-PR skill of the client's repos
  sessionEnvFrom: (client: string) => Promise<Record<string, string[]>>; // the commands that set the client's session variables
  listAccounts: () => Promise<Account[]>;
  boardOf?: (client: string) => Board | null; // the client's board: its sessions share one space
  findSession: typeof findSession;
  listSpaces: typeof listSpaces;
  openSpace: typeof openSpace;
  moveSpace?: typeof moveSpace; // puts a new board head at the top of the list
  openSession: typeof openSession;
  closeTab: typeof closeTab;
  run: Run;
};

// `<repo>-<ticket>`, next to the repo: reused when it exists, else a detached checkout of the origin's default branch,
// or of `base` (a stacked work order: the branch of the pull request it builds on).
async function worktree(ctx: ApplyCtx, repo: string, path: string, base?: string) {
  if (existsSync(path)) return;
  await ctx.run("git", ["-C", repo, "fetch", "-q", "origin"]);
  if (base) return void (await ctx.run("git", ["-C", repo, "worktree", "add", "--detach", path, `origin/${base}`]));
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
  const repo = repoOf(s, states);
  const client = ctx.clientOf(repo);
  if (!repo || !client) throw new Error("the repo has no client");
  const account = (await ctx.listAccounts()).find((a) => a.name === client);
  if (!account) throw new Error(`no account named ${client}`);
  const envFrom = await ctx.sessionEnvFrom(client);

  const name = terminalName("lead", ticket);
  const wt = `${repo}-${ticket.toLowerCase()}`;
  // A ticket with a plan runs its plan record's plan.md; any other its own.
  const planFolder = planRecordOf(s, states)?.folder ?? s.folder;
  const stateFile = join(ctx.workflows, s.folder, "state.md");
  // Paused before (the user's line or the Lead's note): the Lead continues from the Log and the worktree.
  const pausedAt = [...(await readFile(stateFile, "utf8")).matchAll(/^- (\S+) paused\b/gm)].at(-1)?.[1];

  // Stacked on a dependency whose pull request is open: start from that pull request's branch.
  const on = stackBase(s, byTicket).map((d) => byTicket.get(d)!).find((d) => d.worktree);
  const base = on ? (await ctx.run("git", ["-C", on.worktree!, "branch", "--show-current"])).trim() : "";
  await worktree(ctx, repo, wt, base || undefined);

  // A client of a board: the board's head space first (Herdr lists the ticket's space under it), then a space of the
  // ticket's own, in its worktree. A client in no board: the ticket's one space. Either one while the app still has it,
  // else a new one, whose placeholder tab closes once the Lead is in.
  const board = ctx.boardOf?.(client);
  if (board) await boardSpace(ctx.workflows, board, repo, ctx);
  const map = await readSpaces(ctx.workflows);
  let space = map[ticket];
  let placeholder: string | null = null;
  if (!space || !(await ctx.listSpaces()).some((x) => x.id === space)) {
    const opened = await ctx.openSpace(board ? { name: tabName(ticket, s.title ?? ticket), folder: wt } : { name: spaceName(client, s.title ?? ticket), folder: repo });
    space = opened.space;
    placeholder = opened.tab;
    await writeSpaces(ctx.workflows, { ...map, [ticket]: space });
  }

  await ctx.updateState(stateFile, { fields: { lead: name, worktree: wt, account: client, status: "running" }, log: `lead started: ${name}` }, ctx.now);
  try {
    await ctx.openSession({
      space,
      tab: board ? LEAD_TAB : tabName(ticket, s.title ?? ticket),
      name,
      cwd: wt,
      role: "lead",
      ticket,
      client,
      configDir: account.configDir,
      defaultAccount: account.default,
      envFrom,
      prompt: leadPrompt({
        ticket,
        stateFile,
        plan: join(ctx.workflows, planFolder, "plan.md"),
        title: s.title ?? ticket,
        url: s.url,
        type: s.type,
        repo,
        worktree: wt,
        postPrSkill: ctx.postPrSkill(client, repo),
        stack: on && base ? { ticket: on.ticket, branch: base, pr: on.pr } : undefined,
        resume: pausedAt,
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
    case "send_pause": {
      // The send first: when it fails nothing is written, and the next pass sends again.
      await ctx.run(hc(), ["send", "--", action.address, "PAUSE"]);
      const folder = stateByTicket(await ctx.readStates()).get(action.ticket)?.folder ?? action.ticket;
      return ctx.updateState(join(ctx.workflows, folder, "state.md"), { fields: { pause_sent: stamp(ctx.now) }, log: `PAUSE sent to the Lead (${action.address})`, keepUpdated: true }, ctx.now);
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

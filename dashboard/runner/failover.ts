// Account failover (board setting `accountFailover`, on unless false): a session that stops on its account's limit
// either waits or moves. Model-free: it reads `hc get` and the limits the status line writes, copies the transcript,
// and starts `claude --resume` on the other account.
//
// Claude Code shows the same "monthly spend limit" text for the 5-hour limit and for the week limit, so the text does
// not say which one it is: the account's limits do.
// - Week limit (week use at 100%): the session moves to the board's next account, in the same space, with its whole
//   conversation, but only when that account has week limit left. A session moves once: the new terminal carries the
//   label `moved`. `pending` until the session is ready, then one message tells it to continue and the label becomes
//   `done`.
// - A session that ended its own turn with "usage limit" in its last message counts as stopped on the limit too.
// - Any other case (the 5-hour limit, or no account to move to): the session stays where it is. When the limit's
//   reset time has passed, one message tells it to continue; the label `resumed` keeps it to one message per reset.
//
// Claude Code asks once, in the tab, whether a session of another account may continue ("This session belongs to
// another account"). The scheduler presses no key there, nor in the limit dialog: the person answers.
import { cp, mkdir } from "node:fs/promises";
import { dirname, join, relative } from "node:path";
import type { Account } from "../lib/accounts";
import { boardOf, type Board } from "../lib/boards";
import { tabName, type listSpaces, type openSession, type renameSpace, type Role } from "../lib/herdr";
import { hc, isLocal } from "../lib/sources/herdr";
import type { Run } from "../lib/sources/run";
import type { State } from "../lib/sources/states";
import type { updateState } from "../lib/state-write";
import type { AccountLimits, sessionOfTerminal } from "../lib/usage-limits";

export const SPEND_LIMIT = /monthly spend limit/i;
export const CONTINUE =
  "This session moved to another Claude account because the first account hit its spend limit. Messages and monitor events that arrived after the limit got no answer. Read the state file, handle any answer not yet processed, re-arm the PR watch if you had one, and continue.";

export type Terminal = {
  address: string;
  name?: string;
  cwd?: string;
  state?: string;
  labels?: Record<string, string>;
  status?: { state?: string; msg?: string } | null;
  foreground?: { argv?: string[] } | null;
  screen?: string; // `hc read`, only for a session whose turn ended
};
export const RESUME =
  "The usage limit of this Claude account has reset. Messages and monitor events that arrived during the limit got no answer. Read the state file, handle any answer not yet processed, re-arm the PR watch if you had one, and continue from where you stopped.";
export type Step =
  | { type: "move"; term: Terminal; to: string }
  | { type: "nudge"; term: Terminal }
  | { type: "stuck"; term: Terminal }
  | { type: "resume"; term: Terminal; key: string }
  | { type: "wake"; term: Terminal; key: string };

// A session stopped by an error that passes by itself: the computer slept in the middle of a response, or the
// request timed out (the network drops when the lid closes). The scheduler tells it to continue, at most once per
// WAKE_EVERY_MS while the error stays, so an error that does not pass costs one message per half hour.
export const TRANSIENT = /went to sleep mid-response|request timed out/i;
export const WAKE_EVERY_MS = 30 * 60_000;
export const WAKE =
  "This session stopped on an error that passes by itself (the computer slept or the network dropped in the middle of a response). The last response may be incomplete, and messages and monitor events that arrived meanwhile got no answer. Read the state file, handle any answer not yet processed, re-arm the PR watch if you had one, and continue from where you stopped.";

const ROLES = new Set(["planner", "lead", "chat"]);
const atLimit = (t: Terminal) => t.status?.state === "error" && SPEND_LIMIT.test(t.status.msg ?? "");
// A session can also end its turn by itself on the limit (its subagents fail, it writes "usage limit reached" and
// stops): the terminal is then `done`, not `error`. The sign is that text in the last message on the screen.
const ended = (t: Terminal) => t.status?.state === "done" || t.status?.state === "idle";
export const SAID_LIMIT = /usage limit/i;
const saidLimit = (t: Terminal) => ended(t) && SAID_LIMIT.test((t.screen ?? "").split(/^⏺/m).pop() ?? "");
// A session stopped on its account's limit: the spend-limit error, or a turn it ended itself on the limit.
export const onLimit = (t: Terminal) => atLimit(t) || saidLimit(t);
// When the limit that stopped an account's session resets: the week's when its week is full, else the 5 hours'.
export function resetOf(account: string, limits: AccountLimits[]): Date | null {
  const mine = limits.find((x) => x.account === account);
  return ((mine?.week?.used ?? 0) >= 100 ? mine?.week?.resetsAt : mine?.fiveHour?.resetsAt) ?? null;
}

// The Leads that take no place in their board's parallel limit (decide's `stopped`): stopped on their account's limit,
// with the reset still ahead, while another account of the board has room in both windows. Without this the board
// waits out a 5-hour window with an account free. When the limit resets the stopped Leads continue, so the board runs
// over its limit until some of them finish. Pure.
export function stoppedLeads(terms: Terminal[], boards: Board[], limits: AccountLimits[], now = new Date()): Set<string> {
  const used = (account: string) => {
    const l = limits.find((x) => x.account === account);
    return Math.max(l?.week?.used ?? 0, l?.fiveHour?.used ?? 0);
  };
  return new Set(
    terms.flatMap((t) => {
      const l = t.labels ?? {};
      if (t.state !== "live" || l.role !== "lead" || !l.ticket || !l.client || !onLimit(t)) return [];
      const until = resetOf(l.client, limits);
      if (!until || until <= now || used(l.client) < 100) return []; // its limit is over: failover continues it
      return boardOf(l.client, boards)?.accounts.some((a) => a !== l.client && used(a) < 100) ? [l.ticket] : [];
    }),
  );
}

// What to do with each live session. Pure.
export function failoverSteps(terms: Terminal[], boards: Board[], limits: AccountLimits[] = [], now = new Date()): Step[] {
  const of = (account: string) => limits.find((x) => x.account === account);
  const weekFull = (account: string) => (of(account)?.week?.used ?? 0) >= 100;
  return terms.flatMap((term): Step[] => {
    const l = term.labels ?? {};
    if (term.state !== "live" || !l.ticket || !l.client || !ROLES.has(l.role)) return [];
    if (l.moved === "pending") {
      if (atLimit(term)) return [{ type: "stuck", term }];
      return ended(term) ? [{ type: "nudge", term }] : [];
    }
    if (term.status?.state === "error" && TRANSIENT.test(term.status.msg ?? ""))
      return now.getTime() - Number(l.woken ?? 0) < WAKE_EVERY_MS ? [] : [{ type: "wake", term, key: String(now.getTime()) }];
    if (!onLimit(term)) return [];
    const board = boardOf(l.client, boards);
    if (!l.moved && board?.accountFailover && weekFull(l.client)) {
      const to = board.accounts[(board.accounts.indexOf(l.client) + 1) % board.accounts.length];
      if (to !== l.client && !weekFull(to)) return [{ type: "move", term, to }];
    }
    // The session waits for the reset of the limit that stopped it, while its account is still at that limit. Another
    // session of the account that works after the reset moves the window on: the reset time is then the next one, in
    // the future, with the account free. The session continues then, not at the next reset.
    const until = resetOf(l.client, limits);
    const full = weekFull(l.client) || (of(l.client)?.fiveHour?.used ?? 0) >= 100;
    if (full && until && until > now) return [];
    const key = String(until?.getTime() ?? 0);
    return l.resumed === key ? [] : [{ type: "resume", term, key }];
  });
}

export type FailoverCtx = {
  workflows: string;
  now: Date;
  run: Run;
  listBoards: () => Promise<Board[]>;
  readLimits: (now?: Date) => Promise<AccountLimits[]>;
  listAccounts: () => Promise<Account[]>;
  readStates: () => Promise<State[]>;
  updateState: typeof updateState;
  sessionOfTerminal: typeof sessionOfTerminal;
  sessionEnvFrom: (client: string) => Promise<Record<string, string[]>>;
  openSession: typeof openSession;
  listSpaces?: typeof listSpaces; // with renameSpace: a space that held only this session keeps its name
  renameSpace?: typeof renameSpace;
  copy?: (from: string, to: string) => Promise<void>; // the transcript file and its folder; default fs.cp
  sleep?: (ms: number) => Promise<void>;
  log?: (line: string) => void;
};

const flag = (argv: string[], name: string) => {
  const i = argv.indexOf(name);
  return i > 0 ? argv[i + 1] : undefined;
};
const copyKept = async (from: string, to: string) => {
  await mkdir(dirname(to), { recursive: true });
  await cp(from, to, { recursive: true, force: false, errorOnExist: false });
};

async function move(term: Terminal, to: string, ctx: FailoverCtx) {
  const l = term.labels!;
  const from = l.client;
  const accounts = await ctx.listAccounts();
  const target = accounts.find((a) => a.name === to);
  if (!target) throw new Error(`no account named ${to}`);
  const session = await ctx.sessionOfTerminal(term.address);
  if (!session?.transcript || !session.configDir || session.account !== from) throw new Error("no transcript known for the session");
  const rel = relative(session.configDir, session.transcript);
  if (rel.startsWith("..") || !rel.endsWith(".jsonl")) throw new Error("the transcript is outside the account folder");

  // The other account needs the conversation in its own folder to resume it; the first account keeps its copy.
  const copy = ctx.copy ?? copyKept;
  await copy(session.transcript, join(target.configDir, rel));
  await copy(session.transcript.slice(0, -6), join(target.configDir, rel.slice(0, -6))).catch(() => {}); // the subagents' folder, when there is one

  // The app closes a space when its last terminal ends, and makes it again, unnamed, for the new session.
  const spaceName = (await ctx.listSpaces?.().catch(() => []))?.find((x) => x.id === l["herdr.space"])?.name;

  // A name is unique among live terminals: the old one must end first.
  await ctx.run(hc(), ["kill", term.address]);
  const sleep = ctx.sleep ?? ((ms: number) => new Promise((r) => setTimeout(r, ms)));
  for (let i = 0; i < 20; i++) {
    const got = JSON.parse(await ctx.run(hc(), ["get", term.address, "--json"])) as Terminal;
    if (got.state !== "live") break;
    await sleep(500);
  }

  const state = (await ctx.readStates()).find((s) => s.ticket === l.ticket);
  const argv = term.foreground?.argv ?? [];
  const opened = await ctx.openSession({
    space: l["herdr.space"],
    tab: tabName(l.ticket, state?.title ?? l.ticket),
    name: term.name ?? "",
    cwd: term.cwd ?? "",
    role: l.role as Role,
    ticket: l.ticket,
    client: to,
    configDir: target.configDir,
    defaultAccount: target.default,
    envFrom: await ctx.sessionEnvFrom(to),
    agent: flag(argv, "--agent"),
    model: flag(argv, "--model"),
    effort: flag(argv, "--effort"),
    prompt: "",
    resume: session.session,
  });
  if (spaceName) await ctx.renameSpace?.(l["herdr.space"], spaceName).catch(() => {});
  if (state) await ctx.updateState(join(ctx.workflows, state.folder, "state.md"), { fields: { account: to }, log: `moved to account ${to}: ${from} hit its spend limit` }, ctx.now).catch(() => {});
  ctx.log?.(`failover moved ${l.ticket} ${from} -> ${to} (${opened.address})`);
}

const setLabel = (ctx: FailoverCtx, address: string, value: string) => ctx.run(hc(), ["label", address, `moved=${value}`]);

// The live local terminals as `hc get` gives them, with the screen (`hc read`) of a ticket's session whose turn ended.
// The scheduler reads them once per pass, for failover and the alarms (runner/alarms.ts).
export async function readTerminals(run: Run): Promise<Terminal[]> {
  const ls = JSON.parse(await run(hc(), ["ls", "--json"])) as { terminals?: { address: string; state?: string }[] };
  const live = (ls.terminals ?? []).filter((t) => t.state === "live" && isLocal(t.address));
  return Promise.all(
    live.map(async (t) => {
      const term = { ...(JSON.parse(await run(hc(), ["get", t.address, "--json"])) as Terminal), address: t.address };
      if (term.labels?.ticket && ended(term)) term.screen = await run(hc(), ["read", t.address]).catch(() => "");
      return term;
    }),
  );
}

// One pass: every live local session (`terms`, else read now), each step on its own; an error is one log line. A
// session that cannot move gets `moved=stuck`, so the next pass does not try to move it again; it still continues after
// its limit resets.
export async function failover(ctx: FailoverCtx, terms?: Terminal[]): Promise<Step[]> {
  const boards = await ctx.listBoards();
  const steps = failoverSteps(terms ?? (await readTerminals(ctx.run)), boards, await ctx.readLimits(ctx.now), ctx.now);
  for (const s of steps) {
    const ticket = s.term.labels!.ticket;
    try {
      if (s.type === "move") await move(s.term, s.to, ctx);
      else if (s.type === "nudge") {
        await ctx.run(hc(), ["send", "--", s.term.address, CONTINUE]);
        await setLabel(ctx, s.term.address, "done");
        ctx.log?.(`failover continued ${ticket}`);
      } else if (s.type === "resume") {
        await ctx.run(hc(), ["send", "--", s.term.address, RESUME]);
        await ctx.run(hc(), ["label", s.term.address, `resumed=${s.key}`]);
        ctx.log?.(`failover resumed ${ticket}: the limit of ${s.term.labels!.client} reset`);
      } else if (s.type === "wake") {
        await ctx.run(hc(), ["send", "--", s.term.address, WAKE]);
        await ctx.run(hc(), ["label", s.term.address, `woken=${s.key}`]);
        ctx.log?.(`failover woke ${ticket}: ${(s.term.status?.msg ?? "").slice(0, 60)}`);
      } else {
        await setLabel(ctx, s.term.address, "stuck");
        ctx.log?.(`failover stuck ${ticket}: the other account is at its limit too`);
      }
    } catch (e) {
      ctx.log?.(`error failover ${ticket}: ${(e instanceof Error ? e.message : String(e)).split(/\r?\n/)[0]}`);
      if (s.type === "move") await setLabel(ctx, s.term.address, "stuck").catch(() => {});
    }
  }
  return steps;
}

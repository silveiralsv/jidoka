// The auto-intake watch (AC21): for each account with `clients.<account>.autoIntake` on, its Todo tickets on each tracker
// it has a token for (Linear issues assigned to the token's user, Shortcut stories the token's member owns; unstarted)
// that have no work order yet get a Planner, on the account's first repo. At most 3 new plans per account per call,
// for both trackers together: the highest priority first (the tracker's own; a ticket with none comes last), then
// Linear's before Shortcut's, each in its tracker's order; the rest wait for the next call. A ticket of a project joins its plan instead (lib/plan-match.ts planOf, then joinPlan), on its own repo or none,
// whether the plan is registered yet or not: a join opens no Planner, so it does not count toward the cap and is never
// left for the next call. Errors are lines that name the
// account and the tracker or the ticket, never a token.
//
// Boards (RF6): each board with `autoIntake` on plans the Todo tickets of its own tokens the same way, at most 3 per
// board per call, on the board account with the most weekly limit left (pickAccount) and in the repo the board knows
// for the ticket's team or project (repoFor); a ticket with no known repo is not planned and is one line "needs a
// repo" until the user picks one. An org board (with `home`) plans every such ticket with no repo (`repo: ""`): its
// Planner picks the repo. The accounts of a board never take the per-account path; with no boards the watch is exactly
// the per-account one (RNF6).
import type { Account } from "../lib/accounts";
import { pickAccount, repoFor, repoKey, scopeOf, type Board } from "../lib/boards";
import type { ClientSettings } from "../lib/client-settings";
import { reasonOf } from "../lib/herdr";
import type { IntakeInput, IntakeResult, JoinResult } from "../lib/intake";
import { LinearError, type createLinear } from "../lib/linear";
import { planOf } from "../lib/plan-match";
import type { Tracker } from "../lib/secrets";
import { ShortcutError, type createShortcut } from "../lib/shortcut";
import type { State } from "../lib/sources/states";

export type WatchDeps = {
  workflows: string;
  listAccounts: () => Promise<Account[]>;
  readClientSettings: () => Promise<ClientSettings>;
  intakeRepo?: (account: string) => Promise<string | null>; // default: the account's first saved repo
  linearToken: (account: string) => Promise<string | null>;
  createLinear: typeof createLinear;
  shortcutToken: (account: string) => Promise<string | null>;
  createShortcut: typeof createShortcut;
  readStates: () => Promise<State[]>;
  planWorkOrder: (input: IntakeInput) => Promise<IntakeResult>;
  joinPlan: (input: IntakeInput, plan: string) => Promise<JoinResult>;
  listBoards?: () => Promise<Board[]>; // left out or []: no boards
  boardToken?: (board: string, tracker: Tracker) => Promise<string | null>;
  weekUsed?: (account: string) => number | null; // the account's week use in %, null when unknown
  fiveHourUsed?: (account: string) => number | null; // the same for its 5-hour window
};
type Out = { planned: string[]; joined: string[]; errors: string[] };
// A ticket of either tracker: Linear's carries its team, Shortcut's its epic.
type Todo = { identifier: string; title: string; url: string; team?: string; epic?: string | null; parent?: string | null; project?: string | null; priority?: number | null };
// What plans: an account in no board (`name` is the account), or a board (`name` is its id). `repoOf`: null when the
// ticket needs a repo first; "" for the Planner to pick.
type Unit = { name: string; account: string; repoOf: (tracker: Tracker, t: Todo) => string | null; trackers: { tracker: Tracker; todo: () => Promise<Todo[]> }[] };

const PER_ACCOUNT = 3;
const NAME: Record<Tracker, string> = { linear: "Linear", shortcut: "Shortcut" };

export async function watchIntake(d: WatchDeps): Promise<Out> {
  const out: Out = { planned: [], joined: [], errors: [] };
  const settings = await d.readClientSettings();
  const boards = (await d.listBoards?.()) ?? [];
  const boarded = new Set(boards.flatMap((b) => b.accounts));
  const accounts = (await d.listAccounts()).filter((a) => settings.client(a.name).autoIntake && !boarded.has(a.name));
  const auto = boards.filter((b) => b.autoIntake);
  if (!accounts.length && !auto.length) return out;
  // A ticket with a state folder, or a state in any folder, already has its work order.
  const states = await d.readStates();
  const taken = new Set(states.flatMap((s) => [s.ticket, s.folder]));
  const trackers = (linear: string | null, shortcut: string | null): Unit["trackers"] => [
    ...(linear ? [{ tracker: "linear" as const, todo: () => d.createLinear({ token: linear }).myTodo() }] : []),
    ...(shortcut ? [{ tracker: "shortcut" as const, todo: () => d.createShortcut({ token: shortcut }).myTodo() }] : []),
  ];

  for (const { name } of accounts) {
    const repo = d.intakeRepo ? await d.intakeRepo(name) : settings.client(name).repos[0];
    if (!repo) {
      out.errors.push(`${name}: auto intake is on, but the account has no repo`);
      continue;
    }
    const unit = { name, account: name, repoOf: () => repo, trackers: trackers(await d.linearToken(name), await d.shortcutToken(name)) };
    if (!unit.trackers.length) out.errors.push(`${name}: auto intake is on, but the account has no usable Linear or Shortcut token`);
    else await intakeOf(unit, states, taken, d, out);
  }

  for (const board of auto) {
    const token = (tracker: Tracker) => d.boardToken?.(board.id, tracker) ?? null;
    const sources = trackers(await token("linear"), await token("shortcut"));
    if (!sources.length) {
      out.errors.push(`${board.id}: auto intake is on, but the board has no usable Linear or Shortcut token`);
      continue;
    }
    const account = pickAccount(board, d.weekUsed ?? (() => null), d.fiveHourUsed);
    if (!account) {
      out.errors.push(`${board.id}: no account with weekly limit left`);
      continue;
    }
    const repoOf = board.home ? () => "" : (tracker: Tracker, t: Todo) => repoFor(board, repoKey(tracker, scopeOf(t))) || null;
    await intakeOf({ name: board.id, account, repoOf, trackers: sources }, states, taken, d, out);
  }
  return out;
}

// One unit's Todo tickets, its trackers in order: a join of its project's plan (no repo needed, no place taken), else a plan of its own on the unit's repo for the ticket, at most PER_ACCOUNT of them.
async function intakeOf(unit: Unit, states: State[], taken: Set<string>, d: WatchDeps, out: Out) {
  let started = 0;
  const all: { tracker: Tracker; issue: Todo }[] = [];
  for (const { tracker, todo: ask } of unit.trackers) {
    try {
      all.push(...(await ask()).map((issue) => ({ tracker, issue })));
    } catch (e) {
      out.errors.push(`${unit.name}: ${NAME[tracker]} ${e instanceof LinearError || e instanceof ShortcutError ? e.kind : reasonOf(e)}`);
    }
  }
  const rank = (t: Todo) => t.priority ?? Infinity;
  all.sort((a, b) => (rank(a.issue) === rank(b.issue) ? 0 : rank(a.issue) - rank(b.issue))); // stable: ties keep the trackers' order
  {
    for (const { tracker, issue } of all) {
      if (taken.has(issue.identifier)) continue;
      const plan = planOf(issue, states);
      const repo = unit.repoOf(tracker, issue);
      if (!plan && repo === null) {
        out.errors.push(`${unit.name} ${issue.identifier}: needs a repo`);
        continue;
      }
      if (!plan && started >= PER_ACCOUNT) continue;
      taken.add(issue.identifier);
      const input = {
        ticket: issue.identifier,
        title: issue.title,
        url: issue.url,
        account: unit.account,
        repo: repo ?? "",
        request: `${issue.title} ${issue.url}`,
        autoIntake: true,
      };
      if (!plan) started++;
      const r = plan ? await d.joinPlan(input, plan) : await d.planWorkOrder(input);
      if ("ok" in r) (plan ? out.joined : out.planned).push(issue.identifier);
      else out.errors.push(`${unit.name} ${issue.identifier}: ${r.error}`);
    }
  }
}

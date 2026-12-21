// The scheduler's decision, a pure function: the state files, the live sessions, the PR states and the limits in; the
// actions to run and the reasons a ready work order waits out. No I/O; the clock comes in as `now`, so a restart decides
// the same.
import type { Role } from "../lib/herdr";
import { stateByTicket, type State } from "../lib/sources/states";

export type Action =
  | { type: "start_lead"; ticket: string }
  | { type: "set_status"; ticket: string; status: string; log: string }
  | { type: "close_session"; ticket: string; role: "planner" | "lead"; address: string; reason: "plan finished" | "done" | "cancelled" | "paused" }
  | { type: "send_pause"; ticket: string; address: string }
  | { type: "sweep_worktrees"; repo: string };

export type Reason = "dependency" | "limit" | "account_limit" | "project_without_plan" | "no_repo" | "no_account" | "pr_closed";
export type Waiting = { ticket: string; reason: Reason; ids?: string[] };

export type Input = {
  states: State[];
  sessions: { address: string; role: Role; ticket: string }[]; // live terminals with role and ticket labels
  // ticket -> its PR state (MERGED, OPEN, CLOSED); missing or empty when gh could not read it. Asked for a done work
  // order that still has a Lead, and for one that follows its pull request with no live Lead.
  prs: Record<string, string>;
  clientOf: (repo: string | null) => string | null;
  maxParallel: (group: string) => number; // asked with groupOf(client)
  weekUsed: (client: string) => number | null; // the account's week use in %, null when unknown
  // The group whose maxParallel a client's Leads share (the accounts of one board); default: each client its own.
  groupOf?: (client: string) => string;
  // The ticket's priority in its tracker, 1 the most urgent; null or left out: none, after every ticket that has one.
  priority?: (ticket: string) => number | null;
  // Lead tickets that take no place: stopped on their account's limit while the board has another account with room
  // (runner/failover.ts stoppedLeads).
  stopped?: Set<string>;
  // The time of the pass; without it, the pause timeout never fires.
  now?: Date;
};

// A Lead that got PAUSE and wrote no note in this long is closed anyway.
const PAUSE_TIMEOUT_MS = 5 * 60_000;
// The statuses that say a Lead works on the work order.
const LIVE_WORK = new Set(["running", "testing", "implementing", "verifying", "publishing", "pr_open", "blocked"]);

// The statuses of a work order that follows its pull request.
export const FOLLOWS_PR = new Set(["pr_open", "merging", "monitoring"]);

// A Planner runs while its work order is in one of these.
const PLANNING = new Set(["planning", "designing", "waiting_approval"]);
const FINISHED = new Set(["done", "cancelled"]);

export type Wait = { reason: "dependency"; ids: string[] } | { reason: "project_without_plan" } | { reason: "no_repo" };

// The plan record a work order's `plan:` names (open or closed), from the states.
export const planRecordOf = (s: State, states: State[]): State | null =>
  (s.plan && stateByTicket(states.filter((x) => x.kind === "plan")).get(s.plan)) || null;
// A work order's repo, else its plan record's (a ticket joined with no repo of its own).
export const repoOf = (s: State, states: State[]) => s.repo ?? planRecordOf(s, states)?.repo ?? null;

// Stacked pull requests (`stack: true` on the work order): a dependency whose pull request is open no longer holds the
// work order back; its Lead branches from that pull request's branch (runner/apply.ts). The dependencies it stacks on,
// in `depends_on` order.
export function stackBase(s: State, byTicket: Map<string, State>): string[] {
  if (!s.stack) return [];
  return s.dependsOn.filter((d) => byTicket.get(d)?.status === "pr_open");
}

// Why a ready work order waits, from the state files only (no sessions, limits or accounts): its `depends_on` tickets
// that are not finished (no state file: not finished), else a `plan:` with no plan record at all (open or closed), else
// no repo (neither its own nor its plan record's: an org board's Planner did not write one). Null for any other state.
// `states`: every state; `byTicket`: stateByTicket of them. Pure; the Work orders list shows the same reason
// (lib/work-orders.ts).
export function waitOf(s: State, byTicket: Map<string, State>, states: State[]): Wait | null {
  if (s.kind !== "work_order" || s.status !== "ready") return null;
  const ids = s.dependsOn.filter((d) => !FINISHED.has(byTicket.get(d)?.status ?? "") && !stackBase(s, byTicket).includes(d));
  if (ids.length) return { reason: "dependency", ids };
  if (s.plan && !planRecordOf(s, states)) return { reason: "project_without_plan" };
  if (!repoOf(s, states)) return { reason: "no_repo" };
  return null;
}

const byAge = (a: State, b: State) =>
  (a.updatedAt?.getTime() ?? Infinity) - (b.updatedAt?.getTime() ?? Infinity) ||
  a.ticket.localeCompare(b.ticket, "en", { numeric: true });

export function decide(input: Input): { actions: Action[]; waiting: Waiting[] } {
  const { sessions, prs, clientOf } = input;
  const groupOf = input.groupOf ?? ((client: string) => client);
  // One state per ticket: when two folders hold one ticket (a v1 folder next to the v2 one), the folder named like the
  // ticket, else the first folder by name (stateByTicket). The actions name tickets; apply finds the folder the same way.
  const byTicket = stateByTicket(input.states);
  const states = input.states.filter((s) => byTicket.get(s.ticket) === s);
  const actions: Action[] = [];
  const waiting: Waiting[] = [];

  // Sessions to close.
  const swept = new Set<string>();
  for (const x of sessions) {
    const s = byTicket.get(x.ticket);
    if (!s) continue;
    if (x.role === "planner" && !PLANNING.has(s.status)) {
      actions.push({ type: "close_session", ticket: s.ticket, role: "planner", address: x.address, reason: "plan finished" });
    } else if (x.role === "lead" && s.status === "cancelled") {
      // No sweep: a work order closed without a merge keeps its worktree.
      actions.push({ type: "close_session", ticket: s.ticket, role: "lead", address: x.address, reason: "cancelled" });
    } else if (x.role === "lead" && s.status === "done") {
      const pr = s.pr ? prs[s.ticket] : null; // undefined: gh could not read it, so the Lead stays
      if (pr === "CLOSED") waiting.push({ ticket: s.ticket, reason: "pr_closed" });
      if (pr !== null && pr !== "MERGED") continue;
      actions.push({ type: "close_session", ticket: s.ticket, role: "lead", address: x.address, reason: "done" });
      const repo = repoOf(s, input.states);
      if (pr === "MERGED" && repo && !swept.has(repo)) {
        swept.add(repo);
        actions.push({ type: "sweep_worktrees", repo });
      }
    } else if (x.role === "lead" && s.paused) {
      // Paused with a live Lead: PAUSE once; the Lead writes its note and sets `ready`, then its session closes. A Lead
      // that does not answer is closed after PAUSE_TIMEOUT_MS. `pr:` stays.
      const close = { type: "close_session", ticket: s.ticket, role: "lead", address: x.address, reason: "paused" } as const;
      if (!s.pauseSent) actions.push({ type: "send_pause", ticket: s.ticket, address: x.address });
      else if (s.status === "ready") actions.push(close);
      else if (input.now && input.now.getTime() - s.pauseSent.getTime() >= PAUSE_TIMEOUT_MS)
        actions.push(close, { type: "set_status", ticket: s.ticket, status: "ready", log: "paused: closed without a note" });
    }
  }

  // A pull request that merged with no live Lead to see it (the Lead died, or was closed, after it asked for the merge):
  // the work order is done. Only the Lead wrote `done` before, so such a work order followed its pull request for ever.
  // With a live Lead the Lead writes it, after its own steps. A pull request gh could not read changes nothing. Only the
  // frontmatter `pr:` counts (one ticket, one pull request): an older merged URL in the Log is not this round's.
  const merged = new Set<string>();
  for (const s of states)
    if (s.kind === "work_order" && FOLLOWS_PR.has(s.status) && s.prField && !sessions.some((x) => x.role === "lead" && x.ticket === s.ticket) && prs[s.ticket] === "MERGED") {
      merged.add(s.ticket);
      actions.push({ type: "set_status", ticket: s.ticket, status: "done", log: "done: the pull request merged (no live Lead)" });
    }

  // Paused with no live Lead while its status still says that one works: back to `ready`, so that a resume puts it in
  // the queue again. `pr:` stays.
  const live = new Set(sessions.filter((x) => x.role === "lead").map((x) => x.ticket));
  for (const s of states)
    if (s.kind === "work_order" && s.paused && !live.has(s.ticket) && LIVE_WORK.has(s.status) && !merged.has(s.ticket))
      actions.push({ type: "set_status", ticket: s.ticket, status: "ready", log: "paused: no live Lead" });

  // Places taken per group of clients: every live Lead, also one whose work order waits on its pull request (it still
  // works: CI failures and review comments). A Lead stopped on its account's limit while the board has another account
  // with room takes no place, but those free at most maxParallel places: the board never has more than twice its
  // limit of live Leads.
  const leads = new Set(sessions.filter((x) => x.role === "lead").map((x) => x.ticket));
  const used = new Map<string, number>();
  const freed = new Map<string, number>();
  for (const ticket of leads) {
    const s = byTicket.get(ticket);
    const client = s ? clientOf(repoOf(s, input.states)) : null;
    if (!client) continue;
    const group = groupOf(client);
    if (input.stopped?.has(ticket) && (freed.get(group) ?? 0) < input.maxParallel(group)) freed.set(group, (freed.get(group) ?? 0) + 1);
    else used.set(group, (used.get(group) ?? 0) + 1);
  }

  // Work orders to start: the highest priority first, then the oldest. A paused one never starts and takes no place.
  const rank = (s: State) => input.priority?.(s.ticket) ?? Infinity;
  const candidates = states
    .filter((s) => s.kind === "work_order" && s.status === "ready" && !s.paused && !leads.has(s.ticket))
    .sort((a, b) => (rank(a) === rank(b) ? 0 : rank(a) - rank(b)) || byAge(a, b));
  for (const s of candidates) {
    const hold = (reason: Reason, ids?: string[]) => waiting.push({ ticket: s.ticket, reason, ...(ids ? { ids } : {}) });
    const wait = waitOf(s, byTicket, input.states);
    if (wait) {
      hold(wait.reason, "ids" in wait ? wait.ids : undefined);
      continue;
    }
    const client = clientOf(repoOf(s, input.states));
    if (!client) {
      hold("no_account");
      continue;
    }
    if ((input.weekUsed(client) ?? 0) >= 100) {
      hold("account_limit");
      continue;
    }
    const group = groupOf(client);
    if ((used.get(group) ?? 0) >= input.maxParallel(group)) {
      hold("limit");
      continue;
    }
    used.set(group, (used.get(group) ?? 0) + 1);
    actions.push({ type: "start_lead", ticket: s.ticket });
  }

  return { actions, waiting };
}

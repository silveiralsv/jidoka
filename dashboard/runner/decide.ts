// The scheduler's decision, a pure function: the state files, the live sessions, the PR states and the limits in; the
// actions to run and the reasons a ready work order waits out. No I/O and no clock, so a restart decides the same.
import type { Role } from "../lib/herdr";
import { stateByTicket, type State } from "../lib/sources/states";

export type Action =
  | { type: "start_lead"; ticket: string }
  | { type: "set_status"; ticket: string; status: string; log: string }
  | { type: "close_session"; ticket: string; role: "planner" | "lead"; address: string; reason: "plan finished" | "done" | "cancelled" }
  | { type: "sweep_worktrees"; repo: string };

export type Reason = "dependency" | "limit" | "account_limit" | "parent_on_hold" | "parent_not_approved" | "no_repo" | "no_account" | "pr_closed";
export type Waiting = { ticket: string; reason: Reason; ids?: string[] };

export type Input = {
  states: State[];
  sessions: { address: string; role: Role; ticket: string }[]; // live terminals with role and ticket labels
  prs: Record<string, string>; // ticket -> its PR state (MERGED, OPEN, CLOSED); missing or empty when gh could not read it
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
};

// A Planner runs while its work order is in one of these.
const PLANNING = new Set(["planning", "designing", "waiting_approval"]);
const FINISHED = new Set(["done", "cancelled"]);

export type Wait = { reason: "dependency"; ids: string[] } | { reason: "parent_on_hold" } | { reason: "parent_not_approved" } | { reason: "no_repo" };

// Why a ready single or child waits, from the state files only (no sessions, limits or accounts): its `depends_on`
// tickets that are not finished (no state file: not finished), else a parent on hold, else a parent whose plan is not
// approved yet (a child joined after the plan is written ready at once), else no repo yet (an org board's Planner did not
// write one: `repo: none`). Null for any other state, and for a child of a
// finished parent (decide skips it; it gets a plan of its own). `byTicket`: stateByTicket of the states. Pure; the
// Work orders list shows the same reason (lib/work-orders.ts).
// Stacked pull requests (`stack: true` on the work order or its parent): a dependency whose pull request is open no
// longer holds the work order back; its Lead branches from that pull request's branch (runner/apply.ts). The
// dependencies it stacks on, in `depends_on` order.
export function stackBase(s: State, byTicket: Map<string, State>): string[] {
  const parent = s.shape === "child" && s.parent ? byTicket.get(s.parent) : undefined;
  if (!s.stack && !parent?.stack) return [];
  return s.dependsOn.filter((d) => byTicket.get(d)?.status === "pr_open");
}

export function waitOf(s: State, byTicket: Map<string, State>): Wait | null {
  if (s.kind !== "work_order" || (s.shape !== "single" && s.shape !== "child") || s.status !== "ready") return null;
  const parent = s.shape === "child" && s.parent ? byTicket.get(s.parent) : undefined;
  if (parent && FINISHED.has(parent.status)) return null;
  const ids = s.dependsOn.filter((d) => !FINISHED.has(byTicket.get(d)?.status ?? "") && !stackBase(s, byTicket).includes(d));
  if (ids.length) return { reason: "dependency", ids };
  if (parent?.status === "on_hold") return { reason: "parent_on_hold" };
  if (parent && PLANNING.has(parent.status)) return { reason: "parent_not_approved" };
  if (!s.repo) return { reason: "no_repo" };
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
      if (pr === "MERGED" && s.repo && !swept.has(s.repo)) {
        swept.add(s.repo);
        actions.push({ type: "sweep_worktrees", repo: s.repo });
      }
    }
  }

  // Places taken per group of clients: every live Lead, also one whose work order waits on its pull request (it still
  // works: CI failures and review comments). A Lead stopped on its account's limit while the board has another account
  // with room takes no place, but those free at most maxParallel places: the board never has more than twice its
  // limit of live Leads.
  const leads = new Set(sessions.filter((x) => x.role === "lead").map((x) => x.ticket));
  const used = new Map<string, number>();
  const freed = new Map<string, number>();
  for (const ticket of leads) {
    const s = byTicket.get(ticket);
    const client = s ? clientOf(s.repo) : null;
    if (!client) continue;
    const group = groupOf(client);
    if (input.stopped?.has(ticket) && (freed.get(group) ?? 0) < input.maxParallel(group)) freed.set(group, (freed.get(group) ?? 0) + 1);
    else used.set(group, (used.get(group) ?? 0) + 1);
  }

  // Work orders to start: the highest priority first, then the oldest.
  const rank = (s: State) => input.priority?.(s.ticket) ?? Infinity;
  const runningParents = new Set<string>();
  const candidates = states
    .filter((s) => s.kind === "work_order" && (s.shape === "single" || s.shape === "child") && s.status === "ready" && !leads.has(s.ticket))
    .sort((a, b) => (rank(a) === rank(b) ? 0 : rank(a) - rank(b)) || byAge(a, b));
  for (const s of candidates) {
    const parent = s.shape === "child" && s.parent ? byTicket.get(s.parent) : undefined;
    if (parent && FINISHED.has(parent.status)) continue;
    const hold = (reason: Reason, ids?: string[]) => waiting.push({ ticket: s.ticket, reason, ...(ids ? { ids } : {}) });
    const wait = waitOf(s, byTicket);
    if (wait) {
      hold(wait.reason, "ids" in wait ? wait.ids : undefined);
      continue;
    }
    const client = clientOf(s.repo);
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
    if (parent?.status === "ready" && !runningParents.has(parent.ticket)) {
      runningParents.add(parent.ticket);
      actions.push({ type: "set_status", ticket: parent.ticket, status: "running", log: "running: first child started" });
    }
  }

  // A parent is done when it has children and every one is done or cancelled.
  for (const p of states) {
    if (p.shape !== "parent" || FINISHED.has(p.status)) continue;
    const children = states.filter((s) => s.parent === p.ticket);
    if (children.length && children.every((c) => FINISHED.has(c.status)))
      actions.push({ type: "set_status", ticket: p.ticket, status: "done", log: "done: every child is done" });
  }

  return { actions, waiting };
}

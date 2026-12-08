// The scheduler's decision, a pure function: the state files, the live sessions, the PR states and the limits in; the
// actions to run and the reasons a ready work order waits out. No I/O and no clock, so a restart decides the same.
import type { Role } from "../lib/herdr";
import { stateByTicket, type State } from "../lib/sources/states";

export type Action =
  | { type: "start_lead"; ticket: string }
  | { type: "set_status"; ticket: string; status: string; log: string }
  | { type: "close_session"; ticket: string; role: "planner" | "lead"; address: string; reason: "plan finished" | "done" | "cancelled" }
  | { type: "sweep_worktrees"; repo: string };

export type Reason = "dependency" | "limit" | "account_limit" | "parent_on_hold" | "parent_not_approved" | "no_account" | "pr_closed";
export type Waiting = { ticket: string; reason: Reason; ids?: string[] };

export type Input = {
  states: State[];
  sessions: { address: string; role: Role; ticket: string }[]; // live terminals with role and ticket labels
  prs: Record<string, string>; // ticket -> its PR state (MERGED, OPEN, CLOSED); missing or empty when gh could not read it
  clientOf: (repo: string | null) => string | null;
  maxParallel: (client: string) => number;
  weekUsed: (client: string) => number | null; // the account's week use in %, null when unknown
};

// A Planner runs while its work order is in one of these.
const PLANNING = new Set(["planning", "designing", "waiting_approval"]);
const FINISHED = new Set(["done", "cancelled"]);

const byAge = (a: State, b: State) =>
  (a.updatedAt?.getTime() ?? Infinity) - (b.updatedAt?.getTime() ?? Infinity) ||
  a.ticket.localeCompare(b.ticket, "en", { numeric: true });

export function decide(input: Input): { actions: Action[]; waiting: Waiting[] } {
  const { sessions, prs, clientOf } = input;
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

  // Places taken per client: live Leads, but not one whose work order waits on its pull request.
  const leads = new Set(sessions.filter((x) => x.role === "lead").map((x) => x.ticket));
  const used = new Map<string, number>();
  for (const ticket of leads) {
    const s = byTicket.get(ticket);
    const client = s && s.status !== "pr_open" ? clientOf(s.repo) : null;
    if (client) used.set(client, (used.get(client) ?? 0) + 1);
  }

  // Work orders to start, oldest first.
  const runningParents = new Set<string>();
  const candidates = states
    .filter((s) => s.kind === "work_order" && (s.shape === "single" || s.shape === "child") && s.status === "ready" && !leads.has(s.ticket))
    .sort(byAge);
  for (const s of candidates) {
    const parent = s.shape === "child" && s.parent ? byTicket.get(s.parent) : undefined;
    if (parent && FINISHED.has(parent.status)) continue;
    const hold = (reason: Reason, ids?: string[]) => waiting.push({ ticket: s.ticket, reason, ...(ids ? { ids } : {}) });
    const deps = s.dependsOn.filter((d) => !FINISHED.has(byTicket.get(d)?.status ?? ""));
    if (deps.length) {
      hold("dependency", deps);
      continue;
    }
    if (parent?.status === "on_hold") {
      hold("parent_on_hold");
      continue;
    }
    // A child joined after its parent's plan is written ready at once: it waits for the parent's approval.
    if (parent && PLANNING.has(parent.status)) {
      hold("parent_not_approved");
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
    if ((used.get(client) ?? 0) >= input.maxParallel(client)) {
      hold("limit");
      continue;
    }
    used.set(client, (used.get(client) ?? 0) + 1);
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

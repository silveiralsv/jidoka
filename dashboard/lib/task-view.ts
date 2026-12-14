// The view rules of the Tasks screen, the task page and Notificações (RF3, RF4, RF5, RF9, RF10, RF11; AC6, AC7, AC11,
// AC14), t-free: each screen turns the parts into text. Pure: the client components (the selection bar) import it, so
// no Node built-in and no server module here.
import type { Wait } from "../runner/decide";
import { href, taskHref, type LinkQuery } from "./query";
import { TASK_STATUSES, type TaskStatus } from "./task-status";
import type { Task } from "./tasks";
import type { Need } from "./work-orders";

export type LinePart =
  | { kind: "state"; state: string; tracker: "linear" | "shortcut" } // "Todo no Linear"
  | { kind: "parent"; label: string } // the parent's title, else its id
  | { kind: "noParent" }
  | { kind: "need"; need: Need } // what the user must do (amber)
  | { kind: "waits"; waits: Wait } // why a ready work order waits
  | { kind: "pr"; number: number } // "PR #214 aberta"
  | { kind: "running"; since: Date } // "Rodando há 12 min"
  | { kind: "score"; score: number }; // "nota 7"

const TRACKERS = ["linear", "shortcut"] as const;

// The second line of a row. Unplanned: the tracker's state name, then the parent. Planned: what needs the user, why it
// waits (not with an alarm: the alarm already says it), the PR in review, how long it runs, the plan's score while
// planning. Done: nothing.
export function secondLine(task: Task): LinePart[] {
  if (task.status === "done") return [];
  const s = task.second;
  if (s.kind === "tracker") {
    const tracker = TRACKERS.find((x) => task.source?.split(":")[0] === x);
    return [
      ...(s.state !== null && tracker ? [{ kind: "state" as const, state: s.state, tracker }] : []),
      task.parent ? { kind: "parent", label: task.parent.title ?? task.parent.id } : { kind: "noParent" },
    ];
  }
  const out: LinePart[] = [];
  if (task.need) out.push({ kind: "need", need: task.need });
  if (task.waits && task.need?.reason !== "alarm") out.push({ kind: "waits", waits: task.waits });
  if (task.status === "in_review" && s.pr) out.push({ kind: "pr", number: s.pr.number });
  if (task.status === "in_progress" && !task.need && !task.waits && task.updatedAt) out.push({ kind: "running", since: task.updatedAt });
  if (task.status === "planning" && s.score !== null) out.push({ kind: "score", score: s.score });
  return out;
}

// The rows of the list: a task whose parent is a project of the list goes under that project's row, not in a group.
export function nest(tasks: Task[]) {
  const id = (s: string) => s.toUpperCase();
  const projects = new Set(tasks.filter((t) => t.project).map((t) => id(t.id)));
  const kids = new Map<string, Task[]>();
  const tops: Task[] = [];
  for (const t of tasks) {
    const p = !t.project && t.parent ? id(t.parent.id) : null;
    if (p && projects.has(p)) kids.set(p, [...(kids.get(p) ?? []), t]);
    else tops.push(t);
  }
  return { tops, kidsOf: (t: Task) => kids.get(id(t.id)) ?? [] };
}

// A child under its project: what needs the user, what runs, what is in review, the queue, then done.
export type ChildKind = "you" | "running" | "review" | "waiting" | "done";
export const childKind = (t: Task): ChildKind =>
  t.need ? "you" : t.status === "in_progress" ? "running" : t.status === "in_review" ? "review" : t.status === "done" ? "done" : "waiting";
const KINDS: ChildKind[] = ["you", "running", "review", "waiting", "done"];

// The children a project row shows when open: the first `max` that are not done, in ChildKind order (list order within
// a kind); `rest` is behind "show the others". `needs`: how many need the user (the project row is amber).
export function projectKids(kids: Task[], max = 4) {
  const at = (t: Task) => KINDS.indexOf(childKind(t)) * 10 - (childKind(t) === "waiting" ? TASK_STATUSES.indexOf(t.status) : 0); // in the queue: the planned ones first
  const sorted = [...kids].sort((a, b) => at(a) - at(b));
  const shown = sorted.filter((t) => childKind(t) !== "done").slice(0, max);
  return { shown, rest: sorted.slice(shown.length), needs: kids.filter((t) => t.need !== null).length };
}

// The Status menu: the six counts and how many need the user.
export function statusCounts(tasks: Task[]) {
  const counts = Object.fromEntries(TASK_STATUSES.map((s) => [s, tasks.filter((t) => t.status === s).length])) as Record<TaskStatus, number>;
  return { counts, needs: tasks.filter((t) => t.need !== null).length };
}

// A status link of the menu: the chosen ones with `s` added or removed, in board order.
export const toggleStatus = (statuses: TaskStatus[], s: TaskStatus): TaskStatus[] =>
  TASK_STATUSES.filter((x) => (x === s ? !statuses.includes(s) : statuses.includes(x)));

// A source chip: the chosen ones with `id` removed, or appended.
export const toggleSource = (sources: string[], id: string): string[] => (sources.includes(id) ? sources.filter((x) => x !== id) : [...sources, id]);

// The groups the list shows: every one with no status chosen, else the chosen ones; Done folded unless chosen.
export const visibleGroups = <G extends { status: TaskStatus }>(groups: G[], { statuses }: { statuses: TaskStatus[] }): (G & { open: boolean })[] =>
  groups.filter((g) => !statuses.length || statuses.includes(g.status)).map((g) => ({ ...g, open: g.status !== "done" || statuses.includes("done") }));

// Planejar: a Backlog or Todo task with no work order.
export const canPlan = (task: Task) => (task.status === "backlog" || task.status === "todo") && task.workOrder === null;

// The row's one action: the plan tab to approve, the asks block to answer, the task page when blocked; none for an
// alarm (Notificações lists it).
export function needLink(task: Task, query: LinkQuery): { reason: Need["reason"]; href: string } | null {
  if (!task.need || task.need.reason === "alarm") return null;
  const reason = task.need.reason;
  if (reason === "approve") return { reason, href: href(taskHref(task.id), query, { tab: "plan" }) };
  return { reason, href: reason === "answer" ? `${href(taskHref(task.id), query)}#needs-you` : href(taskHref(task.id), query) };
}

// The sidebar's boards: "all" first, then each board in the given order; `needs` puts the amber dot.
export function boardCounts(tasks: Task[], boards: { id: string; name: string }[]) {
  const of = (list: Task[]) => ({ count: nest(list).tops.length, needs: list.some((t) => t.need !== null) });
  return [{ id: "all", name: null as string | null, ...of(tasks) }, ...boards.map((b) => ({ id: b.id, name: b.name as string | null, ...of(tasks.filter((t) => t.board === b.id)) }))];
}

// The account the selection bar names: only when every pick is of one board. `accounts`: board id -> the account
// pickAccount gives (the server computes it).
export function barAccount(picks: { board?: string | null }[], accounts: Record<string, string | null>): string | null {
  const board = picks[0]?.board;
  if (!board || picks.some((p) => p.board !== board) || !Object.hasOwn(accounts, board)) return null;
  return accounts[board] ?? null;
}

// The six steps of the task page: before the status done, the status current, after it to do.
export function timeline(status: TaskStatus) {
  const at = TASK_STATUSES.indexOf(status);
  return TASK_STATUSES.map((s, i) => ({ status: s, state: i < at ? ("done" as const) : i === at ? ("current" as const) : ("todo" as const) }));
}

// The hint of a board on Notificações: Linear gives notifications; Shortcut has none; no token, nothing to read.
export const notificationHint = (trackers: string[]): "shortcut_only" | "no_source" | null =>
  trackers.includes("linear") ? null : trackers.includes("shortcut") ? "shortcut_only" : "no_source";

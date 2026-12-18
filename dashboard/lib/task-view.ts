// The view rules of the Tasks screen, the task page and Notificações (RF3, RF4, RF5, RF9, RF10, RF11; AC6, AC7, AC11,
// AC14), t-free: each screen turns the parts into text. Pure: the client components (the selection bar) import it, so
// no Node built-in and no server module here.
import type { Wait } from "../runner/decide";
import { href, taskHref, type LinkQuery } from "./query";
import { TASK_STATUSES, type TaskStatus } from "./task-status";
import type { PlanLabel, Task } from "./tasks";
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
  if (task.status === "in_progress" && !task.paused && !task.need && !task.waits && task.updatedAt) out.push({ kind: "running", since: task.updatedAt });
  if (task.status === "planning" && s.score !== null) out.push({ kind: "score", score: s.score });
  return out;
}

export { displayKey, displayStatus, rowAction, type DisplayStatus, type RowAction } from "./task-status";

// The plan chips: "all", one per plan id with its title and done/total (missing: no record), then "none" (own plan or
// none yet). The plans' totals and none's add up to all's.
export type PlanFilter = { id: string; title: string | null; total: number; done: number; missing: boolean };
export function planFilters(tasks: Pick<Task, "planLabel" | "status">[]): PlanFilter[] {
  const chip = (id: string, title: string | null, list: typeof tasks, missing = false): PlanFilter => ({ id, title, total: list.length, done: list.filter((t) => t.status === "done").length, missing });
  const plans = Map.groupBy(
    tasks.filter((t) => t.planLabel.kind === "plan"),
    (t) => (t.planLabel as Extract<PlanLabel, { kind: "plan" }>).id,
  );
  return [
    chip("all", null, tasks),
    ...[...plans].map(([id, list]) => {
      const label = list[0].planLabel as Extract<PlanLabel, { kind: "plan" }>;
      return chip(id, label.title, list, label.state === "missing");
    }),
    chip("none", null, tasks.filter((t) => t.planLabel.kind !== "plan")),
  ];
}

// The tasks of a plan chip: "all", "none" (own plan or none yet) or a plan id.
export const filterByPlan = <T extends Pick<Task, "planLabel">>(tasks: T[], id: string): T[] =>
  id === "all" ? tasks : tasks.filter((t) => (id === "none" ? t.planLabel.kind !== "plan" : t.planLabel.kind === "plan" && t.planLabel.id === id));

// The notice: each project whose plan has no record, and how many tickets wait for it.
export const missingPlans = (tasks: Pick<Task, "planLabel">[]) =>
  planFilters(tasks as Pick<Task, "planLabel" | "status">[])
    .filter((f) => f.missing)
    .map(({ id, title, total }) => ({ id, title, waiting: total }));

// The list's order: the tracker's priority (1 first, none last), then the oldest first.
export const byPriority = <T extends Pick<Task, "priority" | "updatedAt">>(tasks: T[]): T[] =>
  tasks.toSorted((a, b) => (a.priority ?? Infinity) - (b.priority ?? Infinity) || (a.updatedAt?.getTime() ?? Infinity) - (b.updatedAt?.getTime() ?? Infinity));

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
  const of = (list: Task[]) => ({ count: list.length, needs: list.some((t) => t.need !== null) });
  return [{ id: "all", name: null as string | null, ...of(tasks) }, ...boards.map((b) => ({ id: b.id, name: b.name as string | null, ...of(tasks.filter((t) => t.board === b.id)) }))];
}

// The account the selection bar names: only when every pick is of one board. `accounts`: board id -> the account
// pickAccount gives (the server computes it).
export function barAccount(picks: { board?: string | null }[], accounts: Record<string, string | null>): string | null {
  const board = picks[0]?.board;
  if (!board || picks.some((p) => p.board !== board) || !Object.hasOwn(accounts, board)) return null;
  return accounts[board] ?? null;
}

// The seven steps of the task page: before the status done, the status current, after it to do.
export function timeline(status: TaskStatus) {
  const at = TASK_STATUSES.indexOf(status);
  return TASK_STATUSES.map((s, i) => ({ status: s, state: i < at ? ("done" as const) : i === at ? ("current" as const) : ("todo" as const) }));
}

// The hint of a board on Notificações: Linear gives notifications; Shortcut has none; no token, nothing to read.
export const notificationHint = (trackers: string[]): "shortcut_only" | "no_source" | null =>
  trackers.includes("linear") ? null : trackers.includes("shortcut") ? "shortcut_only" : "no_source";

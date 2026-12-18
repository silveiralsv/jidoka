// The seven statuses of a task, in board order, and the one rule that gives a task its status (RF2, plan T3/T6). With a
// state file our raw `status:` wins, through statusOf() (lib/status.ts, the one translation of the raw values): a work
// order not started yet takes the tracker's backlog or todo, else todo; a ready one waits in the queue (queued);
// cancelled hides the task (null). Without a state file, the tracker's state type decides. Pure.
import { statusOf, type Status } from "./status";

export const TASK_STATUSES = ["backlog", "todo", "planning", "queued", "in_progress", "in_review", "done"] as const;
export type TaskStatus = (typeof TASK_STATUSES)[number];
export type TrackerState = "backlog" | "todo" | "started" | "done";

const OF_TRACKER: Record<TrackerState, TaskStatus> = { backlog: "backlog", todo: "todo", started: "in_progress", done: "done" };
// `todo` here is a work order not started yet: the tracker says which.
const OF_STATUS: Record<Status, TaskStatus | "tracker"> = {
  todo: "tracker",
  planning: "planning",
  planned: "planning",
  running: "in_progress",
  blocked: "in_progress",
  pr_open: "in_review",
  done: "done",
};

// A started tracker state whose name says the work waits for someone else (review, QA, test, deploy) is in review.
const WAITS = /review|\bqa\b|test|deploy|merge/i;

export function taskStatusOf({ tracker, raw, name }: { tracker: TrackerState | null; raw: string | null; name?: string | null }): TaskStatus | null {
  if (raw === null) return tracker === "started" && name && WAITS.test(name) ? "in_review" : tracker && OF_TRACKER[tracker];
  // statusOf counts cancelled as done; a task hides it, and puts a ready one in the queue. The same reading: the first
  // word, in any case.
  const word = raw.trim().split(/\s+/)[0].toLowerCase();
  if (word === "cancelled") return null;
  if (word === "ready") return "queued";
  const s = OF_STATUS[statusOf(raw)];
  return s !== "tracker" ? s : tracker === "backlog" || tracker === "todo" ? tracker : "todo";
}

// What the Status column of a task says: paused wins; a ready work order is in the queue, or waits for its project's
// plan; any other task its TaskStatus.
type Shown = { paused: Date | null; waits: { reason: string } | null; status: TaskStatus; workOrder: string | null; second: { kind: "tracker" } | { kind: "work_order"; raw: string } };
export type DisplayStatus = "paused" | "queued" | "project_without_plan" | TaskStatus;
export function displayStatus(task: Omit<Shown, "workOrder">): DisplayStatus {
  if (task.paused) return "paused";
  if (task.second.kind === "work_order" && task.second.raw === "ready") return task.waits?.reason === "project_without_plan" ? "project_without_plan" : "queued";
  return task.status;
}

// The i18n key of a DisplayStatus.
export const displayKey = (s: DisplayStatus) =>
  (TASK_STATUSES as readonly string[]).includes(s) ? `tasks.status.${s}` : `tasks.display.${s}`;

// The one button of a row: Retomar a paused ticket, Planejar só este ticket one that waits for its project's plan,
// Pausar a queued one, Parar live work; none while it plans, once it is finished, or without a work order.
export type RowAction = "pause" | "stop" | "resume" | "plan_only";
const LIVE = new Set(["running", "testing", "implementing", "verifying", "publishing", "pr_open", "blocked"]);
export function rowAction(task: Omit<Shown, "status">): RowAction | null {
  if (task.workOrder === null || task.second.kind !== "work_order") return null;
  if (task.paused) return "resume";
  const raw = task.second.raw;
  if (raw === "ready") return task.waits?.reason === "project_without_plan" ? "plan_only" : "pause";
  return LIVE.has(raw) ? "stop" : null;
}

// The six statuses of a task, in board order, and the one rule that gives a task its status (RF2, plan T3/T6). With a
// state file our raw `status:` wins, through statusOf() (lib/status.ts, the one translation of the raw values): a work
// order not started yet takes the tracker's backlog or todo, else todo; cancelled hides the task (null). Without a
// state file, the tracker's state type decides. Pure.
import { statusOf, type Status } from "./status";

export const TASK_STATUSES = ["backlog", "todo", "planning", "in_progress", "in_review", "done"] as const;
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
  // statusOf counts cancelled as done; a task hides it. The same reading: the first word, in any case.
  if (raw.trim().split(/\s+/)[0].toLowerCase() === "cancelled") return null;
  const s = OF_STATUS[statusOf(raw)];
  return s !== "tracker" ? s : tracker === "backlog" || tracker === "todo" ? tracker : "todo";
}

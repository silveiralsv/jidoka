// The small marks of a task, as the trackers draw them: the status icon (dashed Backlog, empty Todo, a quarter of
// Planning, half of In progress, three quarters of In review, a checked Done) and the source badge (L filled for Linear,
// S outlined for Shortcut).
import type { TaskStatus } from "@/lib/task-status";
import { cn } from "@/lib/utils";

const COLOR: Record<TaskStatus, string> = {
  backlog: "#A1A1A1",
  todo: "#737373",
  planning: "#7C3AED",
  in_progress: "#2563EB",
  in_review: "#009689",
  done: "#16A34A",
};
// The filled part of a status's circle.
const PIE: Partial<Record<TaskStatus, string>> = {
  planning: "M7 4 A3 3 0 0 1 10 7 L7 7 Z",
  in_progress: "M7 4 A3 3 0 0 1 7 10 Z",
  in_review: "M7 4 A3 3 0 1 1 4 7 L7 7 Z",
};
export const statusColor = (s: TaskStatus) => COLOR[s];

// `mute`: a step of the task page's timeline that is still to come (gray, empty).
export function StatusIcon({ status, mute = false, className }: { status: TaskStatus; mute?: boolean; className?: string }) {
  const c = COLOR[status];
  return (
    <svg aria-hidden width="14" height="14" viewBox="0 0 14 14" className={cn("shrink-0", className)}>
      {mute ? (
        <circle cx="7" cy="7" r="5.5" fill="#FFFFFF" stroke="#D4D4D4" strokeWidth="1.5" />
      ) : status === "done" ? (
        <>
          <circle cx="7" cy="7" r="6.25" fill={c} />
          <path d="M4.2 7.2l1.9 1.9 3.7-4" fill="none" stroke="#FFFFFF" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
        </>
      ) : (
        <>
          <circle cx="7" cy="7" r="5.5" fill="#FFFFFF" stroke={c} strokeWidth="1.5" strokeDasharray={status === "backlog" ? "2.2 2" : undefined} />
          {PIE[status] && <path d={PIE[status]} fill={c} />}
        </>
      )}
    </svg>
  );
}

// The checked step of the timeline: a black circle with a check.
export function StepDone() {
  return (
    <svg aria-hidden width="14" height="14" viewBox="0 0 14 14" className="shrink-0">
      <circle cx="7" cy="7" r="6.25" fill="#171717" />
      <path d="M4.2 7.2l1.9 1.9 3.7-4" fill="none" stroke="#FFFFFF" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

// `big`: the 28 px badge of a source row on Settings.
export function SourceBadge({ tracker, big = false }: { tracker: string; big?: boolean }) {
  const linear = tracker === "linear";
  return (
    <span
      aria-hidden
      className={cn(
        "flex shrink-0 items-center justify-center font-mono font-semibold",
        big ? "size-7 rounded-sm text-[13px] leading-4" : "size-4 rounded-[4px] text-[10px] leading-3",
        linear ? "bg-primary text-background" : "border border-primary bg-background text-primary",
      )}
    >
      {linear ? "L" : "S"}
    </span>
  );
}

export const trackerName = (tracker: string) => (tracker === "linear" ? "Linear" : tracker === "shortcut" ? "Shortcut" : tracker);

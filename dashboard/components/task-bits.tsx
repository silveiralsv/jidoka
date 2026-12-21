// The small marks of a task, as the trackers draw them: the status icon (dashed Backlog, empty Todo, a quarter of
// Planning and of Queued, half of In progress, three quarters of In review, a checked Done) and the source badge (L
// filled for Linear, S outlined for Shortcut).
import type { Jidoka } from "@/lib/stage";
import type { TaskStatus } from "@/lib/task-status";
import { cn } from "@/lib/utils";

const COLOR: Record<TaskStatus, string> = {
  backlog: "#A1A1A1",
  todo: "#737373",
  planning: "#7C3AED",
  queued: "#4F46E5",
  in_progress: "#2563EB",
  in_review: "#009689",
  done: "#16A34A",
};
// The filled part of a status's circle.
const PIE: Partial<Record<TaskStatus, string>> = {
  planning: "M7 4 A3 3 0 0 1 10 7 L7 7 Z",
  queued: "M7 4 A3 3 0 0 1 10 7 L7 7 Z",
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

// A tracker priority, as Linear draws it: urgent (1) an orange square with "!", high to low (2-4) three bars with 3 to
// 1 of them dark, none three light bars.
export function PriorityIcon({ priority }: { priority: number | null }) {
  if (priority === 1)
    return (
      <svg aria-hidden width="14" height="14" viewBox="0 0 14 14" className="shrink-0">
        <rect x="1" y="1" width="12" height="12" rx="3" fill="#EA580C" />
        <path d="M7 4v3.6M7 9.6v.2" stroke="#FFFFFF" strokeWidth="1.6" strokeLinecap="round" />
      </svg>
    );
  const dark = priority ? 5 - priority : 0;
  return (
    <svg aria-hidden width="14" height="14" viewBox="0 0 14 14" className="shrink-0">
      {[0, 1, 2].map((i) => (
        <rect key={i} x={2 + i * 4} y={9 - i * 3} width="2.5" height={3 + i * 3} rx="0.75" fill={i < dark ? "#404040" : "#D4D4D4"} />
      ))}
    </svg>
  );
}

// What jidoka does with a task (lib/stage.ts), as chips: its stage in blue, then its marks ("needs you" in amber). A
// task with no work order, or with an ended one, is one muted word. `text`: the i18n words of the stage and the marks.
export function JidokaChips({ jidoka, text }: { jidoka: Jidoka | null; text: (key: string) => string }) {
  if (!jidoka || (jidoka.stage === null && jidoka.end === null && jidoka.marks.length === 0)) return <span className="truncate text-xs leading-[22px] text-ring">{text("stage.none")}</span>;
  if (jidoka.end) return <span className="truncate text-xs leading-[22px] text-muted-foreground">{text(`stage.${jidoka.end}`)}</span>;
  return (
    <span className="flex min-w-0 flex-wrap items-center gap-1.5">
      {jidoka.stage && <span className="h-[22px] shrink-0 rounded-full border border-auto px-2.5 text-xs leading-5 whitespace-nowrap text-auto">{text(`stage.${jidoka.stage}`)}</span>}
      {jidoka.marks.map((m) => (
        <span key={m} className={cn("h-[22px] shrink-0 rounded-full px-2.5 text-xs leading-[22px] whitespace-nowrap", m === "needs_you" || m === "project_without_plan" ? "bg-warning/15 text-[#B45309]" : "bg-muted text-neutral-700")}>
          {text(`mark.${m}`)}
        </span>
      ))}
    </span>
  );
}

// The label of a task's plan (lib/work-orders.ts planLabelText): green with a check for an approved plan, amber with a
// dot for a project without plan, gray for a closed one, dashed for none yet.
export function PlanChip({ tone, children, className }: { tone: "ok" | "warn" | "muted" | "none"; children: React.ReactNode; className?: string }) {
  return (
    <span
      className={cn(
        "flex h-[22px] max-w-full min-w-0 items-center gap-1.5 rounded-sm px-2 text-xs leading-4 whitespace-nowrap",
        tone === "ok" ? "bg-success/10 text-success" : tone === "warn" ? "bg-warning/10 text-[#B45309]" : tone === "muted" ? "bg-muted text-muted-foreground" : "border border-dashed text-muted-foreground",
        className,
      )}
    >
      {tone === "ok" && (
        <svg aria-hidden viewBox="0 0 12 12" className="size-3 shrink-0">
          <path d="M2.5 6.2l2.3 2.3 4.7-5" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      )}
      {tone === "warn" && <span className="size-1.5 shrink-0 rounded-full bg-warning" />}
      <span className="truncate">{children}</span>
    </span>
  );
}

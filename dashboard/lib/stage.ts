// What jidoka does with a ticket, as its own metadata: the stage of a work order and its marks. The ticket's status is
// never here: it is the column of its board (lib/tasks.ts `column`). The stage is read from the raw `status:` of the
// state file, the one place a Planner and a Lead write it; nothing else in the file says it. Pure.
export const STAGES = ["plan", "review", "execute", "pr", "merge"] as const;
export type Stage = (typeof STAGES)[number];
// How the work order ended: delivered (its work is merged or needs no pull request) or closed (cancelled, or the board
// closed it).
export type End = "delivered" | "closed";
export const MARKS = ["queued", "paused", "needs_you", "waits_other", "project_without_plan"] as const;
export type Mark = (typeof MARKS)[number];
export type Jidoka = { stage: Stage | null; end: End | null; marks: Mark[] };

const word = (raw: string) => raw.trim().split(/\s+/)[0].toLowerCase();

// A Map, so a raw value like "constructor" is not read from Object.prototype.
const STAGE = new Map<string, Stage>(
  Object.entries({
    planning: "plan",
    designing: "plan",
    plan_ready: "review",
    design_ready: "review",
    waiting_approval: "review",
    approved: "execute",
    ready: "execute",
    pr_open: "pr",
    monitoring: "pr",
    merging: "merge",
  } satisfies Record<string, Stage>),
);
const NOT_STARTED = new Set(["", "idle", "queued", "new", "todo"]);
const DELIVERED = new Set(["done"]);
const CLOSED = new Set(["cancelled", "closed"]);
// The work stopped where it was: with a pull request it follows the pull request, else it executes.
const STOPPED = new Map<string, Mark>([
  ["on_hold", "waits_other"],
  ["blocked", "needs_you"],
  ["failed", "needs_you"],
]);

// The stage and marks the raw status alone gives. An unknown word is a step of the work: execute.
export function stageOf(raw: string, hasPr = false): Jidoka {
  const w = word(raw);
  if (DELIVERED.has(w)) return { stage: null, end: "delivered", marks: [] };
  if (CLOSED.has(w)) return { stage: null, end: "closed", marks: [] };
  if (NOT_STARTED.has(w)) return { stage: null, end: null, marks: [] };
  const stopped = STOPPED.get(w);
  if (stopped) return { stage: hasPr ? "pr" : "execute", end: null, marks: [stopped] };
  return { stage: STAGE.get(w) ?? "execute", end: null, marks: w === "ready" || w === "approved" ? ["queued"] : w === "plan_ready" || w === "design_ready" || w === "waiting_approval" ? ["needs_you"] : [] };
}

// The same, with what the work order says around its status: a pause, a need of the user, a project without a plan.
export function jidokaOf(o: { raw: string; hasPr: boolean; paused: boolean; needs: boolean; withoutPlan: boolean }): Jidoka {
  const j = stageOf(o.raw, o.hasPr);
  if (j.end) return j;
  const marks = new Set(j.marks);
  if (o.paused) marks.add("paused");
  if (o.needs) marks.add("needs_you");
  if (o.withoutPlan) marks.add("project_without_plan");
  return { ...j, marks: MARKS.filter((m) => marks.has(m)) };
}

// The work order is at work in a live session, or about to be: it takes its board's column forward (runner/board.ts).
export const isLive = (raw: string) => {
  const j = stageOf(raw);
  return !j.end && j.stage !== null;
};

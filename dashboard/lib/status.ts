// The seven statuses of a work order, in board order, and the raw `status:` values of a state.md that give each.
// The only place that knows the raw values: everything else calls statusOf().
export const STATUSES = ["todo", "planning", "planned", "running", "pr_open", "blocked", "done"] as const;
export type Status = (typeof STATUSES)[number];

// A Map, so a raw value like "constructor" is not read from Object.prototype.
const RAW = new Map<string, Status>(
  Object.entries({
    "": "todo", // a state file without a status
    idle: "todo",
    queued: "todo",
    new: "todo",
    todo: "todo",
    planning: "planning", // the Planner works
    designing: "planning",
    design_ready: "planned", // v1 design gate
    plan_ready: "planned", // v1 plan gate
    waiting_approval: "planned",
    approved: "planned",
    ready: "planned",
    on_hold: "planned", // waits for another person
    running: "running",
    testing: "running",
    implementing: "running",
    verifying: "running",
    publishing: "running",
    promoting: "running",
    monitoring: "running",
    pr_open: "pr_open",
    blocked: "blocked",
    failed: "blocked",
    done: "done",
    cancelled: "done",
    closed: "done",
  } satisfies Record<string, Status>),
);

// Only the first word counts, in any case ("done (round 3)" is done). An unknown value is a stage at work: running.
export const statusOf = (raw: string): Status => RAW.get(raw.trim().split(/\s+/)[0].toLowerCase()) ?? "running";

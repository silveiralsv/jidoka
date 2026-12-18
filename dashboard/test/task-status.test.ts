// JIDOKA-TASKS B2 · lib/task-status.ts (pure, new): the task statuses and the one rule that gives a task its status
// from the tracker's state and the raw `status:` of its state file (RF2, AC3, AC4, plan T3/T6).
// - `TASK_STATUSES = ["backlog", "todo", "planning", "queued", "in_progress", "in_review", "done"]` (in that order),
//   `TaskStatus`. QUEUED (plano-sem-pai): a work order with raw status `ready` is `queued`, a bucket of its own.
// - `taskStatusOf({ tracker: "backlog" | "todo" | "started" | "done" | null, raw: string | null }): TaskStatus | null`.
//   With a state file (raw not null) OUR status wins; null = the task is hidden (cancelled). Without a state file the
//   tracker's state type decides. The raw value is read like lib/status.ts statusOf: the first word, in any case.
// lib/status.ts and its seven statuses stay as they are (status.test.ts). The module is loaded per test, so each test
// fails on its own until it exists.
import { describe, expect, it } from "vitest";

const taskStatus = () => import("../lib/task-status");

type Tracker = "backlog" | "todo" | "started" | "done" | null;
const TRACKERS: Tracker[] = ["backlog", "todo", "started", "done", null];

// AC4: every raw status the repository knows (the table of status.test.ts) and the task status it gives, whatever the
// tracker says.
const OURS: [raw: string, expected: string][] = [
  ["planning", "planning"],
  ["designing", "planning"],
  ["design_ready", "planning"],
  ["plan_ready", "planning"],
  ["waiting_approval", "planning"],
  ["approved", "planning"],
  ["ready", "queued"], // QUEUED: a ready work order waits in the queue: its own bucket, not planning
  ["on_hold", "planning"],
  ["running", "in_progress"],
  ["testing", "in_progress"],
  ["implementing", "in_progress"],
  ["verifying", "in_progress"],
  ["publishing", "in_progress"],
  ["promoting", "in_progress"],
  ["monitoring", "in_progress"],
  ["blocked", "in_progress"],
  ["failed", "in_progress"],
  ["waiting", "in_progress"],
  ["pr_open", "in_review"],
  ["done", "done"],
  ["closed", "done"],
];

// The raw values that mean "not started yet": the tracker's backlog or todo when it says so, else todo.
const NOT_STARTED = ["", "idle", "queued", "new", "todo"];

describe("AC4: the seven task statuses", () => {
  it("QUEUED: TASK_STATUSES are backlog, todo, planning, queued, in_progress, in_review, done, in that order", async () => {
    expect((await taskStatus()).TASK_STATUSES).toEqual(["backlog", "todo", "planning", "queued", "in_progress", "in_review", "done"]);
  });
});

describe("QUEUED: a ready work order is queued, the planning statuses stay planning", () => {
  it("QUEUED: raw ready (any case, extra words) is queued with any tracker state", async () => {
    const { taskStatusOf } = await taskStatus();
    for (const tracker of TRACKERS) for (const raw of ["ready", "Ready", "ready (after ACM-480)"]) expect(taskStatusOf({ tracker, raw }), `${raw} / ${tracker}`).toBe("queued");
  });

  it("QUEUED: planning, designing, waiting_approval, approved, plan_ready, design_ready and on_hold stay planning", async () => {
    const { taskStatusOf } = await taskStatus();
    for (const raw of ["planning", "designing", "waiting_approval", "approved", "plan_ready", "design_ready", "on_hold"]) expect(taskStatusOf({ tracker: "todo", raw }), raw).toBe("planning");
  });
});

describe("AC4: with a state file, our status wins over the tracker's", () => {
  for (const [raw, expected] of OURS)
    it(`AC4: raw ${JSON.stringify(raw)} is ${expected} with any tracker state`, async () => {
      const { taskStatusOf } = await taskStatus();
      for (const tracker of TRACKERS) expect(taskStatusOf({ tracker, raw }), `tracker ${tracker}`).toBe(expected);
    });

  it("AC4: an unknown raw value is a stage at work: in_progress, with any tracker state", async () => {
    const { taskStatusOf } = await taskStatus();
    for (const raw of ["reviewing", "constructor", "__proto__"])
      for (const tracker of TRACKERS) expect(taskStatusOf({ tracker, raw }), `${raw} / ${tracker}`).toBe("in_progress");
  });

  it("AC4: cancelled hides the task (null), with any tracker state", async () => {
    const { taskStatusOf } = await taskStatus();
    for (const tracker of TRACKERS) expect(taskStatusOf({ tracker, raw: "cancelled" }), `tracker ${tracker}`).toBeNull();
  });

  for (const raw of NOT_STARTED)
    it(`AC4: raw ${JSON.stringify(raw)} takes the tracker's backlog or todo, else todo`, async () => {
      const { taskStatusOf } = await taskStatus();
      expect(taskStatusOf({ tracker: "backlog", raw })).toBe("backlog");
      expect(taskStatusOf({ tracker: "todo", raw })).toBe("todo");
      expect(taskStatusOf({ tracker: null, raw })).toBe("todo");
      expect(taskStatusOf({ tracker: "started", raw })).toBe("todo");
    });

  it("AC4: only the first word counts, in any case (as lib/status.ts reads it)", async () => {
    const { taskStatusOf } = await taskStatus();
    expect(taskStatusOf({ tracker: "todo", raw: "done (round 3)" })).toBe("done");
    expect(taskStatusOf({ tracker: "todo", raw: "PR_OPEN" })).toBe("in_review");
    expect(taskStatusOf({ tracker: "todo", raw: "Cancelled" })).toBeNull();
    expect(taskStatusOf({ tracker: "backlog", raw: "  Queued " })).toBe("backlog");
  });
});

describe("AC3: without a state file, the tracker's state type decides", () => {
  it("AC3: backlog -> backlog, todo -> todo, started -> in_progress, done -> done", async () => {
    const { taskStatusOf } = await taskStatus();
    expect(taskStatusOf({ tracker: "backlog", raw: null })).toBe("backlog");
    expect(taskStatusOf({ tracker: "todo", raw: null })).toBe("todo");
    expect(taskStatusOf({ tracker: "started", raw: null })).toBe("in_progress");
    expect(taskStatusOf({ tracker: "done", raw: null })).toBe("done");
  });

  it("AC3: every answer is one of the task statuses or null", async () => {
    const { TASK_STATUSES, taskStatusOf } = await taskStatus();
    const raws = [null, ...OURS.map(([r]) => r), ...NOT_STARTED, "cancelled", "reviewing"];
    for (const tracker of TRACKERS)
      for (const raw of raws) {
        const s = taskStatusOf({ tracker, raw });
        if (s !== null) expect(TASK_STATUSES as readonly string[], `${tracker} / ${raw}`).toContain(s);
      }
  });
});

describe("a started tracker state that waits for someone else", () => {
  it("is in review by its name, only without a state file", async () => {
    const { taskStatusOf } = await import("../lib/task-status");
    for (const name of ["In Review", "In QA", "Ready for Test", "Ready to Deploy"]) expect(taskStatusOf({ tracker: "started", raw: null, name })).toBe("in_review");
    expect(taskStatusOf({ tracker: "started", raw: null, name: "In Progress" })).toBe("in_progress");
    expect(taskStatusOf({ tracker: "todo", raw: null, name: "Ready for Review" })).toBe("todo");
    expect(taskStatusOf({ tracker: "started", raw: "implementing", name: "In Review" })).toBe("in_progress");
  });
});

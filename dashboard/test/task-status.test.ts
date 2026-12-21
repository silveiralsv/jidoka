// JIDOKA-TASKS B2 · lib/task-status.ts (pure): the task statuses and the one rule that gives a task its status
// (RF2, AC3, AC4, plan T3/T6).
// - `TASK_STATUSES = ["backlog", "todo", "planning", "queued", "in_progress", "in_review", "done"]` (in that order),
//   `TaskStatus`.
// - `taskStatusOf({ tracker: "backlog" | "todo" | "started" | "done" | null, raw: string | null, name? }): TaskStatus | null`.
//   Board lifecycle: the board always wins. When a tracker has the ticket (`tracker` not null) the status is the type of
//   its column (a started column named review, QA, test, deploy or merge is in_review), whatever the work order says:
//   the raw `status:` is then the jidoka stage (lib/stage.ts, stage.test.ts). The raw value decides only for a work
//   order no tracker has (`tracker: null`): read like lib/status.ts statusOf (the first word, in any case), `ready` is
//   queued and `cancelled` hides the task (null).
// lib/status.ts and its seven statuses stay as they are (status.test.ts). The module is loaded per test.
import { describe, expect, it } from "vitest";

const taskStatus = () => import("../lib/task-status");

type Tracker = "backlog" | "todo" | "started" | "done";
const OF_TRACKER: [Tracker, string][] = [
  ["backlog", "backlog"],
  ["todo", "todo"],
  ["started", "in_progress"],
  ["done", "done"],
];

// Every raw status the repository knows (the table of status.test.ts) and the task status it gives to a work order
// that no tracker has.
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

// The raw values that mean "not started yet".
const NOT_STARTED = ["", "idle", "queued", "new", "todo"];
const EVERY_RAW = [...OURS.map(([r]) => r), ...NOT_STARTED, "cancelled", "reviewing", "constructor", "__proto__", "Ready", "done (round 3)"];

describe("AC4: the seven task statuses", () => {
  it("QUEUED: TASK_STATUSES are backlog, todo, planning, queued, in_progress, in_review, done, in that order", async () => {
    expect((await taskStatus()).TASK_STATUSES).toEqual(["backlog", "todo", "planning", "queued", "in_progress", "in_review", "done"]);
  });
});

describe("board lifecycle: with a ticket in a tracker, the board's column is the status", () => {
  for (const [tracker, expected] of OF_TRACKER)
    it(`a ${tracker} column is ${expected}, whatever the work order's raw status (or none)`, async () => {
      const { taskStatusOf } = await taskStatus();
      for (const raw of [null, ...EVERY_RAW]) expect(taskStatusOf({ tracker, raw }), `raw ${raw}`).toBe(expected);
    });

  it("the tracker wins over a raw ready, done, running and cancelled", async () => {
    const { taskStatusOf } = await taskStatus();
    expect(taskStatusOf({ tracker: "todo", raw: "ready" })).toBe("todo"); // not queued: the queue is a mark of the stage
    expect(taskStatusOf({ tracker: "started", raw: "done" })).toBe("in_progress"); // the board has not closed it yet
    expect(taskStatusOf({ tracker: "backlog", raw: "running" })).toBe("backlog");
    expect(taskStatusOf({ tracker: "todo", raw: "cancelled" })).toBe("todo"); // no longer hidden: the board still has it
    expect(taskStatusOf({ tracker: "done", raw: "planning" })).toBe("done");
  });

  it("a started column that waits for someone else (review, QA, test, deploy, merge) is in_review, with or without a work order", async () => {
    const { taskStatusOf } = await taskStatus();
    for (const name of ["In Review", "In QA", "Ready for Test", "Ready To Test", "Ready to Deploy", "Ready to Merge"])
      for (const raw of [null, "implementing", "ready", "done"]) expect(taskStatusOf({ tracker: "started", raw, name }), `${name} / ${raw}`).toBe("in_review");
    expect(taskStatusOf({ tracker: "started", raw: null, name: "In Progress" })).toBe("in_progress");
    expect(taskStatusOf({ tracker: "started", raw: "pr_open", name: "In Progress" })).toBe("in_progress");
    expect(taskStatusOf({ tracker: "started", raw: null, name: null })).toBe("in_progress");
  });

  it("only a started column is read by its name: a todo or done column named like a review keeps its type", async () => {
    const { taskStatusOf } = await taskStatus();
    expect(taskStatusOf({ tracker: "todo", raw: null, name: "Ready for Review" })).toBe("todo");
    expect(taskStatusOf({ tracker: "backlog", raw: "pr_open", name: "To Review" })).toBe("backlog");
    expect(taskStatusOf({ tracker: "done", raw: null, name: "Deployed" })).toBe("done");
  });
});

describe("AC4: a work order no tracker has (tracker null): its raw status decides", () => {
  for (const [raw, expected] of OURS)
    it(`AC4: raw ${JSON.stringify(raw)} is ${expected}`, async () => {
      expect((await taskStatus()).taskStatusOf({ tracker: null, raw })).toBe(expected);
    });

  it("QUEUED: raw ready (any case, extra words) is queued", async () => {
    const { taskStatusOf } = await taskStatus();
    for (const raw of ["ready", "Ready", "ready (after ACM-480)"]) expect(taskStatusOf({ tracker: null, raw }), raw).toBe("queued");
  });

  it("AC4: an unknown raw value is a stage at work: in_progress", async () => {
    const { taskStatusOf } = await taskStatus();
    for (const raw of ["reviewing", "constructor", "__proto__"]) expect(taskStatusOf({ tracker: null, raw }), raw).toBe("in_progress");
  });

  it("AC4: cancelled hides the task (null)", async () => {
    expect((await taskStatus()).taskStatusOf({ tracker: null, raw: "cancelled" })).toBeNull();
  });

  for (const raw of NOT_STARTED)
    it(`AC4: raw ${JSON.stringify(raw)} (not started yet) is todo`, async () => {
      expect((await taskStatus()).taskStatusOf({ tracker: null, raw })).toBe("todo");
    });

  it("AC4: only the first word counts, in any case (as lib/status.ts reads it)", async () => {
    const { taskStatusOf } = await taskStatus();
    expect(taskStatusOf({ tracker: null, raw: "done (round 3)" })).toBe("done");
    expect(taskStatusOf({ tracker: null, raw: "PR_OPEN" })).toBe("in_review");
    expect(taskStatusOf({ tracker: null, raw: "Cancelled" })).toBeNull();
    expect(taskStatusOf({ tracker: null, raw: "  Queued " })).toBe("todo");
  });

  it("no tracker and no work order: null", async () => {
    expect((await taskStatus()).taskStatusOf({ tracker: null, raw: null })).toBeNull();
  });
});

describe("AC3: every answer is a task status", () => {
  it("AC3: every answer is one of the task statuses or null", async () => {
    const { TASK_STATUSES, taskStatusOf } = await taskStatus();
    for (const tracker of [...OF_TRACKER.map(([t]) => t), null])
      for (const raw of [null, ...EVERY_RAW]) {
        const s = taskStatusOf({ tracker, raw });
        if (s !== null) expect(TASK_STATUSES as readonly string[], `${tracker} / ${raw}`).toContain(s);
      }
  });
});

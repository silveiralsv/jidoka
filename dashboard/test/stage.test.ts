// Board lifecycle · lib/stage.ts (pure): what jidoka does with a ticket, read from the raw `status:` of its state file.
// `stageOf(raw, hasPr)` gives { stage: plan | review | execute | pr | merge | null, end: delivered | closed | null,
// marks }; `jidokaOf` adds the marks the work order says around its status; `isLive` is "at work, or about to be".
import { describe, expect, it } from "vitest";
import { isLive, jidokaOf, MARKS, STAGES, stageOf } from "../lib/stage";

const j = (stage: string | null, end: string | null = null, marks: string[] = []) => ({ stage, end, marks });

// raw status -> what stageOf gives without a pull request.
const TABLE: [raw: string, expected: ReturnType<typeof j>][] = [
  ["planning", j("plan")],
  ["designing", j("plan")],
  ["plan_ready", j("review", null, ["needs_you"])],
  ["design_ready", j("review", null, ["needs_you"])],
  ["waiting_approval", j("review", null, ["needs_you"])],
  ["approved", j("execute", null, ["queued"])],
  ["ready", j("execute", null, ["queued"])],
  ["running", j("execute")],
  ["testing", j("execute")],
  ["implementing", j("execute")],
  ["verifying", j("execute")],
  ["publishing", j("execute")],
  ["pr_open", j("pr")],
  ["monitoring", j("pr")],
  ["merging", j("merge")],
  ["on_hold", j("execute", null, ["waits_other"])],
  ["blocked", j("execute", null, ["needs_you"])],
  ["failed", j("execute", null, ["needs_you"])],
  ["done", j(null, "delivered")],
  ["cancelled", j(null, "closed")],
  ["closed", j(null, "closed")],
  ["", j(null)],
  ["idle", j(null)],
  ["queued", j(null)],
  ["new", j(null)],
  ["todo", j(null)],
];

describe("stageOf", () => {
  it("the stages and the marks, in their order", () => {
    expect(STAGES).toEqual(["plan", "review", "execute", "pr", "merge"]);
    expect(MARKS).toEqual(["queued", "paused", "needs_you", "waits_other", "project_without_plan"]);
  });

  for (const [raw, expected] of TABLE)
    it(`raw ${JSON.stringify(raw)}: stage ${expected.stage}, end ${expected.end}, marks [${expected.marks}]`, () => {
      expect(stageOf(raw)).toEqual(expected);
    });

  it("a stopped work order (on_hold, blocked, failed) with a pull request follows the pull request", () => {
    expect(stageOf("on_hold", true)).toEqual(j("pr", null, ["waits_other"]));
    expect(stageOf("blocked", true)).toEqual(j("pr", null, ["needs_you"]));
    expect(stageOf("failed", true)).toEqual(j("pr", null, ["needs_you"]));
  });

  it("a pull request changes nothing else", () => {
    for (const [raw, expected] of TABLE.filter(([r]) => !["on_hold", "blocked", "failed"].includes(r))) expect(stageOf(raw, true), raw).toEqual(expected);
  });

  it("an unknown word is a step of the work: execute, also a name of Object.prototype", () => {
    for (const raw of ["reviewing", "promoting", "constructor", "__proto__", "toString"]) expect(stageOf(raw), raw).toEqual(j("execute"));
  });

  it("only the first word counts, in any case", () => {
    expect(stageOf("done (round 3)")).toEqual(j(null, "delivered"));
    expect(stageOf("  PR_OPEN  ")).toEqual(j("pr"));
    expect(stageOf("Ready (after ACM-480)")).toEqual(j("execute", null, ["queued"]));
    expect(stageOf("Cancelled by Alex")).toEqual(j(null, "closed"));
  });
});

describe("jidokaOf", () => {
  const of = (raw: string, o: Partial<Parameters<typeof jidokaOf>[0]> = {}) => jidokaOf({ raw, hasPr: false, paused: false, needs: false, withoutPlan: false, ...o });

  it("with nothing around the status: the same as stageOf", () => {
    for (const [raw, expected] of TABLE) expect(of(raw), raw).toEqual(expected);
    expect(of("blocked", { hasPr: true })).toEqual(j("pr", null, ["needs_you"]));
  });

  it("a pause, a need of the user and a project without a plan are marks", () => {
    expect(of("running", { paused: true })).toEqual(j("execute", null, ["paused"]));
    expect(of("running", { needs: true })).toEqual(j("execute", null, ["needs_you"]));
    expect(of("ready", { withoutPlan: true })).toEqual(j("execute", null, ["queued", "project_without_plan"]));
  });

  it("the marks come in the order of MARKS, each once", () => {
    expect(of("ready", { paused: true, needs: true, withoutPlan: true }).marks).toEqual(["queued", "paused", "needs_you", "project_without_plan"]);
    expect(of("on_hold", { paused: true, needs: true }).marks).toEqual(["paused", "needs_you", "waits_other"]);
    expect(of("blocked", { needs: true }).marks).toEqual(["needs_you"]);
  });

  it("a work order not started yet keeps stage null and still takes its marks", () => {
    expect(of("", { paused: true })).toEqual(j(null, null, ["paused"]));
  });

  it("an ended work order gets no marks", () => {
    for (const [raw, end] of [["done", "delivered"], ["cancelled", "closed"], ["closed", "closed"]]) expect(of(raw, { hasPr: true, paused: true, needs: true, withoutPlan: true }), raw).toEqual(j(null, end));
  });
});

describe("isLive", () => {
  it("true for a work order with a stage, queued or stopped ones included", () => {
    for (const raw of ["planning", "waiting_approval", "ready", "running", "pr_open", "merging", "on_hold", "blocked", "failed", "reviewing"]) expect(isLive(raw), raw).toBe(true);
  });

  it("false for one not started yet and for an ended one", () => {
    for (const raw of ["", "idle", "queued", "new", "todo", "done", "done (round 3)", "cancelled", "closed"]) expect(isLive(raw), raw).toBe(false);
  });
});

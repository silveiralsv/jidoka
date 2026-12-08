// JIDOKA-ENXUTO P1 · lib/status.ts: the only place that knows the raw `status:` values of a state.md.
// - `type Status = "todo" | "planning" | "planned" | "running" | "pr_open" | "blocked" | "done"`, `STATUSES` in that
//   order. JIDOKA-FLUXO F1 (RF9, AC6) adds `planning` (the Planner works: raw planning, designing); `planned` is a plan
//   that is ready (waits for approval, or ready to run).
// - `statusOf(raw: string): Status`. Only the first word counts, in any case. An unknown non-empty value is "running".
// The module is loaded per test, so each test fails on its own until the module exists.
import { describe, expect, it } from "vitest";

const status = () => import("../lib/status");

// AC1: every raw status the repository knows, with the file that writes or reads it, and its status.
// The list, with line numbers, is in ~/claude-workflows/JIDOKA-ENXUTO/P1/tdd.md.
const KNOWN: [raw: string, expected: string, source: string][] = [
  ["", "todo", "lib/data.ts IDLE: a state file without a status"],
  ["idle", "todo", "skills/jidoka: a CTO asks file with no open item"],
  ["queued", "todo", "skills/jidoka (v1 queue), lib/data.ts IDLE, cto-board main.js NO_LEAD"],
  ["new", "todo", "the P1 contract"],
  ["todo", "todo", "the P1 contract"],
  ["planning", "planning", "skills/jidoka, agents/opus-high-planner, orchestrated-development v1, lib/data.ts PLANNED"],
  ["designing", "planning", "skills/jidoka, agents/opus-high-planner, orchestrated-development v1, lib/data.ts PLANNED"],
  ["design_ready", "planned", "orchestrated-development v1 design gate, cto-board parse.js STAGE, lib/data.ts WAITING"],
  ["plan_ready", "planned", "orchestrated-development v1 plan gate, cto-board parse.js STAGE, lib/data.ts WAITING"],
  ["waiting_approval", "planned", "skills/jidoka, agents/opus-high-planner, lib/data.ts PLANNED"],
  ["approved", "planned", "orchestrated-development v1 and opus-high-planner (goal.md / plan.md frontmatter)"],
  ["ready", "planned", "skills/jidoka, agents/opus-high-planner (a child or a parent ready to run)"],
  ["on_hold", "planned", "skills/jidoka (waits for another person), lib/data.ts IDLE"],
  ["running", "running", "skills/jidoka (a parent with live children)"],
  ["testing", "running", "orchestrated-development Lead rule 3, skills/jidoka"],
  ["implementing", "running", "orchestrated-development Lead rule 3, skills/jidoka"],
  ["verifying", "running", "orchestrated-development Lead rule 3, skills/jidoka"],
  ["publishing", "running", "orchestrated-development Lead rule 3, skills/jidoka"],
  ["promoting", "running", "orchestrated-development Lead rule 3 and 7 (MERGED), skills/jidoka"],
  ["monitoring", "running", "cto-board parse.js STAGE and parse.check.mjs, lib/data.ts STAGE"],
  ["pr_open", "pr_open", "orchestrated-development Lead rule 7, skills/jidoka"],
  ["blocked", "blocked", "orchestrated-development Lead rule 4, skills/jidoka (also the CTO asks file)"],
  ["failed", "blocked", "orchestrated-development Lead rule 3, agents/opus-high-planner, skills/jidoka"],
  ["done", "done", "orchestrated-development, agents/opus-high-planner, skills/jidoka"],
  ["cancelled", "done", "skills/jidoka, agents/opus-high-planner"],
  ["closed", "done", "lib/data.ts CLOSED and planState"],
];

describe("AC1, AC6: the seven statuses", () => {
  it("AC6: STATUSES are the seven statuses, in board order (planning between todo and planned)", async () => {
    expect((await status()).STATUSES).toEqual(["todo", "planning", "planned", "running", "pr_open", "blocked", "done"]);
  });

  it.each(KNOWN)("AC1: %j is %s (%s)", async (raw, expected) => {
    expect((await status()).statusOf(raw)).toBe(expected);
  });

  it("AC1: every known raw status gives one of the seven statuses", async () => {
    const { STATUSES, statusOf } = await status();
    const untranslated = KNOWN.map(([raw]) => raw).filter((raw) => !(STATUSES as readonly string[]).includes(statusOf(raw)));
    expect(untranslated).toEqual([]);
  });
});

describe("AC1: the first word, in any case", () => {
  it.each([
    ["done (round 3)", "done"],
    ["DONE", "done"],
    ["Pr_Open", "pr_open"],
    ["Waiting_Approval", "planned"],
    ["failed (CI red twice)", "blocked"],
    ["queued by the CTO", "todo"],
    ["BLOCKED since monday", "blocked"],
  ])("AC1: %j is %s", async (raw, expected) => {
    expect((await status()).statusOf(raw)).toBe(expected);
  });
});

describe("AC1: an unknown value", () => {
  it.each(["reviewing", "rebasing", "fixing-ci", "x"])("AC1: unknown %j is running", async (raw) => {
    expect((await status()).statusOf(raw)).toBe("running");
  });
});

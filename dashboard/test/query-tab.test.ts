// JIDOKA-ENXUTO P9 · readTab in lib/query.ts: the `?tab` of the task page, parsed in one place. The values: goal,
// plan and chat. PLANO-SEM-PAI P3: there is no project row any more, so the `tickets` tab and the `project` option are
// gone; `tickets` is an unknown tab. Anything else falls back to plan when there is a plan or no goal, else to goal.
import { describe, expect, it } from "vitest";
import { readTab } from "../lib/query";

type Ctx = { hasPlan: boolean; hasGoal: boolean };

const TICKET: Ctx = { hasPlan: true, hasGoal: true };

describe("readTab: the tab of the task page", () => {
  it("RF7: `chat` is a tab, and does not need a goal or a plan", () => {
    expect(readTab("chat", TICKET)).toBe("chat");
    expect(readTab("chat", { hasPlan: false, hasGoal: false })).toBe("chat");
  });

  it("RF7: goal and plan are tabs of every work order, even without that document (the page says it is missing)", () => {
    for (const ctx of [TICKET, { hasPlan: false, hasGoal: false }]) {
      expect(readTab("goal", ctx)).toBe("goal");
      expect(readTab("plan", ctx)).toBe("plan");
    }
  });

  it("P3: `tickets` is no tab any more: the default", () => {
    expect(readTab("tickets", TICKET)).toBe("plan");
    expect(readTab("tickets", { hasPlan: false, hasGoal: true })).toBe("goal");
  });

  it("RF7: no tab or an unknown one: plan when there is a plan", () => {
    for (const v of ["", "chats", "CHAT", "Chat", " chat", "plan.md", "goal.md"]) {
      expect(readTab(v, TICKET)).toBe("plan");
      expect(readTab(v, { hasPlan: true, hasGoal: false })).toBe("plan");
    }
  });

  it("RF7: no tab or an unknown one: goal when there is a goal and no plan", () => {
    expect(readTab("", { hasPlan: false, hasGoal: true })).toBe("goal");
    expect(readTab("x", { hasPlan: false, hasGoal: true })).toBe("goal");
  });

  it("RF7: no tab or an unknown one: plan when there is neither", () => {
    expect(readTab("", { hasPlan: false, hasGoal: false })).toBe("plan");
    expect(readTab("x", { hasPlan: false, hasGoal: false })).toBe("plan");
  });
});

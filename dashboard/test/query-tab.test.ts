// JIDOKA-ENXUTO P9 · readTab in lib/query.ts: the `?tab` of the work order page, parsed in one place (the page parsed
// it inline). The values: goal, plan, tickets (a project only) and, new, chat (a project or a ticket). Anything else
// falls back to plan when there is a plan or no goal, else to goal: the rule the page has today.
import { describe, expect, it } from "vitest";
import { readTab } from "../lib/query";

type Ctx = { project: boolean; hasPlan: boolean; hasGoal: boolean };

const TICKET: Ctx = { project: false, hasPlan: true, hasGoal: true };
const PROJECT: Ctx = { project: true, hasPlan: true, hasGoal: true };

describe("readTab: the tab of the work order page", () => {
  it("RF7: `chat` is a tab of a ticket and of a project", () => {
    expect(readTab("chat", TICKET)).toBe("chat");
    expect(readTab("chat", PROJECT)).toBe("chat");
  });

  it("RF7: `chat` does not need a goal or a plan", () => {
    expect(readTab("chat", { project: false, hasPlan: false, hasGoal: false })).toBe("chat");
  });

  it("RF7: goal and plan are tabs of every work order, even without that document (the page says it is missing)", () => {
    for (const ctx of [TICKET, PROJECT, { project: false, hasPlan: false, hasGoal: false }]) {
      expect(readTab("goal", ctx)).toBe("goal");
      expect(readTab("plan", ctx)).toBe("plan");
    }
  });

  it("RF7: `tickets` is a tab of a project only; a ticket falls back to the default", () => {
    expect(readTab("tickets", PROJECT)).toBe("tickets");
    expect(readTab("tickets", TICKET)).toBe("plan");
    expect(readTab("tickets", { project: false, hasPlan: false, hasGoal: true })).toBe("goal");
  });

  it("RF7: no tab or an unknown one: plan when there is a plan", () => {
    for (const v of ["", "chats", "CHAT", "Chat", " chat", "plan.md", "goal.md"]) {
      expect(readTab(v, TICKET)).toBe("plan");
      expect(readTab(v, { project: true, hasPlan: true, hasGoal: false })).toBe("plan");
    }
  });

  it("RF7: no tab or an unknown one: goal when there is a goal and no plan", () => {
    expect(readTab("", { project: false, hasPlan: false, hasGoal: true })).toBe("goal");
    expect(readTab("x", { project: true, hasPlan: false, hasGoal: true })).toBe("goal");
  });

  it("RF7: no tab or an unknown one: plan when there is neither", () => {
    expect(readTab("", { project: false, hasPlan: false, hasGoal: false })).toBe("plan");
    expect(readTab("x", { project: true, hasPlan: false, hasGoal: false })).toBe("plan");
  });
});

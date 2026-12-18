// PLANO-SEM-PAI P1 · lib/plan-match.ts `findPlan(ticket, states)`, pure (replaces lib/parent-match.ts findParent). The
// OPEN plan record of a ticket: a state with `kind: plan` and `closed` none (null), whose ticket is the ticket's parent
// issue, else its Linear project (`P-<PROJECT>`, lib/plan-link.ts projectTicket), else its Shortcut epic. A closed plan
// record does not match (D3). A work order (any status) never matches. Two folders with one ticket: the stateByTicket
// rule. `ticket`: `{ parent?, project?, epic? }` as the trackers give them.
// Contract (planIdOf): `planIdOf(ticket)` gives the plan id the ticket WOULD have, matched or not: its parent issue,
// else `P-<PROJECT>`, else its epic; null when it has none. Intake writes it as `plan:` when no record exists (AC5).
// The module is loaded per test, so each test fails on its own until it exists.
import { describe, expect, it } from "vitest";
import type { State } from "../lib/sources/states";
import { planRecord, ticketWo } from "./runner-fixtures";

type Ref = { parent?: string | null; project?: string | null; epic?: string | null };
type Mod = { findPlan: (t: Ref, states: State[]) => State | null; planIdOf: (t: Ref) => string | null };
const mod = async () => (await import("../lib/plan-match")) as unknown as Mod;
const find = async (t: Ref, states: State[]) => (await mod()).findPlan(t, states);

const CLOSED = new Date("2026-12-10T10:00:00-03:00");

describe("findPlan: what names a plan", () => {
  it("AC9: a Linear parent identifier finds the open plan record of that ticket", async () => {
    const p = planRecord("ACM-9800");
    expect(await find({ parent: "ACM-9800", project: null }, [ticketWo("ACM-9700"), p])).toBe(p);
  });

  it("AC9: a Linear project name finds the plan record P-<PROJECT>", async () => {
    const p = planRecord("P-QUOTES-REDESIGN");
    expect(await find({ parent: null, project: "Quotes redesign" }, [p])).toBe(p);
  });

  it("AC9: a Shortcut parent story sc-<id> and an epic sc-epic-<id> find their plan records", async () => {
    const story = planRecord("sc-55");
    const epic = planRecord("sc-epic-7");
    expect(await find({ parent: "sc-55" }, [story])).toBe(story);
    expect(await find({ epic: "sc-epic-7" }, [epic])).toBe(epic);
  });

  it("no parent, project or epic, or no record for them: null", async () => {
    const states = [planRecord("ACM-9800"), planRecord("P-QUOTES-REDESIGN")];
    expect(await find({}, states)).toBeNull();
    expect(await find({ parent: "", project: "", epic: "" }, states)).toBeNull();
    expect(await find({ parent: "ACM-9801", project: "Other" }, states)).toBeNull();
  });
});

describe("findPlan: which states are plans", () => {
  it("D3: a closed plan record does not match", async () => {
    expect(await find({ parent: "ACM-9800" }, [planRecord("ACM-9800", { closed: CLOSED })])).toBeNull();
  });

  it("a work order of that ticket is never a plan, whatever its status (no parent work orders any more)", async () => {
    for (const status of ["planning", "waiting_approval", "ready", "running", "on_hold"])
      expect(await find({ parent: "ACM-9800" }, [ticketWo("ACM-9800", { status, shape: "parent" })]), status).toBeNull();
  });

  it("a v1 state file of that ticket is not a plan", async () => {
    expect(await find({ parent: "ACM-9800" }, [ticketWo("ACM-9800", { kind: null })])).toBeNull();
  });
});

describe("findPlan: two candidates", () => {
  it("the parent ticket wins over the project, the parent story over the epic", async () => {
    const byTicket = planRecord("ACM-9800");
    const byProject = planRecord("P-QUOTES-REDESIGN");
    expect(await find({ parent: "ACM-9800", project: "Quotes redesign" }, [byProject, byTicket])).toBe(byTicket);
    const story = planRecord("sc-55");
    expect(await find({ parent: "sc-55", epic: "sc-epic-7" }, [planRecord("sc-epic-7"), story])).toBe(story);
  });

  it("D3: a closed parent plan falls back to the open project plan", async () => {
    const byProject = planRecord("P-QUOTES-REDESIGN");
    expect(await find({ parent: "ACM-9800", project: "Quotes redesign" }, [planRecord("ACM-9800", { closed: CLOSED }), byProject])).toBe(byProject);
  });

  it("answer 3: a parent issue with no record falls back to the project's open record", async () => {
    const byProject = planRecord("P-QUOTES-REDESIGN");
    expect(await find({ parent: "ACM-9800", project: "Quotes redesign" }, [byProject])).toBe(byProject);
  });

  it("two folders with one ticket: the folder named like the ticket decides (stateByTicket)", async () => {
    const v2 = planRecord("P-QUOTES-REDESIGN", { folder: "P-QUOTES-REDESIGN" });
    const v1 = planRecord("P-QUOTES-REDESIGN", { folder: "P-QUOTES-REDESIGN-v1", closed: CLOSED });
    expect(await find({ project: "Quotes redesign" }, [v1, v2])).toBe(v2);
  });

  it("pure: the states are not changed", async () => {
    const states = Object.freeze([Object.freeze(planRecord("ACM-9800"))]) as unknown as State[];
    expect(await find({ parent: "ACM-9800" }, states)).toBe(states[0]);
  });
});

describe("planIdOf: the plan id a ticket would have (AC5)", () => {
  it("AC5: the parent issue, else P-<PROJECT>, else the epic; null when none", async () => {
    const { planIdOf } = await mod();
    expect(planIdOf({ parent: "ACM-9800", project: "Quotes redesign" })).toBe("ACM-9800");
    expect(planIdOf({ parent: null, project: "Quotes redesign" })).toBe("P-QUOTES-REDESIGN");
    expect(planIdOf({ epic: "sc-epic-7" })).toBe("sc-epic-7");
    expect(planIdOf({})).toBeNull();
    expect(planIdOf({ parent: "", project: "", epic: "" })).toBeNull();
  });
});

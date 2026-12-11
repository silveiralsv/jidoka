// JIDOKA-FLUXO F2 · lib/parent-match.ts `findParent(ticket, states)`, pure: the work order a new ticket joins instead of
// getting a plan of its own (RF3, AC1). `ticket`: `{ parent?, project?, epic? }` as the trackers give them (Linear: the
// parent issue's identifier and the project NAME; Shortcut: `sc-<parent_story_id>` and `sc-epic-<epic_id>`).
// A parent is a state with `kind: work_order`, `shape: parent`, status not done or cancelled, whose ticket is the
// parent identifier, `P-<PROJECT>` (lib/plan-link.ts `projectTicket`, now exported), `sc-<id>` or `sc-epic-<id>`.
// The parent ticket wins over the project or epic. Two folders with one ticket: the stateByTicket rule.
// The module is loaded per test, so each test fails on its own until it exists.
import { describe, expect, it } from "vitest";
import type { State } from "../lib/sources/states";
import { wo } from "./runner-fixtures";

const find = async (t: { parent?: string | null; project?: string | null; epic?: string | null }, states: State[]) =>
  (await import("../lib/parent-match")).findParent(t, states);
const projectTicket = async (name: string) => ((await import("../lib/plan-link")) as unknown as { projectTicket: (n: string) => string }).projectTicket(name);

const parent = (ticket: string, o: Partial<State> = {}) => wo(ticket, { shape: "parent", status: "running", ...o });

describe("projectTicket (lib/plan-link.ts), exported for the parent match", () => {
  it("F2: P-<NAME>, uppercase, accents dropped, one dash per run of other characters", async () => {
    expect(await projectTicket("Quotes redesign")).toBe("P-QUOTES-REDESIGN");
    expect(await projectTicket("Onboarding: étape 2!")).toBe("P-ONBOARDING-ETAPE-2");
  });
});

describe("findParent: what names a parent", () => {
  it("AC1: a Linear parent identifier finds the parent work order of that ticket", async () => {
    const p = parent("ACM-9800");
    expect(await find({ parent: "ACM-9800", project: null }, [wo("ACM-9700"), p])).toBe(p);
  });

  it("AC1: a Linear project name finds the work order P-<PROJECT>, by the projectTicket rule", async () => {
    const p = parent("P-QUOTES-REDESIGN");
    expect(await find({ parent: null, project: "Quotes redesign" }, [p])).toBe(p);

    const accents = parent(await projectTicket("Onboarding: étape 2!"));
    expect(await find({ project: "Onboarding: étape 2!" }, [accents])).toBe(accents);
  });

  it("AC1: a Shortcut parent story sc-<id> finds that work order", async () => {
    const p = parent("sc-55");
    expect(await find({ parent: "sc-55", epic: null }, [wo("sc-56"), p])).toBe(p);
  });

  it("AC1: a Shortcut epic sc-epic-<id> finds that work order", async () => {
    const p = parent("sc-epic-7");
    expect(await find({ parent: null, epic: "sc-epic-7" }, [p])).toBe(p);
  });

  it("no parent, project or epic (missing, null or empty): null", async () => {
    const states = [parent("ACM-9800"), parent("P-QUOTES-REDESIGN"), parent("sc-epic-7")];
    expect(await find({}, states)).toBeNull();
    expect(await find({ parent: null, project: null, epic: null }, states)).toBeNull();
    expect(await find({ parent: "", project: "", epic: "" }, states)).toBeNull();
  });

  it("a ticket whose parent has no state at all: null", async () => {
    expect(await find({ parent: "ACM-9800", project: "Quotes redesign", epic: "sc-epic-7" }, [])).toBeNull();
    expect(await find({ parent: "ACM-9800" }, [parent("ACM-9801")])).toBeNull();
  });
});

describe("findParent: which states are parents", () => {
  it("AC1: a parent in planning, designing, waiting_approval, approved, ready, running or on_hold is a parent", async () => {
    for (const status of ["planning", "designing", "waiting_approval", "approved", "ready", "running", "on_hold"]) {
      const p = parent("ACM-9800", { status });
      expect(await find({ parent: "ACM-9800" }, [p]), status).toBe(p);
    }
  });

  it("a parent that is done or cancelled is not: null (the ticket gets a plan of its own)", async () => {
    for (const status of ["done", "cancelled"]) expect(await find({ parent: "ACM-9800" }, [parent("ACM-9800", { status })]), status).toBeNull();
  });

  it("a state of that ticket that is not shape parent (a single or a child) is not a parent", async () => {
    for (const shape of ["single", "child"]) expect(await find({ parent: "ACM-9800" }, [parent("ACM-9800", { shape })]), shape).toBeNull();
  });

  it("a state of that ticket that is not a work order (a v1 state file) is not a parent", async () => {
    expect(await find({ parent: "ACM-9800" }, [parent("ACM-9800", { kind: null })])).toBeNull();
  });
});

describe("findParent: two candidates", () => {
  it("AC1: the parent ticket wins when both the parent ticket and the project have a parent work order", async () => {
    const byTicket = parent("ACM-9800", { updatedAt: new Date("2026-12-02T10:00:00-03:00") });
    const byProject = parent("P-QUOTES-REDESIGN", { updatedAt: new Date("2026-11-20T10:00:00-03:00") });
    expect(await find({ parent: "ACM-9800", project: "Quotes redesign" }, [byProject, byTicket])).toBe(byTicket);
  });

  it("AC1: the parent story wins over the epic on Shortcut", async () => {
    const story = parent("sc-55");
    const epic = parent("sc-epic-7");
    expect(await find({ parent: "sc-55", epic: "sc-epic-7" }, [epic, story])).toBe(story);
  });

  it("a parent ticket that is not a valid parent (done, or a single) falls back to the project", async () => {
    const byProject = parent("P-QUOTES-REDESIGN");
    expect(await find({ parent: "ACM-9800", project: "Quotes redesign" }, [parent("ACM-9800", { status: "done" }), byProject])).toBe(byProject);
    expect(await find({ parent: "ACM-9800", project: "Quotes redesign" }, [wo("ACM-9800"), byProject])).toBe(byProject);
  });

  it("two folders with one ticket: the folder named like the ticket wins (stateByTicket), so its status decides", async () => {
    const v2 = parent("P-QUOTES-REDESIGN", { folder: "P-QUOTES-REDESIGN" });
    const v1 = parent("P-QUOTES-REDESIGN", { folder: "P-QUOTES-REDESIGN-v1", status: "done" });
    expect(await find({ project: "Quotes redesign" }, [v1, v2])).toBe(v2);

    const v2done = parent("P-QUOTES-REDESIGN", { folder: "P-QUOTES-REDESIGN", status: "done" });
    const v1live = parent("P-QUOTES-REDESIGN", { folder: "P-QUOTES-REDESIGN-v1", status: "running" });
    expect(await find({ project: "Quotes redesign" }, [v1live, v2done])).toBeNull();
  });

  it("two folders with one ticket, neither named like it: the first folder by name", async () => {
    const a = parent("ACM-9800", { folder: "acm-9800-a" });
    const b = parent("ACM-9800", { folder: "acm-9800-b" });
    expect(await find({ parent: "ACM-9800" }, [b, a])).toBe(a);
  });

  it("pure: the states are not changed", async () => {
    const states = Object.freeze([Object.freeze(parent("ACM-9800")), Object.freeze(parent("P-QUOTES-REDESIGN"))]) as unknown as State[];
    expect(await find({ parent: "ACM-9800", project: "Quotes redesign" }, states)).toBe(states[0]);
  });
});

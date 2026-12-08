// JIDOKA-FLUXO F2 / F4 · runner/decide.ts: a ready child follows its parent (RF4, AC2), and the rules F4 pins (RF6,
// RF7, AC4).
// - New: a `ready` child whose parent is `planning`, `designing` or `waiting_approval` waits with the new reason
//   `parent_not_approved` (a child joined after the plan is written `ready` at once; the scheduler holds it).
// - Kept: parent `on_hold` -> `parent_on_hold`; parent `ready` -> start_lead + the parent set running once; parent
//   `running` -> start_lead; parent `done`/`cancelled` -> never starts and is not listed as waiting.
// - RF6: a ready single or child moves only through start_lead: decide never writes their status.
// - RF7 / AC4: the Lead stays open while the work order is pr_open, or done with a PR not merged; MERGED closes it.
import { describe, expect, it } from "vitest";
import type { State } from "../lib/sources/states";
import { decide } from "../runner/decide";
import { wo } from "./runner-fixtures";

type Input = Parameters<typeof decide>[0];

const ALFA = "/Users/dev/www/app-alfa";
const input = (states: State[], o: Partial<Input> = {}): Input => ({
  states,
  sessions: [],
  prs: {},
  clientOf: (repo) => (repo === ALFA ? "claude-acme" : null),
  maxParallel: () => 2,
  weekUsed: () => 10,
  ...o,
});
const lead = (ticket: string, address = `t-${ticket}`) => ({ address, role: "lead" as const, ticket });
const planner = (ticket: string, address = `p-${ticket}`) => ({ address, role: "planner" as const, ticket });
const starts = (out: ReturnType<typeof decide>) => out.actions.flatMap((a) => (a.type === "start_lead" ? [a.ticket] : [])).sort();

const P = "ACM-9800";
const KID = "ACM-9801";
const family = (parentStatus: string, kid: Partial<State> = {}) => [
  wo(P, { shape: "parent", status: parentStatus }),
  wo(KID, { shape: "child", parent: P, status: "ready", ...kid }),
];

describe("AC2: a ready child follows its parent's status", () => {
  for (const status of ["planning", "designing", "waiting_approval"])
    it(`AC2: parent ${status}: the child does not start and waits with parent_not_approved`, () => {
      const out = decide(input(family(status), { sessions: [planner(P)] }));

      expect(starts(out)).toEqual([]);
      expect(out.waiting).toEqual([{ ticket: KID, reason: "parent_not_approved" }]);
      expect(out.actions.filter((a) => a.type === "set_status")).toEqual([]);
    });

  it("AC2: parent waiting_approval with two ready children: both wait, the Planner stays open", () => {
    const states = [...family("waiting_approval"), wo("ACM-9802", { shape: "child", parent: P, status: "ready" })];
    const out = decide(input(states, { sessions: [planner(P)] }));

    expect(out.actions).toEqual([]);
    expect(out.waiting.map((w) => [w.ticket, w.reason]).sort()).toEqual([
      ["ACM-9801", "parent_not_approved"],
      ["ACM-9802", "parent_not_approved"],
    ]);
  });

  it("AC2: once the parent is approved (ready), the waiting child starts and the parent is set running", () => {
    const held = decide(input(family("waiting_approval")));
    expect(starts(held)).toEqual([]);

    const out = decide(input(family("ready")));
    expect(out.actions).toEqual([
      { type: "start_lead", ticket: KID },
      { type: "set_status", ticket: P, status: "running", log: "running: first child started" },
    ]);
    expect(out.waiting).toEqual([]);
  });

  it("AC2: parent running: the child starts, with no status write for the parent", () => {
    const out = decide(input(family("running")));
    expect(out.actions).toEqual([{ type: "start_lead", ticket: KID }]);
    expect(out.waiting).toEqual([]);
  });

  it("AC2 (kept): parent on_hold: the child waits with parent_on_hold, not parent_not_approved", () => {
    const out = decide(input(family("on_hold")));
    expect(starts(out)).toEqual([]);
    expect(out.waiting).toEqual([{ ticket: KID, reason: "parent_on_hold" }]);
  });

  it("AC2 (kept): parent done or cancelled: the child never starts and is not listed as waiting", () => {
    for (const status of ["done", "cancelled"]) {
      const out = decide(input(family(status)));
      expect(starts(out), status).toEqual([]);
      expect(out.waiting, status).toEqual([]);
    }
  });

  it("kept: a child whose parent has no state file starts like a single", () => {
    const out = decide(input([wo(KID, { shape: "child", parent: "ACM-9999" })]));
    expect(out.actions).toEqual([{ type: "start_lead", ticket: KID }]);
  });

  it("kept: a single never waits on a parent, whatever another work order's status", () => {
    const out = decide(input([wo(P, { shape: "parent", status: "waiting_approval" }), wo("ACM-9810")]));
    expect(starts(out)).toEqual(["ACM-9810"]);
    expect(out.waiting).toEqual([]);
  });

  it("parent_not_approved takes no place of the client's limit: a single behind it still starts", () => {
    const states = [...family("planning", { updatedAt: new Date("2026-11-30T10:00:00-03:00") }), wo("ACM-9810")];
    const out = decide(input(states, { maxParallel: () => 1 }));
    expect(starts(out)).toEqual(["ACM-9810"]);
    expect(out.waiting).toEqual([{ ticket: KID, reason: "parent_not_approved" }]);
  });
});

describe("RF6: a ready single or child runs only through a Lead", () => {
  it("RF6: decide never writes the status of a single or a child; each ready one gets start_lead or a waiting reason", () => {
    const states = [
      wo(P, { shape: "parent", status: "ready" }),
      wo("ACM-9801", { shape: "child", parent: P }),
      wo("ACM-9802", { shape: "child", parent: P, dependsOn: ["ACM-9801"] }),
      wo("ACM-9810"),
      wo("ACM-9811"),
      wo("ACM-9812", { repo: null }),
    ];
    const out = decide(input(states));
    const shapes = new Map(states.map((s) => [s.ticket, s.shape]));

    for (const a of out.actions) if (a.type === "set_status") expect(shapes.get(a.ticket), a.ticket).toBe("parent");
    const handled = [...starts(out), ...out.waiting.map((w) => w.ticket)].sort();
    expect(handled).toEqual(["ACM-9801", "ACM-9802", "ACM-9810", "ACM-9811", "ACM-9812"]);
  });
});

describe("RF7 / AC4: the Lead stays open until the pull request is merged", () => {
  const PR = "https://github.com/example-org/app-alfa/pull/9901";

  it("AC4: work order pr_open with its PR OPEN: the Lead is not closed", () => {
    const out = decide(input([wo("ACM-9901", { status: "pr_open", pr: PR })], { sessions: [lead("ACM-9901", "t7")], prs: { "ACM-9901": "OPEN" } }));
    expect(out.actions).toEqual([]);
  });

  it("AC4: work order done with its PR OPEN or not known: the Lead is not closed", () => {
    for (const prs of [{ "ACM-9901": "OPEN" }, {}] as Record<string, string>[]) {
      const out = decide(input([wo("ACM-9901", { status: "done", pr: PR })], { sessions: [lead("ACM-9901", "t7")], prs }));
      expect(out.actions.filter((a) => a.type === "close_session")).toEqual([]);
    }
  });

  it("AC4: work order done with its PR MERGED: the Lead is closed", () => {
    const out = decide(input([wo("ACM-9901", { status: "done", pr: PR })], { sessions: [lead("ACM-9901", "t7")], prs: { "ACM-9901": "MERGED" } }));
    expect(out.actions).toContainEqual({ type: "close_session", ticket: "ACM-9901", role: "lead", address: "t7", reason: "done" });
  });
});

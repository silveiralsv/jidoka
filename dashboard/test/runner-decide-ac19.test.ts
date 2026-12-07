// JIDOKA-ENXUTO P7 · AC19 on the scheduler's side: a parent's approval covers its children. The Planner writes the
// children as `ready` after the approval, and decide() needs nothing else of them: no per-child approval, no other
// status. A child still in `waiting_approval` is not ready: it never starts and is not listed as waiting either.
// (That the Planner asks no per-child approval is a rule of its text, which a reviewer checks.)
// These pass on P6's decide(): P7 changes the Planner, not the scheduler. They pin what the Planner relies on.
import { describe, expect, it } from "vitest";
import { decide } from "../runner/decide";
import { wo } from "./runner-fixtures";

type Input = Parameters<typeof decide>[0];

const ALFA = "/Users/dev/www/app-alfa";
const input = (states: Input["states"], o: Partial<Input> = {}): Input => ({
  states,
  sessions: [],
  prs: {},
  clientOf: (repo) => (repo === ALFA ? "claude-acme" : null),
  maxParallel: () => 2,
  weekUsed: () => 10,
  ...o,
});
const starts = (out: ReturnType<typeof decide>) => out.actions.flatMap((a) => (a.type === "start_lead" ? [a.ticket] : [])).sort();

const P = "ACM-9800";
const child = (ticket: string, o: Parameters<typeof wo>[1] = {}) => wo(ticket, { shape: "child", parent: P, ...o });

describe("AC19: an approved parent's children run without an approval of their own", () => {
  it("AC19: parent running, three children created ready, limit 2: starts two, holds one on the limit, asks nothing", () => {
    const out = decide(input([wo(P, { shape: "parent", status: "running" }), child("ACM-9801"), child("ACM-9802"), child("ACM-9803")]));

    expect(starts(out)).toEqual(["ACM-9801", "ACM-9802"]);
    expect(out.waiting).toEqual([{ ticket: "ACM-9803", reason: "limit" }]);
    // The parent is already running: no status write for it, and no write that sends a child back to approval.
    expect(out.actions.filter((a) => a.type === "set_status")).toEqual([]);
  });

  it("AC19: a ready child starts with nothing but `ready`: no score, no planner, no auto flag, no gate", () => {
    const bare = child("ACM-9804", { score: null, scoreLines: [], planner: null, auto: false, gates: [], asks: [] });
    const out = decide(input([wo(P, { shape: "parent", status: "running" }), bare]));

    expect(starts(out)).toEqual(["ACM-9804"]);
    expect(out.waiting).toEqual([]);
  });

  it("AC19: a child in waiting_approval never starts and is not in waiting (it is not ready)", () => {
    const out = decide(
      input([wo(P, { shape: "parent", status: "running" }), child("ACM-9805", { status: "waiting_approval" }), child("ACM-9806")], { maxParallel: () => 5 }),
    );

    expect(starts(out)).toEqual(["ACM-9806"]);
    expect(out.waiting.map((w) => w.ticket)).not.toContain("ACM-9805");
    expect(out.actions.some((a) => "ticket" in a && a.ticket === "ACM-9805")).toBe(false);
  });

  it("AC19: a child in waiting_approval takes no place of the limit", () => {
    const out = decide(
      input([wo(P, { shape: "parent", status: "running" }), child("ACM-9807", { status: "waiting_approval" }), child("ACM-9808"), child("ACM-9809")], {
        maxParallel: () => 2,
      }),
    );

    expect(starts(out)).toEqual(["ACM-9808", "ACM-9809"]);
    expect(out.waiting).toEqual([]);
  });
});

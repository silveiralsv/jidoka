// JIDOKA-ENXUTO P8b · lib/work-orders.ts: what the work order page needs to approve, answer and resume.
// - WorkOrder gains `asks: number` (open asks of its own state; 0 for a v1 file and a synthesized parent) and
//   `waitsApproval: boolean` (raw status `waiting_approval`).
// - WorkOrderDetail (getWorkOrder) gains `asks` (the open asks, in file order: id, text, kind, why, recommendation,
//   after, at; `kind` is the type word of `<word> · <rest>`, and `text` is then the rest), `score: { value, lines } |
//   null`, `rawStatus`, and (PLANO-SEM-PAI P2) `paused` (the ticket's `paused:` is set: Retomar) and `pausable`
//   (canPause: Pausar or Parar).
// - needsYou(list): the work orders, top level and children, that have an open ask, wait for approval or are blocked,
//   each counted once.
// State files are built in a temp folder; lib/work-orders.ts exists, so each test fails on its assertion.
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Status } from "../lib/status";
import { snapshot } from "./helpers";
import { planFile, stateFile, write } from "./work-order-actions-fixtures";

type Ask = { id: string; text: string; kind: string | null; why: string | null; recommendation: string | null; after: string | null; at: Date | null };
type WO = {
  id: string;
  status: Status;
  rawStatus: string;
  asks: number;
  waitsApproval: boolean;
  children?: WO[];
};
type Detail = {
  workOrder: WO;
  asks: Ask[];
  score: { value: number; lines: string[] } | null;
  rawStatus: string;
  paused: boolean;
  pausable: boolean;
};
type Mod = {
  listWorkOrders(): Promise<WO[]>;
  getWorkOrder(id: string): Promise<Detail | null>;
  needsYou(list: WO[]): number;
};
const mod = async () => (await import("../lib/work-orders")) as unknown as Mod;

const SCORE = [
  "clear-goal 2: the export and its columns are named",
  "finish-line 1: the CSV is checked by a test, the email by hand",
  "bounded-impact 1: two files in billing-service",
  "blast-radius 1: yellow · the export runs for every account",
  "no-product-decision 1: one open decision on the XLSX export",
];

const tmp = mkdtempSync(join(tmpdir(), "enxuto-wo-asks-"));
afterAll(() => rmSync(tmp, { recursive: true, force: true }));
let n = 0;
let WF = "";

beforeEach(() => {
  const R = join(tmp, `t-${++n}`);
  WF = join(R, "claude-workflows");
  // A single that waits, with three open asks (one without a type, one with a link) and one answered.
  stateFile(WF, "ACM-9810", {
    status: "waiting_approval",
    score: "6",
    scoreLines: SCORE,
    asks: [
      "- 2026-12-01T16:30:00-0300 · a1 · decision · keep the old XLSX export next to the CSV, or drop it?",
      "  - Why: the finance team still opens the XLSX every month",
      "  - Recommendation: keep it for one more release",
      "  - After your answer: the Planner writes the choice into plan.md",
      "- 2026-12-01T16:40:00-0300 · a3 · deviation · the invoice route also needs the reply-to header · https://github.com/example-org/app-alfa/pull/9810",
      "- 2026-12-01T16:50:00-0300 · a4 · should the CSV use a semicolon · or a comma?",
    ],
    answered: ["- 2026-12-01T16:00:00-0300 · a2 · access · read access to the SendHub sandbox", "  - Answer: 2026-12-01T16:10:00-0300 · granted"],
  });
  // A plan record with three tickets: one blocked, one with an ask, one running and paused.
  planFile(WF, "ACM-9900");
  stateFile(WF, "ACM-9901", { plan: "ACM-9900", status: "blocked" });
  stateFile(WF, "ACM-9902", { plan: "ACM-9900", status: "implementing", score: "9", asks: ["- 2026-12-01T17:00:00-0300 · a1 · ci · the e2e job fails on main too"] });
  stateFile(WF, "ACM-9903", { plan: "ACM-9900", status: "implementing", paused: "2026-12-01T17:10:00-0300" });
  // A ready ticket that is paused, a v1 file, and a ticket whose plan has no record (P-ACM-9890).
  stateFile(WF, "ACM-9940", { status: "ready", paused: "2026-12-01T17:00:00-0300" });
  stateFile(WF, "ACM-9860", { kind: null, status: "waiting_approval", score: "7" });
  stateFile(WF, "ACM-9891", { plan: "P-ACM-9890", status: "failed" });
  write(join(WF, "CTO-app-alfa", "state.md"), "---\ntype: cto\nticket: CTO-app-alfa\n---\n\n## Needs you\n\n- 2026-12-01T16:00:00-0300 · a1 · deploy · approve\n");
  vi.stubEnv("HOME", "/Users/dev");
  vi.stubEnv("JIDOKA_WORKFLOWS", WF);
  vi.stubEnv("JIDOKA_VAULT", join(R, "vault"));
  vi.stubEnv("JIDOKA_CLAUDE_HOMES", join(R, "Users/dev/.claude"));
});
afterEach(() => vi.unstubAllEnvs());

const all = (l: WO[]): WO[] => l.flatMap((w) => [w, ...all(w.children ?? [])]);
const byId = async () => Object.fromEntries(all(await (await mod()).listWorkOrders()).map((w) => [w.id, w]));
const detail = async (id: string) => {
  const d = await (await mod()).getWorkOrder(id);
  expect(d, id).not.toBeNull();
  return d!;
};

describe("WorkOrder: asks and waitsApproval", () => {
  it("RF11: asks counts the open asks of the work order's own state; waitsApproval is the raw waiting_approval", async () => {
    const w = await byId();
    expect([w["ACM-9810"].asks, w["ACM-9810"].waitsApproval]).toEqual([3, true]);
    expect(w["ACM-9900"]).toBeUndefined(); // a plan record is not a work order
    expect([w["ACM-9902"].asks, w["ACM-9902"].waitsApproval]).toEqual([1, false]);
    expect([w["ACM-9901"].asks, w["ACM-9903"].asks, w["ACM-9940"].asks]).toEqual([0, 0, 0]);
  });

  it("RF11: a v1 file has 0 asks and still waits for approval by its raw status; no parent is synthesized", async () => {
    const w = await byId();
    expect([w["ACM-9860"].asks, w["ACM-9860"].waitsApproval]).toEqual([0, true]);
    expect(w["P-ACM-9890"]).toBeUndefined();
  });
});

describe("WorkOrderDetail: asks, score, rawStatus, paused", () => {
  it("RF11: the open asks in file order, with kind split from text; the answered one is left out", async () => {
    expect((await detail("ACM-9810")).asks).toEqual([
      {
        id: "a1",
        kind: "decision",
        text: "keep the old XLSX export next to the CSV, or drop it?",
        why: "the finance team still opens the XLSX every month",
        recommendation: "keep it for one more release",
        after: "the Planner writes the choice into plan.md",
        at: new Date("2026-12-01T16:30:00-03:00"),
      },
      {
        id: "a3",
        kind: "deviation",
        text: "the invoice route also needs the reply-to header · https://github.com/example-org/app-alfa/pull/9810",
        why: null,
        recommendation: null,
        after: null,
        at: new Date("2026-12-01T16:40:00-03:00"),
      },
      {
        // Not `<word> · `: no kind, the whole item is the text.
        id: "a4",
        kind: null,
        text: "should the CSV use a semicolon · or a comma?",
        why: null,
        recommendation: null,
        after: null,
        at: new Date("2026-12-01T16:50:00-03:00"),
      },
    ]);
  });

  it("RF11: score is the value and the five lines of ## Score; null when the state has none", async () => {
    expect((await detail("ACM-9810")).score).toEqual({ value: 6, lines: SCORE });
    expect((await detail("ACM-9902")).score).toEqual({ value: 9, lines: [] });
    expect((await detail("ACM-9903")).score).toBeNull(); // score: none
  });

  it("RF11: rawStatus is the state's first status word", async () => {
    expect((await detail("ACM-9810")).rawStatus).toBe("waiting_approval");
    expect((await detail("ACM-9902")).rawStatus).toBe("implementing");
  });

  it("AC10: paused is true for a ticket whose `paused:` is set, whatever its status; a plan record has no detail", async () => {
    expect((await detail("ACM-9940")).paused).toBe(true); // ready, paused
    expect((await detail("ACM-9903")).paused).toBe(true); // implementing, paused (stopped)
    expect((await detail("ACM-9902")).paused).toBe(false);
    expect((await detail("ACM-9810")).paused).toBe(false);
    expect(await (await mod()).getWorkOrder("ACM-9900")).toBeNull();
  });

  it("AC10 / AC12: pausable for an unpaused ticket that is queued or has live work; never while planning, done, paused or v1", async () => {
    expect((await detail("ACM-9902")).pausable).toBe(true); // implementing: Parar
    expect((await detail("ACM-9901")).pausable).toBe(true); // blocked: Parar
    expect((await detail("ACM-9940")).pausable).toBe(false); // already paused
    expect((await detail("ACM-9903")).pausable).toBe(false); // already paused
    expect((await detail("ACM-9810")).pausable).toBe(false); // waiting_approval
    expect((await detail("ACM-9860")).pausable).toBe(false); // v1
  });

  it("RF11: a ticket of a plan and a v1 file: asks only of their own state, [] when they have none", async () => {
    expect((await detail("ACM-9902")).asks.map((a) => [a.id, a.kind, a.text])).toEqual([["a1", "ci", "the e2e job fails on main too"]]);
    expect((await detail("ACM-9901")).asks).toEqual([]);
    expect((await detail("ACM-9860")).asks).toEqual([]);
  });

  it("AC31: reading the new fields writes nothing", async () => {
    const before = snapshot(WF);
    await byId();
    for (const id of ["ACM-9810", "ACM-9903", "ACM-9940"]) await detail(id);
    expect(snapshot(WF)).toEqual(before);
  });
});

// needsYou is pure: the work orders are built here.
const wo = (id: string, o: Partial<WO> = {}): WO => ({ id, status: "running", rawStatus: "implementing", asks: 0, waitsApproval: false, ...o });

describe("needsYou: the summary line's count", () => {
  it("RF11: an open ask, a wait for approval and blocked each count; a work order with all three counts once", async () => {
    const { needsYou } = await mod();
    expect(needsYou([])).toBe(0);
    expect(needsYou([wo("ACM-9810", { asks: 2 })])).toBe(1);
    expect(needsYou([wo("ACM-9811", { status: "planned", rawStatus: "waiting_approval", waitsApproval: true })])).toBe(1);
    expect(needsYou([wo("ACM-9812", { status: "blocked", rawStatus: "failed" })])).toBe(1);
    expect(needsYou([wo("ACM-9813", { status: "blocked", rawStatus: "blocked", asks: 1, waitsApproval: true })])).toBe(1);
    expect(needsYou([wo("ACM-9814"), wo("ACM-9815", { status: "done", rawStatus: "done" }), wo("ACM-9816", { status: "planned", rawStatus: "ready" })])).toBe(0);
  });

  // PLANO-SEM-PAI P3: the list is flat (no children, no synthesized parent): each row counts once for its own need.
  it("P3: a flat list: each row with a need counts once; rows without one do not", async () => {
    const { needsYou } = await mod();
    const rows = [
      wo("ACM-9901", { status: "blocked", rawStatus: "blocked" }),
      wo("ACM-9902", { asks: 1 }),
      wo("ACM-9903"),
      wo("ACM-9904", { status: "blocked", rawStatus: "blocked", asks: 3 }),
    ];
    expect(needsYou(rows)).toBe(3);
    expect(needsYou([...rows, wo("ACM-9810", { asks: 1 })])).toBe(4);
  });

  it("RF11: the count of the real flat list: ACM-9810 (asks, approval), ACM-9901 (blocked), ACM-9902 (ask), ACM-9860 (approval), ACM-9891 (failed)", async () => {
    const { listWorkOrders, needsYou } = await mod();
    expect(needsYou(await listWorkOrders())).toBe(5);
  });
});

// JIDOKA-ENXUTO P8b · lib/work-orders.ts: what the work order page needs to approve, answer and resume.
// - WorkOrder gains `asks: number` (open asks of its own state; 0 for a v1 file and a synthesized parent) and
//   `waitsApproval: boolean` (raw status `waiting_approval`).
// - WorkOrderDetail (getWorkOrder) gains `asks` (the open asks, in file order: id, text, kind, why, recommendation,
//   after, at; `kind` is the type word of `<word> · <rest>`, and `text` is then the rest), `score: { value, lines } |
//   null`, `rawStatus` and `paused` (a parent whose raw status is `on_hold`).
// - needsYou(list): the work orders, top level and children, that have an open ask, wait for approval or are blocked,
//   each counted once.
// State files are built in a temp folder; lib/work-orders.ts exists, so each test fails on its assertion.
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Status } from "../lib/status";
import { snapshot } from "./helpers";
import { stateFile, write } from "./work-order-actions-fixtures";

type Ask = { id: string; text: string; kind: string | null; why: string | null; recommendation: string | null; after: string | null; at: Date | null };
type WO = {
  id: string;
  status: Status;
  rawStatus: string;
  asks: number;
  waitsApproval: boolean;
  children: WO[];
};
type Detail = {
  workOrder: WO;
  asks: Ask[];
  score: { value: number; lines: string[] } | null;
  rawStatus: string;
  paused: boolean;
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
  // A parent on hold with three children: one blocked, one with an ask, one running.
  stateFile(WF, "ACM-9900", { type: "project", shape: "parent", status: "on_hold", score: "9" });
  stateFile(WF, "ACM-9901", { shape: "child", parent: "ACM-9900", status: "blocked" });
  stateFile(WF, "ACM-9902", { shape: "child", parent: "ACM-9900", status: "implementing", asks: ["- 2026-12-01T17:00:00-0300 · a1 · ci · the e2e job fails on main too"] });
  stateFile(WF, "ACM-9903", { shape: "child", parent: "ACM-9900", status: "implementing" });
  // A single on hold (not a parent), a v1 file, and a parent without a state file (P-ACM-9890).
  stateFile(WF, "ACM-9940", { status: "on_hold" });
  stateFile(WF, "ACM-9860", { kind: null, status: "waiting_approval", score: "7" });
  stateFile(WF, "ACM-9891", { shape: "child", parent: "P-ACM-9890", status: "failed" });
  write(join(WF, "CTO-app-alfa", "state.md"), "---\ntype: cto\nticket: CTO-app-alfa\n---\n\n## Needs you\n\n- 2026-12-01T16:00:00-0300 · a1 · deploy · approve\n");
  vi.stubEnv("HOME", "/Users/dev");
  vi.stubEnv("JIDOKA_WORKFLOWS", WF);
  vi.stubEnv("JIDOKA_VAULT", join(R, "vault"));
  vi.stubEnv("JIDOKA_CLAUDE_HOMES", join(R, "Users/dev/.claude"));
});
afterEach(() => vi.unstubAllEnvs());

const all = (l: WO[]): WO[] => l.flatMap((w) => [w, ...all(w.children)]);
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
    expect([w["ACM-9900"].asks, w["ACM-9900"].waitsApproval]).toEqual([0, false]); // a child's ask is the child's
    expect([w["ACM-9902"].asks, w["ACM-9902"].waitsApproval]).toEqual([1, false]);
    expect([w["ACM-9901"].asks, w["ACM-9903"].asks, w["ACM-9940"].asks]).toEqual([0, 0, 0]);
  });

  it("RF11: a v1 file has 0 asks and still waits for approval by its raw status; a synthesized parent has 0 and does not wait", async () => {
    const w = await byId();
    expect([w["ACM-9860"].asks, w["ACM-9860"].waitsApproval]).toEqual([0, true]);
    expect([w["P-ACM-9890"].asks, w["P-ACM-9890"].waitsApproval]).toEqual([0, false]);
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
    expect((await detail("ACM-9900")).score).toEqual({ value: 9, lines: [] });
    expect((await detail("ACM-9903")).score).toBeNull(); // score: none
    expect((await detail("P-ACM-9890")).score).toBeNull();
  });

  it("RF11: rawStatus is the state's first status word; a synthesized parent's is empty", async () => {
    expect((await detail("ACM-9810")).rawStatus).toBe("waiting_approval");
    expect((await detail("ACM-9902")).rawStatus).toBe("implementing");
    expect((await detail("P-ACM-9890")).rawStatus).toBe("");
  });

  it("RF10: paused is true only for a parent whose raw status is on_hold", async () => {
    expect((await detail("ACM-9900")).paused).toBe(true);
    expect((await detail("ACM-9940")).paused).toBe(false); // on_hold, but a single
    expect((await detail("ACM-9810")).paused).toBe(false);
    expect((await detail("P-ACM-9890")).paused).toBe(false);
  });

  it("RF11: a child, a v1 file and a synthesized parent: asks only of their own state, [] when they have none", async () => {
    expect((await detail("ACM-9902")).asks.map((a) => [a.id, a.kind, a.text])).toEqual([["a1", "ci", "the e2e job fails on main too"]]);
    expect((await detail("ACM-9900")).asks).toEqual([]);
    expect((await detail("ACM-9860")).asks).toEqual([]);
    expect((await detail("P-ACM-9890")).asks).toEqual([]);
  });

  it("AC31: reading the new fields writes nothing", async () => {
    const before = snapshot(WF);
    await byId();
    for (const id of ["ACM-9810", "ACM-9900", "P-ACM-9890"]) await detail(id);
    expect(snapshot(WF)).toEqual(before);
  });
});

// needsYou is pure: the work orders are built here.
const wo = (id: string, o: Partial<WO> = {}): WO => ({ id, status: "running", rawStatus: "implementing", asks: 0, waitsApproval: false, children: [], ...o });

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

  it("RF11: children count too, each once; a parent counts for its own ask or approval, not for its children's", async () => {
    const { needsYou } = await mod();
    const parent = wo("ACM-9900", {
      rawStatus: "running",
      children: [
        wo("ACM-9901", { status: "blocked", rawStatus: "blocked" }),
        wo("ACM-9902", { asks: 1 }),
        wo("ACM-9903"),
        wo("ACM-9904", { status: "blocked", rawStatus: "blocked", asks: 3 }),
      ],
    });
    expect(needsYou([parent])).toBe(3);
    expect(needsYou([{ ...parent, asks: 1 }, wo("ACM-9810", { asks: 1 })])).toBe(5);
  });

  it("RF11: a synthesized parent (rawStatus empty) blocked only by its child is not counted on top of that child", async () => {
    const { needsYou } = await mod();
    const synthesized = wo("P-ACM-9890", { status: "blocked", rawStatus: "", children: [wo("ACM-9891", { status: "blocked", rawStatus: "failed" }), wo("ACM-9892")] });
    expect(needsYou([synthesized])).toBe(1);
  });

  it("RF11: the count of the real list: ACM-9810 (asks, approval), ACM-9901 (blocked), ACM-9902 (ask), ACM-9860 (approval), ACM-9891 (failed)", async () => {
    const { listWorkOrders, needsYou } = await mod();
    expect(needsYou(await listWorkOrders())).toBe(5);
  });
});

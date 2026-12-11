// JIDOKA-FLUXO F1 · why a ready work order waits, on the list (plan T6: "filho espera com o motivo visível"; design second
// line "Plano aprovado · espera ACM-412 terminar").
// lib/work-orders.ts: WorkOrder gains
//   `waits: { reason: "dependency"; ids: string[] } | { reason: "parent_on_hold" } | { reason: "parent_not_approved" } | null`
// set by listWorkOrders from the state files only (no sessions, no limits, no accounts):
// - non-null only for a v2 row (`kind: work_order`) whose raw status is `ready` and shape `single` or `child`;
// - `dependency`, ids = its `depends_on` tickets, in file order, that are not finished (done, cancelled); a dependency
//   without a state file counts as not finished;
// - else `parent_on_hold` when its parent's raw status is `on_hold`;
// - else `parent_not_approved` when its parent is `planning`, `designing` or `waiting_approval`;
// - else null (also: parent ready, running, finished, or without a state file of its own).
// The same rule and precedence as runner/decide.ts: a test runs decide on the same state files and checks that its
// waiting reason for each ticket and waits agree for these three reasons, so the two never drift.
// A waiting row is not a "needs you" row: needOf stays null for it and needs_you leaves it out.
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { readStates } from "../lib/sources/states";
import type { WorkOrder } from "../lib/work-orders";
import { decide } from "../runner/decide";

type Waits = { reason: "dependency"; ids: string[] } | { reason: "parent_on_hold" } | { reason: "parent_not_approved" } | null;
type WO = WorkOrder & { waits: Waits };
type Mod = {
  listWorkOrders: () => Promise<WO[]>;
  needOf: (w: WO) => unknown;
  boardOf: (l: WO[], f?: { status?: string }) => { groups: { rows: WO[] }[] };
};
const mod = async () => (await import("../lib/work-orders")) as unknown as Mod;

const tmp = mkdtempSync(join(tmpdir(), "fluxo-waits-"));
afterAll(() => rmSync(tmp, { recursive: true, force: true }));
afterEach(() => vi.unstubAllEnvs());
let n = 0;
let W = "";

const ALFA = "/Users/dev/www/app-alfa";
// One state.md per call; folder = ticket. `kind: null` writes no kind (a v1 file).
function state(ticket: string, f: { status: string; shape?: string; parent?: string; depends_on?: string; kind?: string | null }) {
  mkdirSync(join(W, ticket), { recursive: true });
  const fm = [
    `ticket: ${ticket}`,
    ...(f.kind === null ? [] : [`kind: ${f.kind ?? "work_order"}`]),
    `shape: ${f.shape ?? "single"}`,
    `parent: ${f.parent ?? "none"}`,
    `depends_on: ${f.depends_on ?? "none"}`,
    `repo: ${ALFA}`,
    `status: ${f.status}`,
    "updated: 2026-12-08T10:00:00-0300",
  ];
  writeFileSync(join(W, ticket, "state.md"), `---\n${fm.join("\n")}\n---\n`);
}
const parent = (ticket: string, status: string) => state(ticket, { status, shape: "parent" });
const child = (ticket: string, of: string, o: { status?: string; depends_on?: string } = {}) => state(ticket, { status: "ready", shape: "child", parent: of, ...o });

beforeEach(() => {
  W = join(tmp, `r-${++n}`);
  mkdirSync(W, { recursive: true });
  vi.stubEnv("HOME", "/Users/dev");
  vi.stubEnv("JIDOKA_WORKFLOWS", W);
});

const flat = (l: WorkOrder[]): WO[] => l.flatMap((w) => [w as WO, ...flat(w.children)]);
const rows = async () => Object.fromEntries(flat(await (await mod()).listWorkOrders()).map((w) => [w.id, w]));
const waitsOf = async () => Object.fromEntries(Object.entries(await rows()).map(([id, w]) => [id, w.waits]));

// Every case of the rule in one workflows root.
function all() {
  // dependencies of a single: one running, one done, one without a state file, one cancelled
  state("ACM-9601", { status: "implementing" });
  state("ACM-9602", { status: "done" });
  state("ACM-9604", { status: "cancelled" });
  state("ACM-9610", { status: "ready", depends_on: "ACM-9601, ACM-9602, ACM-9603, ACM-9604" });
  state("ACM-9611", { status: "ready", depends_on: "ACM-9602, ACM-9604" }); // all finished
  state("ACM-9612", { status: "ready" }); // no dependency
  state("ACM-9613", { status: "waiting_approval", depends_on: "ACM-9601" }); // not ready
  state("ACM-9614", { status: "ready", depends_on: "ACM-9601", kind: null, shape: "none" }); // a v1 file
  // children of parents in every status
  parent("ACM-9700", "on_hold");
  child("ACM-9701", "ACM-9700");
  child("ACM-9702", "ACM-9700", { depends_on: "ACM-9601" }); // dependency wins over on_hold
  child("ACM-9703", "ACM-9700", { status: "implementing" }); // not ready
  parent("ACM-9710", "planning");
  child("ACM-9711", "ACM-9710");
  parent("ACM-9720", "designing");
  child("ACM-9721", "ACM-9720");
  parent("ACM-9730", "waiting_approval");
  child("ACM-9731", "ACM-9730");
  child("ACM-9732", "ACM-9730", { depends_on: "ACM-9603" }); // a dependency without a state file wins
  parent("ACM-9740", "ready");
  child("ACM-9741", "ACM-9740");
  parent("ACM-9750", "running");
  child("ACM-9751", "ACM-9750");
  parent("ACM-9760", "done");
  child("ACM-9761", "ACM-9760");
  parent("ACM-9770", "cancelled");
  child("ACM-9771", "ACM-9770");
  child("ACM-9781", "P-ACM-9780"); // a parent without a state file
  // a parent row that is ready with a dependency: a parent never waits on the list
  state("ACM-9790", { status: "ready", shape: "parent", depends_on: "ACM-9601" });
}

const EXPECTED: Record<string, Waits> = {
  "ACM-9610": { reason: "dependency", ids: ["ACM-9601", "ACM-9603"] },
  "ACM-9611": null,
  "ACM-9612": null,
  "ACM-9613": null,
  "ACM-9614": null,
  "ACM-9701": { reason: "parent_on_hold" },
  "ACM-9702": { reason: "dependency", ids: ["ACM-9601"] },
  "ACM-9703": null,
  "ACM-9711": { reason: "parent_not_approved" },
  "ACM-9721": { reason: "parent_not_approved" },
  "ACM-9731": { reason: "parent_not_approved" },
  "ACM-9732": { reason: "dependency", ids: ["ACM-9603"] },
  "ACM-9741": null,
  "ACM-9751": null,
  "ACM-9761": null,
  "ACM-9771": null,
  "ACM-9781": null,
  "ACM-9790": null,
  "ACM-9700": null,
  "P-ACM-9780": null,
};

describe("waits: why a ready row waits, from the state files", () => {
  it.each(Object.entries(EXPECTED))("%s waits %j", async (id, waits) => {
    all();
    const w = await waitsOf();
    expect(id in w, `${id} is a row`).toBe(true);
    expect(w[id]).toEqual(waits);
  });

  it("every row has the field: null unless it waits", async () => {
    all();
    for (const [id, w] of Object.entries(await rows())) expect(w, id).toHaveProperty("waits");
  });
});

describe("waits agrees with runner/decide.ts", () => {
  const THREE = new Set(["dependency", "parent_on_hold", "parent_not_approved"]);
  // decide with no sessions, a client for every repo and no limit: it only holds a row for one of the three reasons.
  const decided = async () =>
    decide({ states: await readStates(), sessions: [], prs: {}, clientOf: () => "claude-acme", maxParallel: () => 99, weekUsed: () => 0 })
      .waiting.filter((x) => THREE.has(x.reason))
      .map((x) => [x.ticket, x.reason === "dependency" ? { reason: x.reason, ids: x.ids } : { reason: x.reason }] as const);

  it("for the same state files, decide's waiting reasons (dependency, parent_on_hold, parent_not_approved) are exactly the rows with waits", async () => {
    all();
    const fromList = Object.entries(await waitsOf())
      .filter(([, w]) => w !== null)
      .sort(([a], [b]) => a.localeCompare(b));
    const fromDecide = (await decided()).toSorted(([a], [b]) => a.localeCompare(b));
    expect(fromList.length).toBeGreaterThan(0);
    expect(fromList).toEqual(fromDecide);
  });

  it.each([
    ["the parent is approved after the wait", "ready"],
    ["the parent is paused again", "on_hold"],
    ["the parent is back in planning", "planning"],
  ])("they still agree when %s (parent %s)", async (_, status) => {
    parent("ACM-9800", status);
    child("ACM-9801", "ACM-9800");
    child("ACM-9802", "ACM-9800", { depends_on: "ACM-9801" });
    const list = Object.entries(await waitsOf()).filter(([, w]) => w !== null);
    expect(list.toSorted(([a], [b]) => a.localeCompare(b))).toEqual((await decided()).toSorted(([a], [b]) => a.localeCompare(b)));
  });
});

describe("a waiting row does not need you", () => {
  it("needOf is null for every waiting row, and ?status=needs_you leaves out a waiting single", async () => {
    all();
    const { needOf, boardOf, listWorkOrders } = await mod();
    const list = await listWorkOrders();
    const waiting = flat(list).filter((w) => w.waits);
    expect(waiting.map((w) => w.id).sort()).toEqual(Object.keys(EXPECTED).filter((id) => EXPECTED[id]).sort());
    for (const w of waiting) expect(needOf(w), w.id).toBeNull();
    const needs = boardOf(list, { status: "needs_you" }).groups.flatMap((g) => g.rows.map((r) => r.id));
    // ACM-9613 waits for approval (it needs you); ACM-9730 too; ACM-9610 only waits for its dependencies
    expect(needs).toEqual(expect.arrayContaining(["ACM-9613", "ACM-9730"]));
    expect(needs).not.toContain("ACM-9610");
  });
});

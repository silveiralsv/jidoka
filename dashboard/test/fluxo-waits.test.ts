// JIDOKA-FLUXO F1, rewritten for PLANO-SEM-PAI P1 · why a ready work order waits, on the list.
// lib/work-orders.ts: WorkOrder has
//   `waits: { reason: "dependency"; ids: string[] } | { reason: "project_without_plan" } | null`
// set by listWorkOrders from the state files only (no sessions, no limits, no accounts):
// - non-null only for a v2 ticket row (`kind: work_order`, no `shape` test) whose raw status is `ready`;
// - `dependency`, ids = its `depends_on` tickets, in file order, that are not finished (done, cancelled); a dependency
//   without a state file counts as not finished;
// - else `project_without_plan` when it has `plan: X` and NO plan record (`kind: plan`) X exists; a closed record
//   still counts as existing (point 2 of the P1 answers);
// - else null. `parent_on_hold` and `parent_not_approved` are gone.
// The same rule and precedence as runner/decide.ts: a test runs decide on the same state files and checks that its
// waiting reasons and waits agree for these two reasons, so the two never drift.
// A waiting row is not a "needs you" row: needOf stays null for it and needs_you leaves it out.
// Whether a plan record is itself a row is P3 (flat list): these tests only look at ticket rows.
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { readStates } from "../lib/sources/states";
import type { WorkOrder } from "../lib/work-orders";
import { decide } from "../runner/decide";

type Waits = { reason: "dependency"; ids: string[] } | { reason: "project_without_plan" } | null;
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
function state(ticket: string, f: { status: string; plan?: string; depends_on?: string; kind?: string | null; extra?: string[] }) {
  mkdirSync(join(W, ticket), { recursive: true });
  const fm = [
    `ticket: ${ticket}`,
    ...(f.kind === null ? [] : [`kind: ${f.kind ?? "work_order"}`]),
    `plan: ${f.plan ?? "none"}`,
    "paused: none",
    `depends_on: ${f.depends_on ?? "none"}`,
    `repo: ${ALFA}`,
    `status: ${f.status}`,
    "updated: 2026-12-08T10:00:00-0300",
    ...(f.extra ?? []),
  ];
  writeFileSync(join(W, ticket, "state.md"), `---\n${fm.join("\n")}\n---\n`);
}
// A plan record: kind plan, no status; open unless `closed` is a time.
function planRecord(id: string, closed = "none") {
  mkdirSync(join(W, id), { recursive: true });
  writeFileSync(join(W, id, "state.md"), `---\nkind: plan\nticket: ${id}\nrepo: ${ALFA}\napproved: 2026-12-01T09:00:00-0300\nclosed: ${closed}\n---\n`);
}
const ticket = (id: string, plan: string, o: { status?: string; depends_on?: string } = {}) => state(id, { status: "ready", plan, ...o });

beforeEach(() => {
  W = join(tmp, `r-${++n}`);
  mkdirSync(W, { recursive: true });
  vi.stubEnv("HOME", "/Users/dev");
  vi.stubEnv("JIDOKA_WORKFLOWS", W);
});

const flat = (l: WorkOrder[]): WO[] => l.flatMap((w) => [w as WO, ...flat((w as { children?: WorkOrder[] }).children ?? [])]);
const rows = async () => Object.fromEntries(flat(await (await mod()).listWorkOrders()).map((w) => [w.id, w]));
const waitsOf = async () => Object.fromEntries(Object.entries(await rows()).map(([id, w]) => [id, w.waits]));

// Every case of the rule in one workflows root.
function all() {
  // dependencies of a ticket: one running, one done, one without a state file, one cancelled
  state("ACM-9601", { status: "implementing" });
  state("ACM-9602", { status: "done" });
  state("ACM-9604", { status: "cancelled" });
  state("ACM-9610", { status: "ready", depends_on: "ACM-9601, ACM-9602, ACM-9603, ACM-9604" });
  state("ACM-9611", { status: "ready", depends_on: "ACM-9602, ACM-9604" }); // all finished
  state("ACM-9612", { status: "ready" }); // no dependency
  state("ACM-9613", { status: "waiting_approval", depends_on: "ACM-9601" }); // not ready
  state("ACM-9614", { status: "ready", depends_on: "ACM-9601", kind: null }); // a v1 file
  // tickets of an open plan
  planRecord("P-ALFA");
  ticket("ACM-9701", "P-ALFA");
  ticket("ACM-9702", "P-ALFA", { depends_on: "ACM-9601" }); // a dependency waits like any ticket
  ticket("ACM-9703", "P-ALFA", { status: "implementing" }); // not ready
  // a closed plan: its tickets are normal candidates
  planRecord("P-OLD", "2026-12-05T10:00:00-0300");
  ticket("ACM-9711", "P-OLD");
  // no plan record at all
  ticket("ACM-9721", "P-NONE");
  ticket("ACM-9722", "P-NONE", { depends_on: "ACM-9603" }); // the dependency comes first
  ticket("ACM-9723", "P-NONE", { status: "waiting_approval" }); // not ready
  // a work order (not a plan record) with the plan's id does not count as the plan
  state("P-WO", { status: "running" });
  ticket("ACM-9731", "P-WO");
  // stray old fields change nothing
  state("ACM-9741", { status: "ready", extra: ["shape: child", "parent: ACM-9700"] });
}

const EXPECTED: Record<string, Waits> = {
  "ACM-9610": { reason: "dependency", ids: ["ACM-9601", "ACM-9603"] },
  "ACM-9611": null,
  "ACM-9612": null,
  "ACM-9613": null,
  "ACM-9614": null,
  "ACM-9701": null,
  "ACM-9702": { reason: "dependency", ids: ["ACM-9601"] },
  "ACM-9703": null,
  "ACM-9711": null,
  "ACM-9721": { reason: "project_without_plan" },
  "ACM-9722": { reason: "dependency", ids: ["ACM-9603"] },
  "ACM-9723": null,
  "ACM-9731": { reason: "project_without_plan" },
  "ACM-9741": null,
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
  const TWO = new Set(["dependency", "project_without_plan"]);
  // decide with no sessions, a client for every repo and no limit: it only holds a row for one of the two reasons.
  const decided = async () =>
    decide({ states: await readStates(), sessions: [], prs: {}, clientOf: () => "claude-acme", maxParallel: () => 99, weekUsed: () => 0 })
      .waiting.filter((x) => TWO.has(x.reason))
      .map((x) => [x.ticket, x.reason === "dependency" ? { reason: x.reason, ids: x.ids } : { reason: x.reason }] as const);

  it("AC7: for the same state files, decide's waiting reasons (dependency, project_without_plan) are exactly the ticket rows with waits", async () => {
    all();
    const fromList = Object.entries(await waitsOf())
      .filter(([id]) => id in EXPECTED)
      .filter(([, w]) => w !== null)
      .sort(([a], [b]) => a.localeCompare(b));
    const fromDecide = (await decided()).toSorted(([a], [b]) => a.localeCompare(b));
    expect(fromList.length).toBeGreaterThan(0);
    expect(fromList).toEqual(fromDecide);
  });

  it.each([
    ["no plan record yet", null],
    ["the plan is registered (AC8)", "none"],
    ["the plan is closed", "2026-12-05T10:00:00-0300"],
  ])("they still agree when %s", async (_, closed) => {
    if (closed) planRecord("P-ACM-9800", closed);
    ticket("ACM-9801", "P-ACM-9800");
    ticket("ACM-9802", "P-ACM-9800", { depends_on: "ACM-9801" });
    const list = Object.entries(await waitsOf()).filter(([id, w]) => w !== null && id !== "P-ACM-9800");
    expect(list.toSorted(([a], [b]) => a.localeCompare(b))).toEqual((await decided()).toSorted(([a], [b]) => a.localeCompare(b)));
  });
});

describe("a waiting row does not need you", () => {
  it("needOf is null for every waiting row, and ?status=needs_you leaves out a waiting single", async () => {
    all();
    const { needOf, boardOf, listWorkOrders } = await mod();
    const list = await listWorkOrders();
    const waiting = flat(list).filter((w) => w.waits && w.id in EXPECTED);
    expect(waiting.map((w) => w.id).sort()).toEqual(Object.keys(EXPECTED).filter((id) => EXPECTED[id]).sort());
    for (const w of waiting) expect(needOf(w), w.id).toBeNull();
    const needs = boardOf(list, { status: "needs_you" }).groups.flatMap((g) => g.rows.map((r) => r.id));
    // ACM-9613 waits for approval (it needs you); ACM-9610 and ACM-9721 only wait (a dependency, a plan)
    expect(needs).toEqual(expect.arrayContaining(["ACM-9613"]));
    expect(needs).not.toContain("ACM-9610");
    expect(needs).not.toContain("ACM-9721");
  });
});

// JIDOKA-FLUXO F1 · the Work orders list: the Planejando status (RF9, AC6) and what needs you (RF10, AC7).
// lib/status.ts
// - STATUSES = todo, planning, planned, running, pr_open, blocked, done. Raw planning and designing give `planning`.
// lib/work-orders.ts
// - `needOf(w: WorkOrder): { reason: "approve" | "answer" | "blocked"; count?: number } | null`, pure, the row's own
//   state only (a child's need is the child's): approve when the plan waits for approval (waitsApproval); answer, with
//   count = open asks, when asks > 0 and it does not wait for approval; blocked when status blocked and rawStatus !== ""
//   (a parent without a state file is blocked only through a child). In that order when several hold. Else null.
// - needsYou(list) keeps its number: the rows, children included, whose needOf is not null.
// - boardOf(list, { status: "needs_you" }): the top-level rows that need you or have a child (at any depth) that does.
//   counts.needs_you: the same rows, after the client filter. counts.planning: the planning rows.
// - In a group: the rows whose own needOf is not null first, then the existing order (blocked, running, pr_open,
//   planning, planned, todo, done; then newest first). The order lives in boardOf (no separate helper needed).
// - A synthesized parent (no state file) is as active as its most active child: blocked, running, pr_open, planning,
//   planned, todo; done when every child is.
// lib/query.ts
// - readQuery accepts ?status=planning and ?status=needs_you; clientHref keeps ?status=needs_you on /work-orders.
// The modules exist, so each test fails on its own assertion (or on the missing needOf export).
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, afterEach, describe, expect, it, vi } from "vitest";
import type { Status } from "../lib/status";
import type { WorkOrder } from "../lib/work-orders";

type Need = { reason: "approve" | "answer" | "blocked"; count?: number } | null;
type Filter = { status?: string; client?: string | null };
type Board = { counts: Record<string, number>; clients: { name: string | null; count: number }[]; groups: { client: string | null; rows: WorkOrder[] }[] };
type Mod = {
  needOf: (w: WorkOrder) => Need;
  needsYou: (l: WorkOrder[]) => number;
  boardOf: (l: WorkOrder[], f?: Filter) => Board;
  listWorkOrders: () => Promise<WorkOrder[]>;
};
const mod = async () => (await import("../lib/work-orders")) as unknown as Mod;
const readQuery = async (sp: Record<string, string>) => (await import("../lib/query")).readQuery(sp) as { status: string };

const RAW: Record<Status, string> = { todo: "todo", planning: "planning", planned: "ready", running: "implementing", pr_open: "pr_open", blocked: "blocked", done: "done" };

const wo = (id: string, status: Status, client: string | null, updated: string | null, o: Partial<WorkOrder> = {}): WorkOrder => ({
  id,
  ticket: id,
  title: `Title of ${id}`,
  url: null,
  status,
  rawStatus: RAW[status],
  kind: o.children?.length ? "project" : "ticket",
  repo: null,
  client,
  children: [],
  progress: o.children?.length ? { done: 0, total: o.children.length } : null,
  pr: null,
  updatedAt: updated ? new Date(`2026-12-${updated}T12:00:00-03:00`) : null,
  asks: 0,
  waitsApproval: false,
  waits: null,
  ...o,
});
const approve = { status: "planned" as const, rawStatus: "waiting_approval", waitsApproval: true };

// ---------- needOf ----------

describe("AC7: needOf, one row's need", () => {
  it.each<[string, WorkOrder, Need]>([
    ["a plan that waits for approval", wo("ACM-9810", "planned", null, null, approve), { reason: "approve" }],
    ["a plan that waits for approval and has asks: approve first", wo("ACM-9811", "planned", null, null, { ...approve, asks: 2 }), { reason: "approve" }],
    ["two open asks", wo("ACM-9812", "running", null, null, { asks: 2 }), { reason: "answer", count: 2 }],
    ["one open ask while planning", wo("ACM-9813", "planning", null, null, { asks: 1 }), { reason: "answer", count: 1 }],
    ["blocked with an open ask: answer first", wo("ACM-9814", "blocked", null, null, { asks: 1 }), { reason: "answer", count: 1 }],
    ["blocked (raw blocked)", wo("ACM-9815", "blocked", null, null), { reason: "blocked" }],
    ["blocked (raw failed)", wo("ACM-9816", "blocked", null, null, { rawStatus: "failed" }), { reason: "blocked" }],
    ["blocked, approval and asks at once: approve", wo("ACM-9817", "blocked", null, null, { rawStatus: "blocked", waitsApproval: true, asks: 3 }), { reason: "approve" }],
    ["a parent without a state file, blocked by its child", wo("P-ACM-9890", "blocked", null, null, { rawStatus: "", children: [wo("ACM-9891", "blocked", null, null)] }), null],
    ["running, no ask", wo("ACM-9818", "running", null, null), null],
    ["planning, no ask", wo("ACM-9819", "planning", null, null), null],
    ["planned and ready", wo("ACM-9820", "planned", null, null), null],
    ["on hold", wo("ACM-9821", "planned", null, null, { rawStatus: "on_hold" }), null],
    ["done", wo("ACM-9822", "done", null, null), null],
    ["a parent whose child has an ask: the child's need, not the parent's", wo("ACM-9823", "running", null, null, { children: [wo("ACM-9824", "running", null, null, { asks: 1 })] }), null],
  ])("AC7: %s", async (_, w, need) => {
    const got = (await mod()).needOf(w);
    if (need === null) expect(got).toBeNull();
    else {
      expect(got).toEqual(need);
      if (need.count === undefined) expect(got).not.toHaveProperty("count", expect.anything());
    }
  });

  it("AC7: pure: the row is not changed", async () => {
    const w = wo("ACM-9812", "running", null, null, { asks: 2 });
    const before = structuredClone(w);
    (await mod()).needOf(w);
    expect(w).toEqual(before);
  });
});

// ---------- needsYou = rows with a need ----------

const flat = (l: WorkOrder[]): WorkOrder[] => l.flatMap((w) => [w, ...flat(w.children)]);

describe("AC7: needsYou keeps its number: the rows, children included, with a need", () => {
  const LISTS: [string, WorkOrder[]][] = [
    ["empty", []],
    [
      "mixed, with children and a parent without a state file",
      [
        wo("ACM-9810", "planned", "claude-acme", "01", approve),
        wo("ACM-9811", "running", "claude-acme", "02", { asks: 2 }),
        wo("ACM-9812", "blocked", "claude-beta", "03", { rawStatus: "failed", asks: 1, waitsApproval: true }),
        wo("ACM-9900", "running", "claude-acme", "04", {
          rawStatus: "running",
          asks: 1,
          children: [wo("ACM-9901", "blocked", "claude-acme", "01"), wo("ACM-9902", "running", "claude-acme", "02"), wo("ACM-9903", "planning", "claude-acme", "03", { asks: 1 })],
        }),
        wo("P-ACM-9890", "blocked", null, "05", { rawStatus: "", children: [wo("ACM-9891", "blocked", null, "01", { rawStatus: "failed" }), wo("ACM-9892", "done", null, "02")] }),
        wo("ACM-9830", "planning", null, "06"),
        wo("ACM-9831", "done", null, "07"),
      ],
    ],
  ];

  it.each(LISTS)("AC7: %s", async (_, list) => {
    const { needOf, needsYou } = await mod();
    expect(needsYou(list)).toBe(flat(list).filter((w) => needOf(w) !== null).length);
  });

  it("AC7: the mixed list: ACM-9810, ACM-9811, ACM-9812, ACM-9900, ACM-9901, ACM-9903, ACM-9891 need you (7)", async () => {
    const { needOf, needsYou } = await mod();
    const list = LISTS[1][1];
    expect(needsYou(list)).toBe(7);
    expect(
      flat(list)
        .filter((w) => needOf(w))
        .map((w) => w.id)
        .sort(),
    ).toEqual(["ACM-9810", "ACM-9811", "ACM-9812", "ACM-9891", "ACM-9900", "ACM-9901", "ACM-9903"]);
  });
});

// ---------- boardOf: planning, needs_you, the order ----------

// claude-acme: two rows that need you (A1 ask, A2 approval), plain rows of every active status, a project whose child
// is blocked (A4) and one whose child is fine (A5). claude-beta: a blocked row and a plan to approve. No client: a
// parent without a state file whose child failed (S1), and a running row with an ask (N1).
const LIST: WorkOrder[] = [
  wo("ACM-9708", "todo", "claude-acme", "08"),
  wo("ACM-9707", "planned", "claude-acme", "07"),
  wo("ACM-9706", "planning", "claude-acme", "06"),
  wo("ACM-9705", "running", "claude-acme", "03", { kind: "project", children: [wo("ACM-9751", "running", "claude-acme", "01")] }),
  wo("ACM-9704", "running", "claude-acme", "04", { kind: "project", children: [wo("ACM-9741", "blocked", "claude-acme", "01")] }),
  wo("ACM-9703", "running", "claude-acme", "05"),
  wo("ACM-9702", "planned", "claude-acme", "06", approve),
  wo("ACM-9701", "running", "claude-acme", "01", { asks: 1 }),
  wo("ACM-9709", "done", "claude-acme", "09"),
  wo("ACM-9712", "planned", "claude-beta", "09", approve),
  wo("ACM-9711", "blocked", "claude-beta", "01", { rawStatus: "failed" }),
  wo("ACM-9713", "pr_open", "claude-beta", "02"),
  wo("P-ACM-9790", "blocked", null, "09", { rawStatus: "", children: [wo("ACM-9791", "blocked", null, "01", { rawStatus: "failed" })] }),
  wo("ACM-9721", "running", null, "01", { asks: 2 }),
];
const ids = (b: Board) => b.groups.map((g) => [g.client, g.rows.map((r) => r.id)]);

describe("AC6: boardOf and the planning status", () => {
  it("AC6: counts.planning counts the planning rows; ?status=planning lists them", async () => {
    const { boardOf } = await mod();
    expect(boardOf(LIST).counts.planning).toBe(1);
    expect(ids(boardOf(LIST, { status: "planning" }))).toEqual([["claude-acme", ["ACM-9706"]]]);
    expect(boardOf(LIST, { client: "claude-beta" }).counts.planning).toBe(0);
  });

  it("AC6: in a group, without needs: blocked, running, pr_open, planning, planned, todo, done", async () => {
    const { boardOf } = await mod();
    const list = [
      wo("ACM-9601", "planned", "claude", "05"),
      wo("ACM-9602", "planning", "claude", "01"),
      wo("ACM-9603", "pr_open", "claude", "02"),
      wo("ACM-9604", "todo", "claude", "09"),
      wo("ACM-9605", "done", "claude", "09"),
      wo("ACM-9606", "planning", "claude", "03"),
      wo("ACM-9607", "running", "claude", "01"),
    ];
    expect(ids(boardOf(list))).toEqual([["claude", ["ACM-9607", "ACM-9603", "ACM-9606", "ACM-9602", "ACM-9601", "ACM-9604", "ACM-9605"]]]);
  });
});

describe("AC7: boardOf and what needs you", () => {
  it("AC7: in a group the rows that need you come first, then the existing order; a parent whose child needs you keeps its place", async () => {
    const { boardOf } = await mod();
    expect(ids(boardOf(LIST))).toEqual([
      ["claude-acme", ["ACM-9701", "ACM-9702", "ACM-9703", "ACM-9704", "ACM-9705", "ACM-9706", "ACM-9707", "ACM-9708", "ACM-9709"]],
      ["claude-beta", ["ACM-9711", "ACM-9712", "ACM-9713"]],
      // the parent without a state file is blocked, but only through its child: the row with an ask comes first
      [null, ["ACM-9721", "P-ACM-9790"]],
    ]);
  });

  it("AC7: ?status=needs_you keeps the top-level rows that need you or have a child that does, in the same order", async () => {
    const { boardOf } = await mod();
    expect(ids(boardOf(LIST, { status: "needs_you" }))).toEqual([
      ["claude-acme", ["ACM-9701", "ACM-9702", "ACM-9704"]],
      ["claude-beta", ["ACM-9711", "ACM-9712"]],
      [null, ["ACM-9721", "P-ACM-9790"]],
    ]);
  });

  it("AC7: a child of a child that needs you counts for the top-level row", async () => {
    const { boardOf } = await mod();
    const deep = wo("ACM-9600", "running", "claude", "01", {
      children: [wo("ACM-9610", "running", "claude", "01", { children: [wo("ACM-9611", "running", "claude", "01", { asks: 1 })] })],
    });
    expect(ids(boardOf([deep, wo("ACM-9620", "running", "claude", "02")], { status: "needs_you" }))).toEqual([["claude", ["ACM-9600"]]]);
  });

  it("AC7: counts.needs_you counts those rows after the client filter, and is not part of counts.all", async () => {
    const { boardOf } = await mod();
    const all = boardOf(LIST);
    expect(all.counts.needs_you).toBe(7);
    expect(all.counts.all).toBe(LIST.length);
    expect(boardOf(LIST, { client: "claude-acme" }).counts.needs_you).toBe(3);
    expect(boardOf(LIST, { client: "claude-beta", status: "done" }).counts.needs_you).toBe(2);
    expect(boardOf(LIST, { client: null }).counts.needs_you).toBe(2);
    expect(boardOf([]).counts.needs_you).toBe(0);
  });

  it("AC7: rows listed for needs_you = counts.needs_you, for every client", async () => {
    const { boardOf } = await mod();
    for (const client of ["all", "claude-acme", "claude-beta", null]) {
      const b = boardOf(LIST, { status: "needs_you", client });
      expect(b.groups.flatMap((g) => g.rows)).toHaveLength(b.counts.needs_you);
    }
  });
});

// ---------- the URL ----------

describe("AC6, AC7: the filter in the URL", () => {
  it.each(["planning", "needs_you"])("?status=%s is read as is", async (status) => {
    expect((await readQuery({ status })).status).toBe(status);
  });

  it.each(["Planning", "needs-you", "NEEDS_YOU", "designing", "waiting_approval"])("an unknown status %j is all", async (status) => {
    expect((await readQuery({ status })).status).toBe("all");
  });

  it("AC7: a client pick on /work-orders keeps ?status=needs_you", async () => {
    const { clientHref } = await import("../lib/query");
    const q = { days: 14, status: "needs_you", client: "all" } as unknown as Parameters<typeof clientHref>[1];
    expect(clientHref("/work-orders", q, "claude-acme")).toBe("/work-orders?status=needs_you&client=claude-acme");
  });
});

// ---------- read from the state files ----------

const tmp = mkdtempSync(join(tmpdir(), "fluxo-work-orders-"));
afterAll(() => rmSync(tmp, { recursive: true, force: true }));
afterEach(() => vi.unstubAllEnvs());
let n = 0;

// A workflows root with one state per entry: [ticket, raw status, parent?].
function root(states: [string, string, string?][]) {
  const r = join(tmp, `r-${++n}`);
  for (const [ticket, status, parent] of states) {
    mkdirSync(join(r, ticket), { recursive: true });
    const fm = [`ticket: ${ticket}`, "kind: work_order", `shape: ${parent ? "child" : "single"}`, `parent: ${parent ?? "none"}`, "repo: /Users/dev/www/app-gama", `status: ${status}`];
    writeFileSync(join(r, ticket, "state.md"), `---\n${fm.join("\n")}\n---\n`);
  }
  vi.stubEnv("HOME", "/Users/dev");
  vi.stubEnv("JIDOKA_WORKFLOWS", r);
}

describe("AC6: listWorkOrders gives planning", () => {
  it("AC6: raw planning and designing are planning; waiting_approval, ready and on_hold stay planned; rawStatus is kept", async () => {
    root([
      ["ACM-9501", "planning"],
      ["ACM-9502", "designing"],
      ["ACM-9503", "waiting_approval"],
      ["ACM-9504", "ready"],
      ["ACM-9505", "on_hold"],
    ]);
    const got = Object.fromEntries((await (await mod()).listWorkOrders()).map((w) => [w.id, [w.status, w.rawStatus]]));
    expect(got).toEqual({
      "ACM-9501": ["planning", "planning"],
      "ACM-9502": ["planning", "designing"],
      "ACM-9503": ["planned", "waiting_approval"],
      "ACM-9504": ["planned", "ready"],
      "ACM-9505": ["planned", "on_hold"],
    });
  });

  it.each([
    [["planning", "done"], "planning"],
    [["designing", "ready"], "planning"],
    [["planning", "pr_open"], "pr_open"],
    [["ready", "queued", "done"], "planned"],
  ])("AC6: children %j make a parent without a state file %s", async (statuses, expected) => {
    root(statuses.map((s, i): [string, string, string] => [`ACM-95${String(i + 10)}`, s, "P-ACM-9590"]));
    const l = await (await mod()).listWorkOrders();
    expect(l.map((w) => [w.id, w.status])).toEqual([["P-ACM-9590", expected]]);
  });
});

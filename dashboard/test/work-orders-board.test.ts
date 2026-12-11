// JIDOKA-ENXUTO P5 · the Work orders list: lib/work-orders.ts boardOf() and the `status` and `client` of the URL
// (lib/query.ts readQuery()).
// - `boardOf(workOrders, { status?: Status | "all"; client?: string | null | "all" }): Board`,
//   Board = { counts: Record<Status | "all", number>; clients: { name: string | null; count: number }[];
//   groups: { client: string | null; rows: WorkOrder[] }[] }.
// - Rows are the top-level work orders only; children stay inside their parent.
// - counts: after the client filter, before the status filter; counts.all = the sum of the seven statuses.
//   JIDOKA-FLUXO F1 (AC6, AC7): counts gain `planning` and `needs_you` (top-level rows that need the user, or whose
//   child does: ACM-9901 blocked and ACM-9906 through its blocked child ACM-9962). needs_you is not in the sum.
// - clients: over every row, before any filter; by name, the null client ("sem client") last.
// - groups: by client name, null last; a client without rows is left out. In a group: blocked, running, pr_open,
//   planned, todo, done, then the newest updatedAt first (no updatedAt last).
// - Filter client `null` = the work orders without a client; in the URL that is `?client=none`.
// boardOf is pure, so the work orders are built here. Modules are loaded per test, so each test fails on its own.
import { describe, expect, it } from "vitest";
import { STATUSES, type Status } from "../lib/status";
import type { WorkOrder } from "../lib/work-orders";

type Board = {
  counts: Record<Status | "all" | "needs_you", number>;
  clients: { name: string | null; count: number }[];
  groups: { client: string | null; rows: WorkOrder[] }[];
};
type Filter = { status?: Status | "all"; client?: string | null | "all" };

const boardOf = async (l: WorkOrder[], f: Filter) =>
  ((await import("../lib/work-orders")) as unknown as { boardOf: (l: WorkOrder[], f: Filter) => Board }).boardOf(l, f);
const readQuery = async (sp: Record<string, string | string[] | undefined>) =>
  (await import("../lib/query")).readQuery(sp) as ReturnType<typeof import("../lib/query").readQuery> & {
    status: Status | "all";
    client: string | null;
  };

const wo = (id: string, status: Status, client: string | null, updated: string | null, children: WorkOrder[] = []): WorkOrder => ({
  id,
  ticket: id,
  title: `Title of ${id}`,
  url: null,
  status,
  rawStatus: status,
  kind: children.length ? "project" : "ticket",
  repo: null,
  client,
  children,
  progress: children.length ? { done: children.filter((c) => c.status === "done").length, total: children.length } : null,
  pr: null,
  updatedAt: updated ? new Date(`2026-12-${updated}T12:00:00-03:00`) : null,
  asks: 0, // P8b: the two new WorkOrder fields; boardOf's grouping ignores them
  waitsApproval: false,
  waits: null, // JIDOKA-FLUXO F1: why a ready row waits; boardOf ignores it
});

// 13 top-level work orders of four clients; ACM-9906 is a project with three children of other statuses.
const LIST: WorkOrder[] = [
  wo("ACM-9902", "running", "claude-acme", "03"),
  wo("ACM-9911", "todo", "claude-beta", "01"),
  wo("ACM-9901", "blocked", "claude-acme", "01"),
  wo("ACM-9941", "running", null, "02"),
  wo("ACM-9904", "done", "claude-acme", "06"),
  wo("ACM-9905", "planned", "claude-acme", null),
  wo("ACM-9912", "pr_open", "claude-beta", "02"),
  wo("ACM-9906", "running", "claude-acme", "04", [
    wo("ACM-9961", "done", "claude-acme", "01"),
    wo("ACM-9962", "blocked", "claude-acme", "02"),
    wo("ACM-9963", "todo", "claude-acme", "03"),
  ]),
  wo("ACM-9931", "planned", "claude", "05"),
  wo("ACM-9903", "running", "claude-acme", "05"),
  wo("ACM-9913", "done", "claude-beta", "03"),
  wo("ACM-9942", "done", null, "01"),
  wo("ACM-9907", "planned", "claude-acme", "02"),
];

const rows = (b: Board) => b.groups.flatMap((g) => g.rows);
const ids = (b: Board) => b.groups.map((g) => [g.client, g.rows.map((r) => r.id)]);
const CLIENTS = [
  { name: "claude", count: 1 },
  { name: "claude-acme", count: 7 },
  { name: "claude-beta", count: 3 },
  { name: null, count: 2 },
];

describe("AC2: boardOf, the rows", () => {
  it("AC2: the rows are the top-level work orders only; a project keeps its children, kind and progress", async () => {
    const b = await boardOf(LIST, {});
    expect(rows(b).map((r) => r.id).sort()).toEqual(LIST.map((w) => w.id).sort());
    expect(rows(b).map((r) => r.id)).not.toContain("ACM-9961");
    const project = rows(b).find((r) => r.id === "ACM-9906")!;
    expect(project).toMatchObject({ kind: "project", progress: { done: 1, total: 3 } });
    expect(project.children.map((c) => c.id)).toEqual(["ACM-9961", "ACM-9962", "ACM-9963"]);
  });

  it("AC2: groups by client name, null client last; in a group by status (blocked, running, pr_open, planned, todo, done), then newest first", async () => {
    expect(ids(await boardOf(LIST, {}))).toEqual([
      ["claude", ["ACM-9931"]],
      ["claude-acme", ["ACM-9901", "ACM-9903", "ACM-9906", "ACM-9902", "ACM-9907", "ACM-9905", "ACM-9904"]],
      ["claude-beta", ["ACM-9912", "ACM-9911", "ACM-9913"]],
      [null, ["ACM-9941", "ACM-9942"]],
    ]);
  });

  it("AC2: a client without rows after the filter has no group", async () => {
    expect(ids(await boardOf(LIST, { status: "blocked" }))).toEqual([["claude-acme", ["ACM-9901"]]]);
    expect(ids(await boardOf(LIST, { status: "todo", client: "claude-acme" }))).toEqual([]);
  });

  it("AC2: no filter is the same as status all and client all", async () => {
    expect(await boardOf(LIST, {})).toEqual(await boardOf(LIST, { status: "all", client: "all" }));
  });

  it("AC2: an empty list gives zero counts, no clients and no groups", async () => {
    expect(await boardOf([], {})).toEqual({
      counts: { all: 0, todo: 0, planning: 0, planned: 0, running: 0, pr_open: 0, blocked: 0, done: 0, needs_you: 0 },
      clients: [],
      groups: [],
    });
  });
});

describe("AC2: boardOf, the counters", () => {
  it("AC2: counts of every status over the top-level rows (children not counted); all = their sum", async () => {
    expect((await boardOf(LIST, {})).counts).toEqual({ all: 13, todo: 1, planning: 0, planned: 3, running: 4, pr_open: 1, blocked: 1, done: 3, needs_you: 2 });
  });

  it("AC2: counts come after the client filter and before the status filter", async () => {
    const b = await boardOf(LIST, { client: "claude-beta", status: "done" });
    expect(b.counts).toEqual({ all: 3, todo: 1, planning: 0, planned: 0, running: 0, pr_open: 1, blocked: 0, done: 1, needs_you: 0 });
    expect(ids(b)).toEqual([["claude-beta", ["ACM-9913"]]]);
  });

  it("AC2: client null filters the work orders without a client", async () => {
    const b = await boardOf(LIST, { client: null });
    expect(b.counts).toEqual({ all: 2, todo: 0, planning: 0, planned: 0, running: 1, pr_open: 0, blocked: 0, done: 1, needs_you: 0 });
    expect(ids(b)).toEqual([[null, ["ACM-9941", "ACM-9942"]]]);
  });

  it("AC2: the client list counts every row, before any filter, by name with the null client last", async () => {
    expect((await boardOf(LIST, {})).clients).toEqual(CLIENTS);
    expect((await boardOf(LIST, { status: "done", client: "claude-beta" })).clients).toEqual(CLIENTS);
  });

  const filters = (["all", ...STATUSES] as const).flatMap((status) =>
    (["all", ...CLIENTS.map((c) => c.name)] as (string | null)[]).map((client) => ({ status, client })),
  );
  it.each(filters)("AC2: status $status, client $client: rows listed = counts[status], each row with that status and client", async (f) => {
    const b = await boardOf(LIST, f);
    const r = rows(b);
    expect(r).toHaveLength(b.counts[f.status]);
    expect(b.counts.all).toBe(STATUSES.reduce((n, s) => n + b.counts[s], 0));
    if (f.status !== "all") expect(r.every((w) => w.status === f.status)).toBe(true);
    if (f.client !== "all") expect(r.every((w) => w.client === f.client)).toBe(true);
    expect(b.groups.every((g) => g.rows.length > 0 && g.rows.every((w) => w.client === g.client))).toBe(true);
  });
});

describe("AC2: the filter in the URL (lib/query.ts readQuery)", () => {
  it("AC2: no status and no client is all", async () => {
    expect(await readQuery({})).toMatchObject({ status: "all", client: "all" });
  });

  it.each([...STATUSES, "all"])("AC2: ?status=%s is read as is", async (status) => {
    expect((await readQuery({ status })).status).toBe(status);
  });

  it.each(["", "bogus", "Running", "constructor", "pr-open"])("AC2: an unknown status %j is all", async (status) => {
    expect((await readQuery({ status })).status).toBe("all");
  });

  it("AC2: ?client=<account> is that account, an empty one is all, ?client=none is the null client", async () => {
    expect((await readQuery({ client: "claude-acme" })).client).toBe("claude-acme");
    expect((await readQuery({ client: "" })).client).toBe("all");
    expect((await readQuery({ client: "none" })).client).toBeNull();
  });

  it("AC2: the shared query keeps working next to status and client", async () => {
    expect(await readQuery({ status: "done", client: "claude-beta", days: "30" })).toMatchObject({
      status: "done",
      client: "claude-beta",
      days: 30,
    });
  });

  it("AC2: a link built with href() reads back the same status and client", async () => {
    const { href } = await import("../lib/query");
    const link = href("/work-orders", { days: 14 }, { status: "pr_open", client: "claude-acme" });
    expect(link).toBe("/work-orders?status=pr_open&client=claude-acme");
    const sp = Object.fromEntries(new URLSearchParams(link.split("?")[1]));
    expect(await readQuery(sp)).toMatchObject({ status: "pr_open", client: "claude-acme" });
  });
});

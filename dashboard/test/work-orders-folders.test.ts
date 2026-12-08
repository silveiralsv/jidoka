// JIDOKA-ENXUTO P5 review round, defect 2 · two folders with the same `ticket:` (a v1 folder `ACM-9710-v1` next to the
// v2 folder `ACM-9710`). Rules:
// - `State.folder`: the folder name under the workflows root (readStates sets it).
// - `WorkOrder.id` = the folder name (unique); `WorkOrder.ticket` = the frontmatter ticket (what the row shows). A
//   synthesized parent (no state file) has id = ticket = the `parent:` value.
// - A child's `parent:` names the state whose folder equals it, else the first state, by folder name, whose ticket
//   equals it.
// - getWorkOrder(id) takes the folder name; the vault fallback still looks for the ticket.
//
// Fixture (fixtures/enxuto-dup/workflows):
// - ACM-9710 (ticket ACM-9710, v2, waiting_approval) and ACM-9710-v1 (ticket ACM-9710, v1, done), each with a goal.md.
// - P-ACM-9850-plan (ticket P-ACM-9850, parent) <- ACM-9851 (`parent: P-ACM-9850`, no folder of that name).
// - ACM-9860-a and ACM-9860-b (both ticket ACM-9860, parents) <- ACM-9861 (`parent: ACM-9860`: the first by folder,
//   ACM-9860-a) and ACM-9862 (`parent: ACM-9860-b`: the folder).
// - ACM-9870-retry (ticket ACM-9870, no files); its goal and plan are in fixtures/enxuto-dup/vault.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { STATUSES } from "../lib/status";
import { FIXTURES, snapshot } from "./helpers";

type WO = { id: string; ticket: string; title: string | null; status: string; rawStatus: string; kind: string; children: WO[] };
type Detail = { workOrder: WO; parent: { id: string; title: string | null } | null; goal: { path: string; markdown: string } | null; plan: { path: string } | null };

const FX = `${FIXTURES}enxuto-dup`;
const ROOT = `${FX}/workflows`;
const mod = async () =>
  (await import("../lib/work-orders")) as unknown as {
    listWorkOrders: () => Promise<WO[]>;
    getWorkOrder: (id: string) => Promise<Detail | null>;
    boardOf: (l: WO[], f: object) => { groups: { rows: WO[] }[] };
  };
const all = (l: WO[]): WO[] => l.flatMap((w) => [w, ...all(w.children)]);
const byId = (l: WO[]) => Object.fromEntries(all(l).map((w) => [w.id, w]));

beforeEach(() => {
  vi.stubEnv("HOME", "/Users/dev");
  vi.stubEnv("JIDOKA_WORKFLOWS", ROOT);
  vi.stubEnv("JIDOKA_VAULT", `${FX}/vault`);
  vi.stubEnv("JIDOKA_CLAUDE_HOMES", `${FIXTURES}enxuto/homes/claude`);
});
afterEach(() => vi.unstubAllEnvs());

describe("AC3: two folders with the same ticket", () => {
  it("AC3: readStates gives each state its folder name", async () => {
    const { readStates } = await import("../lib/sources/states");
    const states = (await readStates()) as unknown as { folder: string; ticket: string }[];
    expect(states.map((s) => [s.folder, s.ticket]).sort()).toEqual([
      ["ACM-9710", "ACM-9710"],
      ["ACM-9710-v1", "ACM-9710"],
      ["ACM-9851", "ACM-9851"],
      ["ACM-9860-a", "ACM-9860"],
      ["ACM-9860-b", "ACM-9860"],
      ["ACM-9861", "ACM-9861"],
      ["ACM-9862", "ACM-9862"],
      ["ACM-9870-retry", "ACM-9870"],
      ["P-ACM-9850-plan", "P-ACM-9850"],
    ]);
  });

  it("AC3: every work order appears: two rows for the pair, id = the folder, ticket = the frontmatter ticket", async () => {
    const l = await (await mod()).listWorkOrders();
    expect(l.map((w) => [w.id, w.ticket]).sort()).toEqual([
      ["ACM-9710", "ACM-9710"],
      ["ACM-9710-v1", "ACM-9710"],
      ["ACM-9860-a", "ACM-9860"],
      ["ACM-9860-b", "ACM-9860"],
      ["ACM-9870-retry", "ACM-9870"],
      ["P-ACM-9850-plan", "P-ACM-9850"],
    ]);
    const w = byId(l);
    expect(w["ACM-9710"]).toMatchObject({ title: "Billing: export the invoices as CSV", status: "planned", rawStatus: "waiting_approval" });
    expect(w["ACM-9710-v1"]).toMatchObject({ title: "Billing: export the invoices as CSV (first try)", status: "done", rawStatus: "done" });
  });

  it("AC3: a child's parent is the folder of that name, else the first folder by name whose ticket it is", async () => {
    const w = byId(await (await mod()).listWorkOrders());
    expect(w["P-ACM-9850-plan"].children.map((c) => c.id)).toEqual(["ACM-9851"]);
    expect(w["ACM-9860-a"].children.map((c) => c.id)).toEqual(["ACM-9861"]);
    expect(w["ACM-9860-b"].children.map((c) => c.id)).toEqual(["ACM-9862"]);
    expect(w["ACM-9851"].ticket).toBe("ACM-9851");
  });

  it("AC3: both rows of the pair open with getWorkOrder(folder), each with its own state and goal", async () => {
    const { getWorkOrder } = await mod();
    const v2 = await getWorkOrder("ACM-9710");
    const v1 = await getWorkOrder("ACM-9710-v1");
    expect(v2?.workOrder).toMatchObject({ id: "ACM-9710", ticket: "ACM-9710", rawStatus: "waiting_approval" });
    expect(v1?.workOrder).toMatchObject({ id: "ACM-9710-v1", ticket: "ACM-9710", rawStatus: "done" });
    expect(v2?.goal).toEqual({ path: `${ROOT}/ACM-9710/goal.md`, markdown: "# Goal · second try\n" });
    expect(v1?.goal?.path).toBe(`${ROOT}/ACM-9710-v1/goal.md`);
    expect(v1?.goal?.markdown.trim()).toBe("# Goal · first try");
  });

  it("AC3: a child opens with its parent's folder as parent id", async () => {
    const d = await (await mod()).getWorkOrder("ACM-9851");
    expect(d?.parent).toEqual({ id: "P-ACM-9850-plan", title: "Catalog: route pages" });
  });

  it("AC3: a folder named unlike its ticket finds its vault goal and plan by the ticket", async () => {
    const d = await (await mod()).getWorkOrder("ACM-9870-retry");
    const dir = `${FX}/vault/app-gama/Tickets/ACM-9870-sort-routes`;
    expect(d?.workOrder).toMatchObject({ id: "ACM-9870-retry", ticket: "ACM-9870" });
    expect(d?.goal?.path).toBe(`${dir}/goal.md`);
    expect(d?.plan?.path).toBe(`${dir}/plan.md`);
  });

  it("AC3: opening the pair changes no file", async () => {
    const before = snapshot(FX);
    const m = await mod();
    for (const id of ["ACM-9710", "ACM-9710-v1", "ACM-9851", "ACM-9870-retry"]) await m.getWorkOrder(id);
    expect(snapshot(FX)).toEqual(before);
  });
});

describe("AC3: ids are unique in every fixture", () => {
  it.each(["enxuto", "enxuto-detail", "enxuto-dup"])("AC3: %s: every id once, at any depth, and on the board", async (fx) => {
    vi.stubEnv("JIDOKA_WORKFLOWS", `${FIXTURES}${fx}/workflows`);
    const m = await mod();
    const l = await m.listWorkOrders();
    const ids = all(l).map((w) => w.id);
    expect(ids.length).toBeGreaterThan(0);
    expect(new Set(ids).size).toBe(ids.length);
    for (const status of ["all", ...STATUSES]) {
      const rows = m.boardOf(l, { status }).groups.flatMap((g) => g.rows.map((r) => r.id));
      expect(new Set(rows).size).toBe(rows.length);
    }
    expect(all(l).every((w) => typeof w.ticket === "string" && w.ticket.length > 0)).toBe(true);
  });
});

// JIDOKA-ENXUTO P1, rewritten for PLANO-SEM-PAI P3 · lib/work-orders.ts: the work orders, read from the state files.
// - `listWorkOrders(): Promise<WorkOrder[]>` is FLAT: one row per ticket work order (v2 or v1); a plan record
//   (`kind: plan`) is never a row, no row is nested under another, and no parent is synthesized from a `parent:` value.
// - Each row carries `planLabel` (P3 contract, the name fixed here):
//   { kind: "plan"; id; title; state: "approved" | "missing" | "closed" } for a ticket with `plan: X` (approved: an
//   open record X; closed: a record X with `closed:`; missing: no record X, title then the id), else { kind: "own" } for a
//   ticket whose own plan is approved (its raw status is past planning, designing and waiting_approval), else
//   { kind: "none" }. And `paused: Date | null` (the `paused:` field).
// - A CTO asks file (`type: cto`) is not a work order. A v1 file (no `kind`) is a ticket work order (plan T5).
// - `client` = accounts.accountOfRepo(repo).
//
// Fixtures (fixtures/enxuto/workflows; HOME is /Users/dev; settings.json says app-alfa is claude-acme):
// - ACM-9700 a plan record (app-alfa). Tickets ACM-9701 done, ACM-9702 implementing, ACM-9703 ready, all `plan: ACM-9700`.
// - ACM-9710 v2, waiting_approval, app-beta (claude-beta by its transcripts), `plan: none`.
// - ACM-9720 v1, `done (round 3)`, ~/www/mail-service (no sessions anywhere).
// - ACM-9731 v1 pr_open and ACM-9732 v1 blocked, both with an old `parent: P-ACM-9730` (not read), app-gama.
// - CTO-app-alfa a CTO asks file; notes/ a folder without a state.md; settings.json.
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FIXTURES, snapshot } from "./helpers";

const workOrders = () => import("../lib/work-orders");
const accounts = () => import("../lib/accounts");

type PlanLabel = { kind: "own" } | { kind: "none" } | { kind: "plan"; id: string; title: string | null; state: "approved" | "missing" | "closed" };
type WorkOrder = {
  id: string;
  ticket: string;
  title: string | null;
  url: string | null;
  status: string;
  rawStatus: string;
  kind: string;
  repo: string | null;
  client: string | null;
  children?: WorkOrder[];
  pr: string | null;
  updatedAt: Date | null;
  asks: number;
  waitsApproval: boolean;
  waits: { reason: string } | null;
  planLabel: PlanLabel;
  paused: Date | null;
};

const FX = `${FIXTURES}enxuto`;
const ROOT = `${FX}/workflows`;
const HOMES = `${FX}/homes`;
const tmp = mkdtempSync(join(tmpdir(), "enxuto-work-orders-"));

const list = async () => (await (await workOrders()).listWorkOrders()) as unknown as WorkOrder[];
const ids = (l: WorkOrder[]) => l.map((w) => w.id).sort();
const byId = (l: WorkOrder[]) => Object.fromEntries(l.map((w) => [w.id, w]));
const QUOTES = { kind: "plan", id: "ACM-9700", title: "Quotes: move the carrier lines to the new layout", state: "approved" };

beforeEach(() => {
  vi.stubEnv("HOME", "/Users/dev");
  vi.stubEnv("JIDOKA_WORKFLOWS", ROOT);
  vi.stubEnv("JIDOKA_CLAUDE_HOMES", `${HOMES}/claude,${HOMES}/claude-acme,${HOMES}/claude-beta`);
});
afterEach(() => vi.unstubAllEnvs());
afterAll(() => rmSync(tmp, { recursive: true, force: true }));

// A workflows root of its own: [folder, frontmatter lines].
function root(name: string, files: [string, string[]][]) {
  const r = join(tmp, name);
  for (const [folder, fm] of files) {
    mkdirSync(join(r, folder), { recursive: true });
    writeFileSync(join(r, folder, "state.md"), `---\n${fm.join("\n")}\n---\n\n## Log\n`);
  }
  vi.stubEnv("JIDOKA_WORKFLOWS", r);
}
const ticket = (t: string, o: Record<string, string> = {}) =>
  Object.entries({ ticket: t, title: `"Work order ${t}"`, kind: "work_order", plan: "none", paused: "none", repo: "/Users/dev/www/app-gama", status: "ready", ...o }).map(([k, v]) => `${k}: ${v}`);
const record = (t: string, o: Record<string, string> = {}) =>
  Object.entries({ kind: "plan", ticket: t, title: `"Plan ${t}"`, repo: "/Users/dev/www/app-gama", approved: "2026-12-01T09:00:00-0300", closed: "none", ...o }).map(([k, v]) => `${k}: ${v}`);

describe("P3: a flat list of tickets", () => {
  it("P3: the list has every ticket work order, flat; the plan record and a parent with no state file are not rows", async () => {
    expect(ids(await list())).toEqual(["ACM-9701", "ACM-9702", "ACM-9703", "ACM-9710", "ACM-9720", "ACM-9731", "ACM-9732"]);
  });

  it("P3: no row has children and every row is a ticket", async () => {
    for (const w of await list()) {
      expect(w.kind, w.id).toBe("ticket");
      expect(w.children ?? [], w.id).toEqual([]);
    }
  });

  it("P3: the tickets of a plan carry its label: the record's id and title, approved", async () => {
    const w = byId(await list());
    for (const id of ["ACM-9701", "ACM-9702", "ACM-9703"]) expect(w[id].planLabel, id).toEqual(QUOTES);
    expect(w["ACM-9702"]).toMatchObject({ status: "running", rawStatus: "implementing", pr: null });
    expect(w["ACM-9701"]).toMatchObject({ status: "done", pr: "https://github.com/example-org/app-alfa/pull/9701" });
  });

  it("P3: a ticket without a plan: own once its own plan is approved (past waiting_approval), none before", async () => {
    const w = byId(await list());
    expect(w["ACM-9710"].planLabel).toEqual({ kind: "none" }); // waiting_approval
    expect(w["ACM-9720"].planLabel).toEqual({ kind: "own" }); // v1, done
    expect(w["ACM-9731"].planLabel).toEqual({ kind: "own" }); // v1, pr_open; its old `parent:` is not read
  });

  it("AC7: a ticket whose plan has no record: missing, titled with the id, and it waits project_without_plan", async () => {
    root("missing", [["ACM-9801", ticket("ACM-9801", { plan: "P-PARTNER-PORTAL" })], ["ACM-9802", ticket("ACM-9802", { plan: "P-PARTNER-PORTAL", status: "planning" })]]);
    const w = byId(await list());
    expect(w["ACM-9801"].planLabel).toEqual({ kind: "plan", id: "P-PARTNER-PORTAL", title: "P-PARTNER-PORTAL", state: "missing" });
    expect(w["ACM-9801"].waits).toEqual({ reason: "project_without_plan" });
    expect(w["ACM-9802"].planLabel).toMatchObject({ id: "P-PARTNER-PORTAL", state: "missing" });
  });

  it("D3: a ticket whose plan record is closed: closed, with the record's title", async () => {
    root("closed", [["P-OLD", record("P-OLD", { closed: "2026-12-05T10:00:00-0300" })], ["ACM-9811", ticket("ACM-9811", { plan: "P-OLD", status: "done" })]]);
    expect(ids(await list())).toEqual(["ACM-9811"]);
    expect(byId(await list())["ACM-9811"].planLabel).toEqual({ kind: "plan", id: "P-OLD", title: "Plan P-OLD", state: "closed" });
  });

  it("AC10: paused is the time of `paused:`, null for none", async () => {
    root("paused", [["ACM-9821", ticket("ACM-9821", { paused: "2026-12-05T10:00:00-0300" })], ["ACM-9822", ticket("ACM-9822")]]);
    const w = byId(await list());
    expect(w["ACM-9821"].paused).toEqual(new Date("2026-12-05T10:00:00-03:00"));
    expect(w["ACM-9822"].paused).toBeNull();
  });
});

describe("what is a work order", () => {
  it("AC4: a CTO asks file is not a work order", async () => {
    expect((await list()).map((w) => w.id)).not.toContain("CTO-app-alfa");
  });

  it("T5: a v1 file (no kind) is a ticket work order", async () => {
    expect(byId(await list())["ACM-9720"]).toMatchObject({
      id: "ACM-9720",
      ticket: "ACM-9720", // review round: the frontmatter ticket; id is the folder name
      title: "Email: retry the failed sends",
      url: "https://linear.app/example/issue/ACM-9720/email-retry-the-failed-sends",
      status: "done", // "done (round 3)"
      rawStatus: "done",
      kind: "ticket",
      repo: "/Users/dev/www/mail-service",
      client: null,
      pr: "https://github.com/example-org/mail-service/pull/9720",
      updatedAt: new Date("2026-11-29T10:00:00-03:00"),
      asks: 0, // P8b: a v1 file has no asks
      waitsApproval: false, // P8b
      waits: null, // JIDOKA-FLUXO F1: a v1 file never waits on the list
      planLabel: { kind: "own" }, // P3
      paused: null, // P3
    });
  });

  it("AC4: `plan: none` is a ticket", async () => {
    expect(byId(await list())["ACM-9710"]).toMatchObject({ kind: "ticket", status: "planned", rawStatus: "waiting_approval" });
  });
});

describe("RF9: the client of a work order", () => {
  it("RF9: client = the account of its repo: settings.json, else the transcripts, else null", async () => {
    const w = byId(await list());
    expect(["ACM-9701", "ACM-9702", "ACM-9703"].map((id) => w[id].client)).toEqual(["claude-acme", "claude-acme", "claude-acme"]);
    expect(w["ACM-9710"].client).toBe("claude-beta"); // transcripts
    expect(w["ACM-9731"].client).toBe("claude-acme"); // transcripts (app-gama/api)
    expect(w["ACM-9720"].client).toBeNull(); // no session in mail-service
  });
});

describe("AC31: reading writes nothing", () => {
  it("AC31: listing work orders and accounts leaves every fixture file byte-identical, and adds none", async () => {
    const before = snapshot(FX);
    await list();
    await list();
    const { listAccounts, accountOfRepo } = await accounts();
    await listAccounts();
    for (const repo of ["/Users/dev/www/app-alfa", "/Users/dev/www/app-beta", "/Users/dev/www/mail-service"]) await accountOfRepo(repo);
    expect(snapshot(FX)).toEqual(before);
  });
});

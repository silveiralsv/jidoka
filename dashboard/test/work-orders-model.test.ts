// JIDOKA-ENXUTO P1 · lib/work-orders.ts: the work orders, read from the state files (sources/states readStates()).
// - `listWorkOrders(): Promise<WorkOrder[]>`, WorkOrder = { id, title, url, status: Status, rawStatus,
//   kind: "project" | "ticket", repo, client: string | null, children: WorkOrder[],
//   progress: { done, total } | null, pr, updatedAt }.
// - A CTO asks file (`type: cto`) is not a work order. `parent: none` means no parent.
// - A state whose `parent` names another work order is in that parent's `children`, never in the top-level list. A
//   parent has kind "project" and progress = children done / children total. A `parent` id without a state file of
//   its own gives a synthesized parent: title = the id; status done only when every child is done, else the most
//   active child status in the order blocked, running, pr_open, planned, todo.
// - A v1 file (no `kind`) is a single ticket work order (plan T5).
// - `client` = accounts.accountOfRepo(repo).
// The modules are loaded per test, so each test fails on its own until its module exists. Tests are named after the
// goal's criteria; "T5" is the plan's edge case for v1 files.
//
// Fixtures (fixtures/enxuto/workflows; HOME is /Users/dev; settings.json says app-alfa is claude-acme):
// - ACM-9700 v2 parent, running, app-alfa. Children ACM-9701 done, ACM-9702 implementing, ACM-9703 ready.
// - ACM-9710 v2 single, waiting_approval, app-beta (claude-beta by its transcripts), `parent: none`.
// - ACM-9720 v1, `done (round 3)`, ~/www/mail-service (no sessions anywhere), no parent.
// - ACM-9731 v1 pr_open and ACM-9732 v1 blocked, both `parent: P-ACM-9730` (no state file), app-gama (claude-acme).
// - CTO-app-alfa a CTO asks file; notes/ a folder without a state.md; settings.json.
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FIXTURES, snapshot } from "./helpers";

const workOrders = () => import("../lib/work-orders");
const accounts = () => import("../lib/accounts");

type WorkOrder = {
  id: string;
  ticket: string;
  title: string | null;
  url: string | null;
  status: string;
  rawStatus: string;
  kind: "project" | "ticket";
  repo: string | null;
  client: string | null;
  children: WorkOrder[];
  progress: { done: number; total: number } | null;
  pr: string | null;
  updatedAt: Date | null;
  asks: number; // P8b: open asks of its own state
  waitsApproval: boolean; // P8b: raw status waiting_approval
};

const FX = `${FIXTURES}enxuto`;
const ROOT = `${FX}/workflows`;
const HOMES = `${FX}/homes`;
const tmp = mkdtempSync(join(tmpdir(), "enxuto-work-orders-"));

const list = async () => (await (await workOrders()).listWorkOrders()) as WorkOrder[];
const ids = (l: WorkOrder[]) => l.map((w) => w.id).sort();
const byId = (l: WorkOrder[]) => Object.fromEntries(l.map((w) => [w.id, w]));
const all = (l: WorkOrder[]): WorkOrder[] => l.flatMap((w) => [w, ...all(w.children)]);

beforeEach(() => {
  vi.stubEnv("HOME", "/Users/dev");
  vi.stubEnv("JIDOKA_WORKFLOWS", ROOT);
  vi.stubEnv("JIDOKA_CLAUDE_HOMES", `${HOMES}/claude,${HOMES}/claude-acme,${HOMES}/claude-beta`);
});
afterEach(() => vi.unstubAllEnvs());
afterAll(() => rmSync(tmp, { recursive: true, force: true }));

describe("AC4: a parent and its children", () => {
  it("AC4: the top-level list has the parents and the single tickets, and no child", async () => {
    expect(ids(await list())).toEqual(["ACM-9700", "ACM-9710", "ACM-9720", "P-ACM-9730"]);
  });

  it("AC4: children listed outside their parent = 0", async () => {
    const top = new Set(ids(await list()));
    const children = all(await list()).flatMap((w) => w.children.map((c) => c.id));
    expect(children.sort()).toEqual(["ACM-9701", "ACM-9702", "ACM-9703", "ACM-9731", "ACM-9732"]);
    expect(children.filter((c) => top.has(c))).toEqual([]);
  });

  it("AC4: a parent with its own state file is a project with its children and 'n of m tickets'", async () => {
    const p = byId(await list())["ACM-9700"];
    expect(p).toMatchObject({
      kind: "project",
      title: "Quotes: move the carrier lines to the new layout",
      url: "https://linear.app/example/project/quotes-move-the-carrier-lines-0a1b2c3d4e5f",
      status: "running",
      rawStatus: "running",
      repo: "/Users/dev/www/app-alfa",
      progress: { done: 1, total: 3 },
    });
    expect(p.children.map((c) => [c.id, c.kind, c.status, c.rawStatus]).sort()).toEqual([
      ["ACM-9701", "ticket", "done", "done"],
      ["ACM-9702", "ticket", "running", "implementing"],
      ["ACM-9703", "ticket", "planned", "ready"],
    ]);
    expect(byId(p.children)["ACM-9701"]).toMatchObject({ pr: "https://github.com/example-org/app-alfa/pull/9701", children: [], progress: null });
  });

  it("AC4: a parent id without a state file gives a synthesized parent, titled with the id", async () => {
    const p = byId(await list())["P-ACM-9730"];
    expect(p).toMatchObject({ kind: "project", title: "P-ACM-9730", status: "blocked", progress: { done: 0, total: 2 } });
    expect(p.children.map((c) => [c.id, c.kind, c.status]).sort()).toEqual([
      ["ACM-9731", "ticket", "pr_open"],
      ["ACM-9732", "ticket", "blocked"],
    ]);
  });

  // A synthesized parent's status, from its children's raw statuses.
  it.each([
    [["done", "done"], "done"],
    [["done", "cancelled"], "done"],
    [["done", "implementing", "blocked"], "blocked"],
    [["failed", "ready"], "blocked"],
    [["done", "pr_open", "implementing"], "running"],
    [["pr_open", "ready", "queued"], "pr_open"],
    [["ready", "queued", "done"], "planned"],
    [["queued", "done"], "todo"],
  ])("AC4: children %j make a synthesized parent %s", async (statuses, expected) => {
    const root = join(tmp, `derive-${statuses.join("-")}`);
    statuses.forEach((s, i) => {
      const ticket = `ACM-98${String(i + 1).padStart(2, "0")}`;
      mkdirSync(join(root, ticket), { recursive: true });
      const fm = [`ticket: ${ticket}`, "kind: work_order", "shape: child", "parent: P-ACM-9800", "repo: /Users/dev/www/app-gama", `status: ${s}`];
      writeFileSync(join(root, ticket, "state.md"), `---\n${fm.join("\n")}\n---\n`);
    });
    vi.stubEnv("JIDOKA_WORKFLOWS", root);
    const l = await list();
    expect(ids(l)).toEqual(["P-ACM-9800"]);
    expect(l[0]).toMatchObject({ kind: "project", status: expected });
    expect(l[0].children).toHaveLength(statuses.length);
    expect(l[0].progress?.total).toBe(statuses.length);
  });
});

describe("what is a work order", () => {
  it("AC4: a CTO asks file is not a work order, at the top level or as a child", async () => {
    expect(all(await list()).map((w) => w.id)).not.toContain("CTO-app-alfa");
  });

  it("T5: a v1 file (no kind) is a single ticket work order", async () => {
    expect(byId(await list())["ACM-9720"]).toEqual({
      id: "ACM-9720",
      ticket: "ACM-9720", // review round: the frontmatter ticket; id is the folder name
      title: "Email: retry the failed sends",
      url: "https://linear.app/example/issue/ACM-9720/email-retry-the-failed-sends",
      status: "done", // "done (round 3)"
      rawStatus: "done",
      kind: "ticket",
      repo: "/Users/dev/www/mail-service",
      client: null,
      children: [],
      progress: null,
      pr: "https://github.com/example-org/mail-service/pull/9720",
      updatedAt: new Date("2026-11-29T10:00:00-03:00"),
      asks: 0, // P8b: a v1 file has no asks
      waitsApproval: false, // P8b
      waits: null, // JIDOKA-FLUXO F1: a v1 file never waits on the list
    });
  });

  it("AC4: `parent: none` is a single ticket at the top level", async () => {
    expect(byId(await list())["ACM-9710"]).toMatchObject({ kind: "ticket", status: "planned", rawStatus: "waiting_approval", children: [], progress: null });
  });
});

describe("RF9: the client of a work order", () => {
  it("RF9: client = the account of its repo: settings.json, else the transcripts, else null", async () => {
    const w = byId(all(await list()));
    expect(w["ACM-9700"].client).toBe("claude-acme"); // settings.json (the transcripts say claude)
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

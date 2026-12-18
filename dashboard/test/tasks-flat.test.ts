// PLANO-SEM-PAI P3 · the flat Tasks list at the lib level (the pages are checked by the runtime verifier).
// Contracts fixed here (lib/task-view.ts, pure, client-safe; names the plan left open):
// - `displayStatus(task): "paused" | "queued" | "project_without_plan" | TaskStatus`: `paused` wins over everything;
//   a work order whose raw status is `ready` is "queued" (never "planning"), or "project_without_plan" when it waits for
//   that reason; any other task shows its TaskStatus.
// - `rowAction(task): "pause" | "stop" | "resume" | "plan_only" | null`: resume for a paused work order; plan_only for
//   a ready one waiting project_without_plan; pause for a ready one; stop for live work (running, testing,
//   implementing, verifying, publishing, pr_open, blocked); null for done, cancelled, the planning statuses
//   (planning, designing, waiting_approval) and a task with no work order.
// - `planFilters(tasks): { id: string; title: string | null; total: number; done: number; missing: boolean }[]`:
//   "all" first (title null), one per plan id present in a `planLabel` of kind "plan" (title: the label's, total: its
//   tasks, done: those with status done, missing: the label's state is "missing"), and "none" (title null: the tasks
//   whose label is own or none). The plan filters' totals plus "none" add up to "all" (AC13).
// - `filterByPlan(tasks, id)`: "all" -> every task; "none" -> labels own and none; a plan id -> its tasks.
// - `missingPlans(tasks): { id: string; title: string | null; waiting: number }[]`: each plan id whose label state is
//   "missing", with how many tasks carry it (AC7: 1 project, 2 tickets).
// - `byPriority(tasks)`: a new array by tracker priority (1 first, null last), then age (oldest `updatedAt` first).
// Then listTasks with a small world: the labels, the filters and the notice add up (AC7, AC13), and a ready ticket's
// asks without a live Lead are an explicit no_session (pinned; never routed silently).
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { realTmp } from "./runner-fixtures";

type Label = { kind: "own" } | { kind: "none" } | { kind: "plan"; id: string; title: string | null; state: "approved" | "missing" | "closed" };
type T = {
  id: string;
  status: string;
  workOrder: string | null;
  planLabel: Label;
  paused: Date | null;
  priority: number | null;
  waits: { reason: string } | null;
  updatedAt: Date | null;
  second: { kind: "tracker"; state: string | null } | { kind: "work_order"; raw: string; pr: null; asks: number; score: number | null };
};
type View = {
  displayStatus: (t: T) => string;
  rowAction: (t: T) => string | null;
  planFilters: (ts: T[]) => { id: string; title: string | null; total: number; done: number; missing: boolean }[];
  filterByPlan: (ts: T[], id: string) => T[];
  missingPlans: (ts: T[]) => { id: string; title: string | null; waiting: number }[];
  byPriority: (ts: T[]) => T[];
};
const view = async () => (await import("../lib/task-view")) as unknown as View;

const d = (h: number) => new Date(Date.UTC(2026, 11, 1, h));
const ENCERRAR: Label = { kind: "plan", id: "P-ENCERRAR-API-V1", title: "Encerrar API v1", state: "approved" };
const PORTAL: Label = { kind: "plan", id: "P-PARTNER-PORTAL", title: "P-PARTNER-PORTAL", state: "missing" };
// A task with a work order in raw status `raw`; a tracker-only one with raw null.
const task = (id: string, raw: string | null, o: Partial<T> = {}): T => ({
  id,
  status: raw === null ? "todo" : raw === "done" ? "done" : raw === "ready" ? "queued" : raw === "planning" || raw === "waiting_approval" ? "planning" : raw === "pr_open" ? "in_review" : "in_progress",
  workOrder: raw === null ? null : id,
  planLabel: raw === null ? { kind: "none" } : { kind: "own" },
  paused: null,
  priority: null,
  waits: null,
  updatedAt: d(1),
  second: raw === null ? { kind: "tracker", state: "Todo" } : { kind: "work_order", raw, pr: null, asks: 0, score: null },
  ...o,
});

describe("displayStatus: what the Status column says", () => {
  it("AC10: paused wins over every status", async () => {
    const { displayStatus } = await view();
    for (const raw of ["ready", "implementing", "pr_open", "blocked"]) expect(displayStatus(task("ACM-7106", raw, { paused: d(2) })), raw).toBe("paused");
  });

  it("P3: a ready ticket is queued, never planning; a dependency wait is still queued", async () => {
    const { displayStatus } = await view();
    expect(displayStatus(task("ACM-7104", "ready"))).toBe("queued");
    expect(displayStatus(task("ACM-7107", "ready", { waits: { reason: "dependency" } }))).toBe("queued");
  });

  it("AC7: a ready ticket waiting project_without_plan says so", async () => {
    const { displayStatus } = await view();
    expect(displayStatus(task("ACM-7131", "ready", { planLabel: PORTAL, waits: { reason: "project_without_plan" } }))).toBe("project_without_plan");
  });

  it("P3: any other task shows its TaskStatus", async () => {
    const { displayStatus } = await view();
    expect(displayStatus(task("ACM-7103", "implementing"))).toBe("in_progress");
    expect(displayStatus(task("ACM-7120", "pr_open"))).toBe("in_review");
    expect(displayStatus(task("ACM-7122", "waiting_approval"))).toBe("planning");
    expect(displayStatus(task("ACM-7140", null))).toBe("todo");
  });
});

describe("rowAction: the one button of a row", () => {
  it.each<[string, T, string | null]>([
    ["a ready ticket: pause", task("ACM-7104", "ready"), "pause"],
    ["a ready ticket waiting on a dependency: pause", task("ACM-7107", "ready", { waits: { reason: "dependency" } }), "pause"],
    ["running: stop", task("ACM-7103", "running"), "stop"],
    ["testing: stop", task("ACM-7108", "testing"), "stop"],
    ["implementing: stop", task("ACM-7109", "implementing"), "stop"],
    ["verifying: stop", task("ACM-7110", "verifying"), "stop"],
    ["publishing: stop", task("ACM-7111", "publishing"), "stop"],
    ["pr_open: stop", task("ACM-7120", "pr_open"), "stop"],
    ["blocked: stop", task("ACM-7112", "blocked"), "stop"],
    ["a paused ready ticket: resume", task("ACM-7106", "ready", { paused: d(2) }), "resume"],
    ["a stopped ticket (paused, still implementing): resume", task("ACM-7113", "implementing", { paused: d(2) }), "resume"],
    ["waiting project_without_plan: plan_only", task("ACM-7131", "ready", { planLabel: PORTAL, waits: { reason: "project_without_plan" } }), "plan_only"],
    ["planning: none", task("ACM-7114", "planning"), null],
    ["designing: none", task("ACM-7115", "designing"), null],
    ["waiting_approval: none", task("ACM-7122", "waiting_approval"), null],
    ["done: none", task("ACM-7116", "done"), null],
    ["cancelled: none", task("ACM-7117", "cancelled"), null],
    ["a tracker ticket without a work order: none", task("ACM-7140", null), null],
  ])("AC10 / AC12 / D1: %s", async (_, t, expected) => {
    expect((await view()).rowAction(t)).toBe(expected);
  });
});

// The design's list (anonymized): 2 plans with tickets, 1 project without plan with 2 tickets, loose tickets.
const LIST: T[] = [
  task("ACM-7103", "implementing", { planLabel: ENCERRAR, priority: 1, updatedAt: d(5) }),
  task("ACM-7120", "pr_open", { planLabel: { kind: "own" }, priority: 1, updatedAt: d(3) }),
  task("ACM-7104", "ready", { planLabel: ENCERRAR, priority: 2, updatedAt: d(4) }),
  task("ACM-7131", "ready", { planLabel: PORTAL, priority: 2, updatedAt: d(6), waits: { reason: "project_without_plan" } }),
  task("ACM-7106", "ready", { planLabel: ENCERRAR, priority: 2, updatedAt: d(2), paused: d(7) }),
  task("ACM-7132", "ready", { planLabel: PORTAL, priority: 3, updatedAt: d(1), waits: { reason: "project_without_plan" } }),
  task("ACM-7122", "waiting_approval", { planLabel: { kind: "none" }, priority: 3, updatedAt: d(2) }),
  task("ACM-7105", "done", { planLabel: ENCERRAR, priority: null, updatedAt: d(1) }),
  task("ACM-7140", null, { priority: null, updatedAt: d(2) }),
];

describe("planFilters, filterByPlan, missingPlans: the chips and the notice", () => {
  it("AC13: all first, one per plan id with its title and done/total, and none; the totals add up to all", async () => {
    const f = (await view()).planFilters(LIST);
    expect(f[0]).toEqual({ id: "all", title: null, total: 9, done: 1, missing: false });
    const by = Object.fromEntries(f.map((x) => [x.id, x]));
    expect(by["P-ENCERRAR-API-V1"]).toEqual({ id: "P-ENCERRAR-API-V1", title: "Encerrar API v1", total: 4, done: 1, missing: false });
    expect(by["P-PARTNER-PORTAL"]).toEqual({ id: "P-PARTNER-PORTAL", title: "P-PARTNER-PORTAL", total: 2, done: 0, missing: true });
    expect(by.none).toEqual({ id: "none", title: null, total: 3, done: 0, missing: false });
    expect(f.map((x) => x.id).sort()).toEqual(["P-ENCERRAR-API-V1", "P-PARTNER-PORTAL", "all", "none"]);
    expect(f.filter((x) => x.id !== "all").reduce((n, x) => n + x.total, 0)).toBe(f[0].total);
  });

  it("AC13: filterByPlan: all, one plan, none", async () => {
    const { filterByPlan } = await view();
    const ids = (id: string) => filterByPlan(LIST, id).map((t) => t.id).sort();
    expect(ids("all")).toHaveLength(9);
    expect(ids("P-ENCERRAR-API-V1")).toEqual(["ACM-7103", "ACM-7104", "ACM-7105", "ACM-7106"]);
    expect(ids("P-PARTNER-PORTAL")).toEqual(["ACM-7131", "ACM-7132"]);
    expect(ids("none")).toEqual(["ACM-7120", "ACM-7122", "ACM-7140"]);
    expect(ids("P-UNKNOWN")).toEqual([]);
  });

  it("AC7: the notice: 1 project without plan, 2 tickets waiting", async () => {
    expect((await view()).missingPlans(LIST)).toEqual([{ id: "P-PARTNER-PORTAL", title: "P-PARTNER-PORTAL", waiting: 2 }]);
    expect((await view()).missingPlans(LIST.filter((t) => t.planLabel.kind !== "plan" || t.planLabel.state !== "missing"))).toEqual([]);
  });

  it("D3: a closed plan is a filter of its own and not a missing plan", async () => {
    const closed: Label = { kind: "plan", id: "P-OLD", title: "Remove the old mailer", state: "closed" };
    const list = [task("ACM-7150", "done", { planLabel: closed })];
    const { planFilters, missingPlans } = await view();
    expect(planFilters(list).find((x) => x.id === "P-OLD")).toEqual({ id: "P-OLD", title: "Remove the old mailer", total: 1, done: 1, missing: false });
    expect(missingPlans(list)).toEqual([]);
  });
});

describe("byPriority: the default order", () => {
  it("P3: tracker priority first (no priority last), then the oldest first; the input is not changed", async () => {
    const before = LIST.map((t) => t.id);
    expect((await view()).byPriority(LIST).map((t) => t.id)).toEqual([
      "ACM-7120", // 1, d(3)
      "ACM-7103", // 1, d(5)
      "ACM-7106", // 2, d(2)
      "ACM-7104", // 2, d(4)
      "ACM-7131", // 2, d(6)
      "ACM-7132", // 3, d(1)
      "ACM-7122", // 3, d(2)
      "ACM-7105", // none, d(1)
      "ACM-7140", // none, d(2)
    ]);
    expect(LIST.map((t) => t.id)).toEqual(before);
  });
});

// ---------- listTasks: a small world on disk ----------

const ALFA = "/Users/dev/www/app-alfa";
let R: string;
let W: string;

function state(folder: string, f: Record<string, string>) {
  mkdirSync(join(W, folder), { recursive: true });
  const fm = { ticket: folder, title: `"Work order ${folder}"`, kind: "work_order", plan: "none", paused: "none", depends_on: "none", repo: ALFA, pr: "none", status: "ready", updated: "2026-12-08T10:00:00-0300", ...f };
  writeFileSync(join(W, folder, "state.md"), `---\n${Object.entries(fm).map(([k, v]) => `${k}: ${v}`).join("\n")}\n---\n\n## Needs you\n\n## Log\n`);
}
function record(ticket: string, title: string, closed = "none") {
  mkdirSync(join(W, ticket), { recursive: true });
  const fm = ["kind: plan", `ticket: ${ticket}`, `title: "${title}"`, `repo: ${ALFA}`, "approved: 2026-12-01T09:00:00-0300", `closed: ${closed}`];
  writeFileSync(join(W, ticket, "state.md"), `---\n${fm.join("\n")}\n---\n\n## Log\n`);
}

beforeEach(() => {
  vi.resetModules();
  R = realTmp("plano-sem-pai-tasks-");
  W = join(R, "workflows");
  mkdirSync(W, { recursive: true });
  writeFileSync(join(W, "settings.json"), JSON.stringify({ clients: { "claude-acme": { repos: [ALFA] } }, boards: { acme: { name: "Acme", accounts: ["claude-acme"] } } }));
  vi.stubEnv("HOME", join(R, "Users/dev"));
  vi.stubEnv("JIDOKA_WORKFLOWS", W);
  vi.stubEnv("JIDOKA_VAULT", join(R, "vault"));
  vi.stubEnv("JIDOKA_SECRETS", join(R, "secrets.json"));
  vi.stubEnv("JIDOKA_CLAUDE_HOMES", join(R, "Users/dev/.claude-acme"));
  vi.stubEnv("JIDOKA_DASHBOARD_OWNER", "dev@example.com");
  vi.stubEnv("JIDOKA_HC", "");
  mkdirSync(join(R, "Users/dev/.claude-acme/projects"), { recursive: true });

  record("P-ENCERRAR-API-V1", "Encerrar API v1");
  state("ACM-7103", { plan: "P-ENCERRAR-API-V1", status: "implementing" });
  state("ACM-7104", { plan: "P-ENCERRAR-API-V1", status: "ready" });
  state("ACM-7105", { plan: "P-ENCERRAR-API-V1", status: "done" });
  state("ACM-7106", { plan: "P-ENCERRAR-API-V1", status: "ready", paused: "2026-12-08T11:00:00-0300" });
  record("P-INTEGRACOES-V2", "Integracoes v2");
  state("ACM-7110", { plan: "P-INTEGRACOES-V2", status: "pr_open" });
  state("ACM-7131", { plan: "P-PARTNER-PORTAL", status: "ready" });
  state("ACM-7132", { plan: "P-PARTNER-PORTAL", status: "ready" });
  state("ACM-7120", { status: "pr_open" });
  state("ACM-7122", { status: "waiting_approval" });
  // A ready ticket with an ask and no Lead yet.
  mkdirSync(join(W, "ACM-7107"), { recursive: true });
  writeFileSync(
    join(W, "ACM-7107", "state.md"),
    `---\nticket: ACM-7107\ntitle: "Work order ACM-7107"\nkind: work_order\nplan: P-ENCERRAR-API-V1\npaused: none\ndepends_on: none\nrepo: ${ALFA}\npr: none\nstatus: ready\nupdated: 2026-12-08T10:00:00-0300\n---\n\n## Needs you\n\n- 2026-12-08T10:00:00-0300 · a1 · decision · keep the v1 route for one more week?\n\n## Log\n`,
  );
});
afterEach(() => {
  vi.unstubAllEnvs();
  rmSync(R, { recursive: true, force: true });
});

const noTrackers = { createLinear: () => ({ myTasks: async () => [] }), createShortcut: () => ({ myTasks: async () => [] }), now: () => Date.parse("2026-12-08T12:00:00-03:00") };

describe("listTasks: flat rows with their plan labels; the chips and the notice add up", () => {
  it("AC13: one row per ticket, no plan record row, every row with its label", async () => {
    const { listTasks } = await import("../lib/tasks");
    const { tasks } = await listTasks(noTrackers);
    const by = Object.fromEntries(tasks.map((t) => [t.id, t as unknown as T]));
    expect(Object.keys(by).sort()).toEqual(["ACM-7103", "ACM-7104", "ACM-7105", "ACM-7106", "ACM-7107", "ACM-7110", "ACM-7120", "ACM-7122", "ACM-7131", "ACM-7132"]);
    expect(by["ACM-7104"].planLabel).toEqual({ kind: "plan", id: "P-ENCERRAR-API-V1", title: "Encerrar API v1", state: "approved" });
    expect(by["ACM-7131"].planLabel).toEqual({ kind: "plan", id: "P-PARTNER-PORTAL", title: "P-PARTNER-PORTAL", state: "missing" });
    expect(by["ACM-7120"].planLabel).toEqual({ kind: "own" });
    expect(by["ACM-7122"].planLabel).toEqual({ kind: "none" });
    expect(by["ACM-7106"].paused).toEqual(new Date("2026-12-08T11:00:00-03:00"));
    expect(by["ACM-7104"].paused).toBeNull();
  });

  it("AC7 / AC13: filters 1 per plan + all + none, counts equal to the data; the notice says 1 project, 2 tickets", async () => {
    const { listTasks } = await import("../lib/tasks");
    const v = await view();
    const tasks = (await listTasks(noTrackers)).tasks as unknown as T[];
    const f = Object.fromEntries(v.planFilters(tasks).map((x) => [x.id, [x.done, x.total, x.missing]]));
    expect(f).toEqual({
      all: [1, 10, false],
      "P-ENCERRAR-API-V1": [1, 5, false],
      "P-INTEGRACOES-V2": [0, 1, false],
      "P-PARTNER-PORTAL": [0, 2, true],
      none: [0, 2, false],
    });
    expect(v.missingPlans(tasks)).toEqual([{ id: "P-PARTNER-PORTAL", title: "P-PARTNER-PORTAL", waiting: 2 }]);
    const status = Object.fromEntries(tasks.map((t) => [t.id, v.displayStatus(t)]));
    expect([status["ACM-7104"], status["ACM-7106"], status["ACM-7131"]]).toEqual(["queued", "paused", "project_without_plan"]);
  });

  it("QUEUED: a ready ticket is in the queued bucket, paused or not; planning and waiting_approval stay planning; the paused row still shows paused", async () => {
    const { listTasks } = await import("../lib/tasks");
    const v = await view();
    const tasks = (await listTasks(noTrackers)).tasks as unknown as T[];
    const by = Object.fromEntries(tasks.map((t) => [t.id, t]));
    expect(["ACM-7104", "ACM-7106", "ACM-7131", "ACM-7132"].map((id) => by[id].status)).toEqual(["queued", "queued", "queued", "queued"]);
    expect(by["ACM-7122"].status).toBe("planning");
    expect(v.displayStatus(by["ACM-7106"])).toBe("paused");
    const { statusCounts } = (await import("../lib/task-view")) as unknown as { statusCounts: (ts: T[]) => { counts: Record<string, number> } };
    expect(statusCounts(tasks).counts).toMatchObject({ planning: 1, queued: 5 });
  });

  it("T5: the ask of a ready ticket with no Lead yet is not routed silently: answering is the explicit error no_session", async () => {
    const calls: string[][] = [];
    const { setRunner } = await import("../lib/sources/herdr");
    setRunner(async (cmd, args) => {
      calls.push([cmd, ...args]);
      if (args[0] === "ls") return JSON.stringify({ terminals: [] });
      throw new Error(`unexpected command: ${cmd} ${args.join(" ")}`);
    });
    const { answerAsk } = await import("../lib/work-order-actions");
    expect(await answerAsk({ id: "ACM-7107", ask: "a1", text: "Keep it", headers: { host: "127.0.0.1:4400" } })).toEqual({ error: "no_session" });
    expect(calls.filter((c) => c[1] === "send")).toEqual([]);
  });
});

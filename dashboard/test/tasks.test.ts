// JIDOKA-TASKS B2 · lib/tasks.ts (new): a task = a tracker ticket assigned to the user merged with the state file of its
// work order (RF1, RF2, RF3, RF4, RF5, RF12, RNF4; AC3, AC4, AC5, AC6; plan T2, T3, T5, T6).
// Contracts fixed here (the manifest tdd-b2.md has the full text):
// - `listTasks(deps?: Partial<TaskDeps>, filter?: { board?: string | "all"; statuses?: TaskStatus[]; sources?: string[] })
//   -> Promise<{ tasks: Task[]; sources: Source[]; errors: { board: string; source: string; kind: string }[];
//   syncedAt: Date | null }>`. `deps` is merged over the defaults: TaskDeps = { createLinear(o: { token }) -> { myTasks },
//   createShortcut(o: { token }) -> { myTasks }, now: () => number }. Boards (settings.json `boards`), the board tokens
//   and workspaces (secrets `boards.<id>.<tracker>`), the state files, and the account of a repo are read from disk as
//   the dashboard reads them (lib/boards.ts, lib/secrets.ts, lib/work-orders.ts, lib/accounts.ts).
// - `Source = { id: "<tracker>:<workspace urlKey>", tracker: "linear" | "shortcut", workspace: <workspace name>,
//   board: <board id>, count }`: one per board token, in board order (listBoards) and Linear before Shortcut; count =
//   the visible tasks of that source after the board filter, before the status and source filters.
// - `Task = { id, title, url, status, source, board, account, parent: { id, title } | null, need, waits, second,
//   updatedAt, workOrder }` with `second = { kind: "tracker"; state: string | null } | { kind: "work_order"; raw: string;
//   pr: { number: number; url: string } | null; asks: number; score: number | null }`.
// - PLANO-SEM-PAI P3: the list is flat. A plan record (`kind: plan`) is never a row, even when a tracker returns its
//   ticket; no task is a project and none is nested. Task gains `planLabel` ({ kind: "plan", id, title, state:
//   "approved" | "missing" | "closed" } | { kind: "own" } | { kind: "none" }; a tracker ticket without a work order
//   takes the OPEN plan record of its parent, project or epic, else none), `paused: Date | null` and `priority: number |
//   null` (the tracker's), and loses `project`.
// - `groupTasks(tasks) -> { status, tasks, needs }[]`, `getTask(id, deps?) -> Promise<{ task, detail } | null>`
//   (detail: lib/work-orders.ts getWorkOrder(task.workOrder), null without a state file).
// Everything lives in a temp folder (HOME, the workflows root with settings.json and the state files, the Claude homes,
// the secrets file); the trackers are fakes. The module is loaded per test (vi.resetModules), so its 60 s cache starts
// empty and each test fails on its own until lib/tasks.ts exists.
import { chmodSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { realTmp } from "./runner-fixtures";

const tasksMod = () => import("../lib/tasks");

type Tracker = "linear" | "shortcut";
type TrackerState = "backlog" | "todo" | "started" | "done";
type Source = { id: string; tracker: Tracker; workspace: string; board: string; count: number };
type Task = {
  id: string;
  title: string;
  url: string | null;
  status: string;
  column: { name: string; type: TrackerState; order: number } | null;
  jidoka: { stage: string | null; end: string | null; marks: string[] } | null;
  source: string | null;
  board: string | null;
  account: string | null;
  parent: { id: string; title: string | null } | null;
  planLabel: { kind: string; id?: string; title?: string | null; state?: string };
  paused: Date | null;
  priority: number | null;
  need: { reason: string; count?: number } | null;
  waits: { reason: string; ids?: string[] } | null;
  second: { kind: "tracker"; state: string | null } | { kind: "work_order"; raw: string; pr: { number: number; url: string } | null; asks: number; score: number | null };
  updatedAt: Date | null;
  workOrder: string | null;
};
type Result = { tasks: Task[]; sources: Source[]; errors: { board: string; source: string; kind: string }[]; syncedAt: Date | null };
type Filter = { board?: string; statuses?: string[]; sources?: string[] };
type Mod = {
  listTasks: (deps?: unknown, filter?: Filter) => Promise<Result>;
  groupTasks: (tasks: Task[]) => { status: string; tasks: Task[]; needs: number }[];
  getTask: (id: string, deps?: unknown) => Promise<{ task: Task; detail: { workOrder: { id: string }; goal: { markdown: string } | null; approvable: boolean } | null } | null>;
};
const mod = async () => (await tasksMod()) as unknown as Mod;

const LIN_ACME = "test-token-aaaa1111";
const SC_ACME = "test-token-aaaa2222";
const LIN_BETA = "test-token-aaaa3333";
const TOKENS = [LIN_ACME, SC_ACME, LIN_BETA];
const T0 = Date.parse("2026-12-08T12:00:00-03:00");
const H = 3_600_000;
const DAY = 24 * H;
const at = (ms: number) => new Date(T0 + ms);
const ALFA = "/Users/dev/www/app-alfa";
const BETA = "/Users/dev/www/app-beta";

let R: string;
let W: string;

// ---------- the world on disk ----------

function writeState(folder: string, f: Record<string, string> = {}, body = "") {
  const fm = {
    ticket: folder,
    title: `Work order ${folder}`,
    url: `https://linear.app/acme/issue/${folder}/work-order`,
    type: "feature",
    kind: "work_order",
    plan: "none",
    paused: "none",
    depends_on: "none",
    repo: ALFA,
    pr: "none",
    status: "ready",
    updated: at(-DAY).toISOString(),
    ...f,
  };
  mkdirSync(join(W, folder), { recursive: true });
  const lines = Object.entries(fm).map(([k, v]) => `${k}: ${v}`);
  writeFileSync(join(W, folder, "state.md"), `---\n${lines.join("\n")}\n---\n\n## Needs you\n${body}\n## Log\n`);
}

// A plan record, as the register-plan skill writes it: no status.
function writePlanRecord(ticket: string, title: string) {
  mkdirSync(join(W, ticket), { recursive: true });
  const fm = [`kind: plan`, `ticket: ${ticket}`, `title: "${title}"`, `url: https://linear.app/acme/issue/${ticket}/plan`, `repo: ${ALFA}`, "approved: 2026-12-01T09:00:00-0300", "closed: none"];
  writeFileSync(join(W, ticket, "state.md"), `---\n${fm.join("\n")}\n---\n\n## Log\n`);
}

function writeSecrets(boards: unknown) {
  const dir = join(R, "secrets");
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const file = join(dir, "secrets.json");
  writeFileSync(file, JSON.stringify({ boards }), { mode: 0o600 });
  chmodSync(file, 0o600);
}

const SECRETS = {
  acme: {
    linear: { token: LIN_ACME, workspace: { name: "Acme", urlKey: "acme" } },
    shortcut: { token: SC_ACME, workspace: { name: "Acme Stories", urlKey: "acme-stories" } },
  },
  beta: { linear: { token: LIN_BETA, workspace: { name: "Beta", urlKey: "beta" } } },
};

function writeWorld() {
  mkdirSync(W, { recursive: true });
  writeFileSync(
    join(W, "settings.json"),
    JSON.stringify({
      clients: { "claude-acme": { repos: [ALFA] }, "claude-beta": { repos: [BETA] } },
      boards: {
        acme: { name: "Acme", accounts: ["claude-acme"] },
        beta: { name: "Beta", accounts: ["claude-beta"] },
        gama: { name: "Gama", accounts: ["claude"] },
      },
    }),
  );
  writeSecrets(SECRETS);
  for (const a of ["claude", "claude-acme", "claude-beta"]) mkdirSync(join(R, "Users/dev", `.${a}`, "projects"), { recursive: true });

  // Planned in the tracker (merged with a tracker ticket below).
  writeState("ACM-470", { status: "waiting_approval", score: "7", updated: at(-5 * H).toISOString() });
  writeFileSync(join(W, "ACM-470", "goal.md"), "---\ntitle: goal\n---\n\n# Goal of ACM-470\n");
  writeState("acm-471", { ticket: "acm-471", status: "running", updated: at(-4 * H).toISOString() });
  writeState("ACM-472-v2", { ticket: "ACM-472", status: "pr_open", pr: "https://github.com/example-org/app-alfa/pull/472", updated: at(-2 * H).toISOString() });
  writeState("ACM-490", { status: "cancelled", updated: at(-1 * H).toISOString() });
  // Only a state file: the tracker does not return them (RF12, T5).
  writeState("ACM-473", { status: "planning", updated: at(-1 * H).toISOString() }, `\n- ${at(-1 * H).toISOString()} · a1 · question · Which repo?\n`);
  writeState("ACM-474", { status: "blocked", updated: at(-3 * H).toISOString() });
  writeState("ACM-480", { status: "implementing", updated: at(-7 * H).toISOString() });
  writeState("BET-95", { repo: BETA, url: "https://linear.app/beta/issue/BET-95/work-order", status: "ready", updated: at(-1.5 * H).toISOString() });
  writeState("ACM-9800", { repo: "/Users/dev/www/mail-service", status: "running", updated: at(-8 * H).toISOString() });
  writeState("ACM-491", { status: "done", updated: at(-20 * DAY).toISOString() });
  writeState("ACM-492", { status: "done", updated: at(-2 * DAY).toISOString() });
  // Two folders, one ticket: the folder named like the ticket wins (stateByTicket).
  writeState("ACM-475", { status: "running", updated: at(-9 * H).toISOString() });
  writeState("ACM-475-old", { ticket: "ACM-475", kind: "", plan: "", paused: "", status: "done", updated: at(-30 * DAY).toISOString() });
  // A plan record (the tracker still returns its ticket ACM-414) and a ticket of it.
  writePlanRecord("ACM-414", "Billing revamp");
  writeState("ACM-415", { plan: "ACM-414", depends_on: "ACM-480", status: "ready", updated: at(-3.5 * H).toISOString() });
  // An old coordinator asks file: not a ticket.
  mkdirSync(join(W, "CTO-app-alfa"), { recursive: true });
  writeFileSync(join(W, "CTO-app-alfa", "state.md"), "---\ntype: cto\nticket: CTO-app-alfa\nstatus: idle\n---\n\n## Needs you\n");
}

// ---------- the fake trackers ----------

const NAME: Record<TrackerState, string> = { backlog: "Backlog", todo: "Todo", started: "In Progress", done: "Done" };
const lin = (identifier: string, state: TrackerState, updatedAt: Date, o: Record<string, unknown> = {}) => ({
  id: `id-${identifier}`,
  identifier,
  title: `Issue ${identifier}`,
  url: `https://linear.app/${identifier.startsWith("BET") ? "beta" : "acme"}/issue/${identifier}/issue`,
  state,
  stateName: NAME[state],
  team: identifier.split("-")[0],
  project: null,
  parent: null,
  updatedAt,
  ...o,
});
const sc = (id: number, state: TrackerState, updatedAt: Date | null, o: Record<string, unknown> = {}) => ({
  identifier: `sc-${id}`,
  title: `Story ${id}`,
  url: `https://app.shortcut.com/acme-stories/story/${id}/story-${id}`,
  state,
  stateName: state === "todo" ? "Ready for Dev" : NAME[state],
  epic: null,
  parent: null,
  updatedAt,
  ...o,
});

type Answers = Record<string, unknown[] | Error>;
function world(o: { linear?: Answers; shortcut?: Answers } = {}) {
  const linear: Answers = o.linear ?? {
    [LIN_ACME]: [
      lin("ACM-452", "todo", at(-48 * H)),
      lin("ACM-460", "backlog", at(-72 * H)),
      lin("ACM-461", "started", at(-6 * H)),
      lin("ACM-470", "todo", at(-100 * H)),
      lin("ACM-471", "started", at(-50 * H)),
      lin("ACM-472", "started", at(-30 * H), { stateName: "In Review", position: 2 }), // a started column named review: in_review
      lin("ACM-490", "todo", at(-30 * H)),
      lin("ACM-414", "todo", at(-30 * H)),
      lin("ACM-416", "todo", at(-10 * H), { parent: "ACM-414" }),
      lin("ACM-417", "backlog", at(-11 * H), { project: "Quotes redesign" }),
      lin("ACM-493", "done", at(-24 * H)),
    ],
    [LIN_BETA]: [lin("BET-10", "todo", at(-1 * H))],
  };
  const shortcut: Answers = o.shortcut ?? {
    [SC_ACME]: [sc(101, "todo", at(-20 * H)), sc(102, "backlog", at(-40 * H), { epic: "sc-epic-7" }), sc(103, "done", at(-10 * H))],
  };
  const answer = (v: unknown[] | Error | undefined) => (v instanceof Error ? Promise.reject(v) : Promise.resolve(v ?? []));
  const linearTasks = vi.fn(async (token: string, _o?: { doneSince?: Date }) => answer(linear[token]));
  const shortcutTasks = vi.fn(async (token: string, _o?: { doneSince?: Date }) => answer(shortcut[token]));
  const now = { value: T0 };
  const deps = {
    createLinear: vi.fn(({ token }: { token: string }) => ({ myTasks: (x?: { doneSince?: Date }) => linearTasks(token, x) })),
    createShortcut: vi.fn(({ token }: { token: string }) => ({ myTasks: (x?: { doneSince?: Date }) => shortcutTasks(token, x) })),
    now: vi.fn(() => now.value),
  };
  return { deps, linearTasks, shortcutTasks, now };
}

const ids = (r: Result) => r.tasks.map((t) => t.id);
const byId = (r: Result) => Object.fromEntries(r.tasks.map((t) => [t.id, t]));

beforeEach(() => {
  vi.resetModules();
  R = realTmp("tasks-b2-");
  W = join(R, "workflows");
  vi.stubEnv("HOME", join(R, "Users/dev"));
  vi.stubEnv("JIDOKA_WORKFLOWS", W);
  vi.stubEnv("JIDOKA_VAULT", join(R, "vault"));
  vi.stubEnv("JIDOKA_SECRETS", join(R, "secrets", "secrets.json"));
  vi.stubEnv("JIDOKA_CLAUDE_HOMES", ["claude", "claude-acme", "claude-beta"].map((a) => join(R, "Users/dev", `.${a}`)).join(","));
  writeWorld();
});
afterEach(() => {
  vi.unstubAllEnvs();
  rmSync(R, { recursive: true, force: true });
});

// The whole default world, in list order: status order, then the rows that need the user, then newest first.
const ALL = [
  // backlog
  "ACM-417",
  "sc-102",
  "ACM-460",
  // todo: the board's column wins, so ACM-470 (waiting_approval, needs the user) and ACM-490 (cancelled) are here
  "ACM-470",
  "ACM-490",
  "BET-10",
  "ACM-416",
  "sc-101",
  "ACM-452",
  // planning (a work order no tracker returns): ACM-473 needs the user
  "ACM-473",
  // queued (raw ready)
  "BET-95",
  "ACM-415",
  // in_progress: ACM-474 is blocked (needs the user)
  "ACM-474",
  "ACM-471",
  "ACM-461",
  "ACM-480",
  "ACM-9800",
  "ACM-475",
  // in_review: the board's review column
  "ACM-472",
  // done
  "sc-103",
  "ACM-493",
  "ACM-492",
];

describe("AC3 / AC5: the tasks of every board", () => {
  it("AC3 / AC5: every tracker ticket and every live state file is one row, in status order, then needs-you first, then newest", async () => {
    const { deps } = world();
    expect(ids(await (await mod()).listTasks(deps))).toEqual(ALL);
  });

  it("AC3: a tracker ticket without a state file: the tracker's state type, its source and board, no account, the tracker's state name on the second line", async () => {
    const { deps } = world();
    const t = byId(await (await mod()).listTasks(deps));
    expect(t["ACM-452"]).toEqual({
      id: "ACM-452",
      title: "Issue ACM-452",
      url: "https://linear.app/acme/issue/ACM-452/issue",
      status: "todo",
      column: { name: "Todo", type: "todo", order: 1e9 }, // board lifecycle: the board's column; todo columns start at 1e9
      jidoka: null, // no work order
      source: "linear:acme",
      board: "acme",
      account: null,
      parent: null,
      planLabel: { kind: "none" }, // P3: no parent, project or epic
      paused: null,
      priority: null, // the fake tracker gives none
      need: null,
      waits: null,
      second: { kind: "tracker", state: "Todo" },
      updatedAt: at(-48 * H),
      workOrder: null,
      scope: "ACM", // B3: the Linear team key (tasks-scope.test.ts)
    });
    expect(t["ACM-460"]).toMatchObject({ status: "backlog", second: { kind: "tracker", state: "Backlog" } });
    expect(t["ACM-461"]).toMatchObject({ status: "in_progress", second: { kind: "tracker", state: "In Progress" } });
    expect(t["ACM-493"]).toMatchObject({ status: "done" });
    expect(t["sc-101"]).toMatchObject({ status: "todo", source: "shortcut:acme-stories", board: "acme", second: { kind: "tracker", state: "Ready for Dev" } });
    expect(t["BET-10"]).toMatchObject({ status: "todo", source: "linear:beta", board: "beta" });
  });

  // Board lifecycle: the status is the board's column (todo), not the work order's (waiting_approval); that is `jidoka`.
  it("AC4: a tracker ticket with a state file is ONE task: the board's status, the tracker's title and link, the account of its repo, the work order on the second line, the later update", async () => {
    const { deps } = world();
    const t = byId(await (await mod()).listTasks(deps));
    expect(t["ACM-470"]).toEqual({
      id: "ACM-470",
      title: "Issue ACM-470",
      url: "https://linear.app/acme/issue/ACM-470/issue",
      status: "todo",
      column: { name: "Todo", type: "todo", order: 1e9 },
      jidoka: { stage: "review", end: null, marks: ["needs_you"] },
      source: "linear:acme",
      board: "acme",
      account: "claude-acme",
      parent: null,
      planLabel: { kind: "none" }, // P3: its own plan waits for approval
      paused: null,
      priority: null,
      need: { reason: "approve" },
      waits: null,
      second: { kind: "work_order", raw: "waiting_approval", pr: null, asks: 0, score: 7 },
      updatedAt: at(-5 * H),
      workOrder: "ACM-470",
      scope: "ACM", // B3: the Linear team key (tasks-scope.test.ts)
    });
  });

  it("AC4: the ticket matches the state file case-insensitively, by folder or by `ticket:`; the row keeps the tracker's identifier", async () => {
    const { deps } = world();
    const r = await (await mod()).listTasks(deps);
    const t = byId(r);
    expect(ids(r).filter((id) => id.toUpperCase() === "ACM-471")).toEqual(["ACM-471"]);
    expect(t["ACM-471"]).toMatchObject({ status: "in_progress", workOrder: "acm-471", account: "claude-acme", source: "linear:acme" });
    expect(ids(r).filter((id) => id.toUpperCase().startsWith("ACM-472"))).toEqual(["ACM-472"]);
    expect(t["ACM-472"]).toMatchObject({
      status: "in_review", // from its column "In Review", not from the raw pr_open
      column: { name: "In Review", type: "started", order: 2e9 + 2 },
      workOrder: "ACM-472-v2",
      second: { kind: "work_order", raw: "pr_open", pr: { number: 472, url: "https://github.com/example-org/app-alfa/pull/472" }, asks: 0, score: null },
      updatedAt: at(-2 * H),
    });
  });

  it("AC4: what needs the user comes from the work order (needOf): open asks, blocked; `waits` from its dependencies", async () => {
    const { deps } = world();
    const t = byId(await (await mod()).listTasks(deps));
    expect(t["ACM-473"]).toMatchObject({ status: "planning", need: { reason: "answer", count: 1 }, second: { kind: "work_order", raw: "planning", asks: 1 } });
    expect(t["ACM-474"]).toMatchObject({ status: "in_progress", need: { reason: "blocked" } });
    expect(t["ACM-415"]).toMatchObject({ status: "queued", need: null, waits: { reason: "dependency", ids: ["ACM-480"] } });
    expect(t["ACM-480"].need).toBeNull();
  });

  it("AC5 (RF12): a state file the tracker does not return is still a task: its board is the board of its repo's account, no source", async () => {
    const { deps } = world();
    const t = byId(await (await mod()).listTasks(deps));
    expect(t["ACM-480"]).toEqual({
      id: "ACM-480",
      title: "Work order ACM-480",
      url: "https://linear.app/acme/issue/ACM-480/work-order",
      status: "in_progress", // no tracker has it: the raw status decides
      column: null,
      jidoka: { stage: "execute", end: null, marks: [] },
      source: null,
      board: "acme",
      account: "claude-acme",
      parent: null,
      planLabel: { kind: "own" }, // P3: its own plan is approved
      paused: null,
      priority: null,
      need: null,
      waits: null,
      second: { kind: "work_order", raw: "implementing", pr: null, asks: 0, score: null },
      updatedAt: at(-7 * H),
      workOrder: "ACM-480",
      scope: null, // B3: the trackers did not return it (tasks-scope.test.ts)
    });
    expect(t["BET-95"]).toMatchObject({ status: "queued", source: null, board: "beta", account: "claude-beta", workOrder: "BET-95" });
  });

  it("AC5: a state file whose repo has no account: board and account null", async () => {
    const { deps } = world();
    expect(byId(await (await mod()).listTasks(deps))["ACM-9800"]).toMatchObject({ status: "in_progress", board: null, account: null, source: null });
  });

  it("AC5: every work order of the state files is a row or hidden on purpose: none is lost", async () => {
    const { deps } = world({ linear: {}, shortcut: {} });
    const r = await (await mod()).listTasks(deps);
    const rows = new Set(r.tasks.map((t) => t.workOrder));
    // ACM-490 cancelled, ACM-491 done 20 days ago, ACM-475-old the second
    // folder of ACM-475, CTO-app-alfa not a ticket, ACM-414 a plan record.
    expect([...rows].sort()).toEqual(["ACM-415", "ACM-470", "ACM-473", "ACM-474", "ACM-475", "ACM-480", "ACM-492", "ACM-9800", "ACM-472-v2", "BET-95", "acm-471"].sort());
  });

  it("AC5: two folders with one ticket are one row, on the folder named like the ticket", async () => {
    const { deps } = world();
    const r = await (await mod()).listTasks(deps);
    expect(ids(r).filter((id) => id.startsWith("ACM-475"))).toEqual(["ACM-475"]);
    expect(byId(r)["ACM-475"]).toMatchObject({ workOrder: "ACM-475", status: "in_progress" });
  });

  it("AC5: an old coordinator asks file (type: cto) is not a task", async () => {
    const { deps } = world();
    expect(ids(await (await mod()).listTasks(deps)).some((id) => /CTO/i.test(id))).toBe(false);
  });

  it("T5: a ticket seen through two boards' tokens is one task, on the first board (board order)", async () => {
    const { deps } = world({
      linear: { [LIN_ACME]: [lin("ACM-452", "todo", at(-48 * H))], [LIN_BETA]: [lin("BET-10", "todo", at(-1 * H)), lin("ACM-452", "started", at(-2 * H))] },
      shortcut: {},
    });
    const r = await (await mod()).listTasks(deps);
    expect(ids(r).filter((id) => id === "ACM-452")).toHaveLength(1);
    expect(byId(r)["ACM-452"]).toMatchObject({ source: "linear:acme", board: "acme", status: "todo" });
    expect(r.sources.find((s) => s.id === "linear:beta")?.count).toBe(1);
  });
});

describe("board lifecycle: `column` and `jidoka` of a task", () => {
  it("column: the tracker's state name and type; order = the type's rank (backlog, todo, started, done) * 1e9 + the state's position", async () => {
    const { deps } = world({
      linear: {
        [LIN_ACME]: [
          lin("ACM-460", "backlog", at(-H), { position: 4 }),
          lin("ACM-452", "todo", at(-H)), // no position: 0
          lin("ACM-461", "started", at(-H), { position: 1 }),
          lin("ACM-472", "started", at(-H), { stateName: "In Review", position: 2 }),
          lin("ACM-493", "done", at(-H), { position: 7 }),
        ],
      },
      shortcut: { [SC_ACME]: [sc(101, "todo", at(-H), { position: 1 })] },
    });
    const t = byId(await (await mod()).listTasks(deps));
    expect(t["ACM-460"].column).toEqual({ name: "Backlog", type: "backlog", order: 4 });
    expect(t["ACM-452"].column).toEqual({ name: "Todo", type: "todo", order: 1e9 });
    expect(t["ACM-461"].column).toEqual({ name: "In Progress", type: "started", order: 2e9 + 1 });
    expect(t["ACM-472"].column).toEqual({ name: "In Review", type: "started", order: 2e9 + 2 });
    expect(t["ACM-493"].column).toEqual({ name: "Done", type: "done", order: 3e9 + 7 });
    expect(t["sc-101"].column).toEqual({ name: "Ready for Dev", type: "todo", order: 1e9 + 1 });
  });

  it("column: null for a work order no tracker returns, and for a ticket whose state has no name", async () => {
    const { deps } = world({ linear: {}, shortcut: { [SC_ACME]: [sc(101, "started", at(-H), { stateName: null })] } });
    const t = byId(await (await mod()).listTasks(deps));
    expect(t["ACM-480"].column).toBeNull();
    expect(t["sc-101"]).toMatchObject({ status: "in_progress", column: null });
  });

  it("jidoka: null without a work order; with one, the stage and marks of its raw status, whatever the board's column", async () => {
    const { deps } = world();
    const t = byId(await (await mod()).listTasks(deps));
    expect(t["ACM-452"].jidoka).toBeNull();
    expect(t["sc-101"].jidoka).toBeNull();
    // On the board (the column is the status) ...
    expect(t["ACM-470"]).toMatchObject({ status: "todo", jidoka: { stage: "review", end: null, marks: ["needs_you"] } }); // waiting_approval
    expect(t["ACM-471"]).toMatchObject({ status: "in_progress", jidoka: { stage: "execute", end: null, marks: [] } }); // running
    expect(t["ACM-472"]).toMatchObject({ status: "in_review", jidoka: { stage: "pr", end: null, marks: [] } }); // pr_open
    expect(t["ACM-490"]).toMatchObject({ status: "todo", jidoka: { stage: null, end: "closed", marks: [] } }); // cancelled
    // ... and with no ticket in a tracker (the raw status is the status).
    expect(t["ACM-473"]).toMatchObject({ status: "planning", jidoka: { stage: "plan", end: null, marks: ["needs_you"] } }); // an open ask
    expect(t["ACM-474"]).toMatchObject({ status: "in_progress", jidoka: { stage: "execute", end: null, marks: ["needs_you"] } }); // blocked
    expect(t["BET-95"]).toMatchObject({ status: "queued", jidoka: { stage: "execute", end: null, marks: ["queued"] } }); // ready
    expect(t["ACM-492"]).toMatchObject({ status: "done", jidoka: { stage: null, end: "delivered", marks: [] } });
  });

  it("jidoka: a paused work order is marked paused; a done one on an open column keeps its end and no marks", async () => {
    writeState("ACM-452", { status: "ready", paused: at(-H).toISOString() });
    writeState("ACM-461", { status: "done", pr: "https://github.com/example-org/app-alfa/pull/461" });
    const { deps } = world();
    const t = byId(await (await mod()).listTasks(deps));
    expect(t["ACM-452"]).toMatchObject({ status: "todo", jidoka: { stage: "execute", end: null, marks: ["queued", "paused"] } });
    expect(t["ACM-461"]).toMatchObject({ status: "in_progress", need: null, jidoka: { stage: null, end: "delivered", marks: [] } });
  });
});

describe("P3 (RF10): a flat list; the plan is a label", () => {
  it("AC13: a plan record is never a row, even when a tracker returns its ticket; no task is a project", async () => {
    const { deps } = world();
    const r = await (await mod()).listTasks(deps);
    expect(ids(r)).not.toContain("ACM-414");
    for (const t of r.tasks) expect((t as unknown as { project?: unknown }).project ?? null, t.id).toBeNull();
  });

  it("AC13: a ticket of the plan (work order) and a tracker ticket whose parent issue is the plan carry its label", async () => {
    const { deps } = world();
    const t = byId(await (await mod()).listTasks(deps));
    const label = { kind: "plan", id: "ACM-414", title: "Billing revamp", state: "approved" };
    expect(t["ACM-415"]).toMatchObject({ status: "queued", planLabel: label, waits: { reason: "dependency", ids: ["ACM-480"] } });
    expect(t["ACM-416"]).toMatchObject({ status: "todo", planLabel: label });
  });

  it("P3: a tracker ticket whose project has no plan record has no plan label (none) until it is a work order", async () => {
    const { deps } = world();
    const t = byId(await (await mod()).listTasks(deps));
    expect(t["ACM-417"].planLabel).toEqual({ kind: "none" });
    expect(t["sc-102"].planLabel).toEqual({ kind: "none" });
  });

  it("RF3: a tracker ticket's parent issue gives its parent (title from the parent's state file)", async () => {
    const { deps } = world();
    expect(byId(await (await mod()).listTasks(deps))["ACM-416"].parent).toEqual({ id: "ACM-414", title: "Billing revamp" });
  });

  it("RF3: a Linear project gives the parent P-<PROJECT> with the project's name; a Shortcut epic sc-epic-<id> with title null when unknown", async () => {
    const { deps } = world();
    const t = byId(await (await mod()).listTasks(deps));
    expect(t["ACM-417"].parent).toEqual({ id: "P-QUOTES-REDESIGN", title: "Quotes redesign" });
    expect(t["sc-102"].parent).toEqual({ id: "sc-epic-7", title: null });
  });
});

describe("RF3: hidden tasks", () => {
  // Board lifecycle: the board wins. A cancelled work order hides its task only when no tracker returns its ticket.
  it("RF3: a cancelled state file whose ticket the tracker still has open shows by its board column; without the ticket it is hidden", async () => {
    const { deps } = world();
    expect(byId(await (await mod()).listTasks(deps))["ACM-490"]).toMatchObject({
      status: "todo",
      column: { name: "Todo", type: "todo" },
      jidoka: { stage: null, end: "closed", marks: [] },
      second: { kind: "work_order", raw: "cancelled" },
      workOrder: "ACM-490",
    });
    vi.resetModules(); // a new 60 s cache
    const alone = world({ linear: {}, shortcut: {} });
    expect(ids(await (await mod()).listTasks(alone.deps))).not.toContain("ACM-490");
  });

  it("RF3: a done task updated more than 14 days ago is hidden; one of 2 days stays", async () => {
    const { deps } = world();
    const r = ids(await (await mod()).listTasks(deps));
    expect(r).not.toContain("ACM-491");
    expect(r).toContain("ACM-492");
  });

  it("RF3: a done state file older than 14 days whose tracker ticket is done and recent stays (the later update counts)", async () => {
    const { deps } = world({ linear: { [LIN_ACME]: [lin("ACM-491", "done", at(-2 * DAY))] }, shortcut: {} });
    expect(byId(await (await mod()).listTasks(deps))["ACM-491"]).toMatchObject({ status: "done", updatedAt: at(-2 * DAY), workOrder: "ACM-491" });
  });

  it("RF3: every tracker is asked for the done ones of the last 14 days (doneSince = now - 14 days)", async () => {
    const { deps, linearTasks, shortcutTasks } = world();
    await (await mod()).listTasks(deps);
    const since = new Date(T0 - 14 * DAY);
    expect(linearTasks).toHaveBeenCalledWith(LIN_ACME, { doneSince: since });
    expect(linearTasks).toHaveBeenCalledWith(LIN_BETA, { doneSince: since });
    expect(shortcutTasks).toHaveBeenCalledWith(SC_ACME, { doneSince: since });
  });
});

describe("AC6 (RF4): sources and filters", () => {
  it("AC6: one source per board token, in board order and Linear before Shortcut, with its workspace name, board and count", async () => {
    const { deps } = world();
    expect((await (await mod()).listTasks(deps)).sources).toEqual([
      { id: "linear:acme", tracker: "linear", workspace: "Acme", board: "acme", count: 10 }, // ACM-414 is a plan record; ACM-490 (cancelled) shows by its column
      { id: "shortcut:acme-stories", tracker: "shortcut", workspace: "Acme Stories", board: "acme", count: 3 },
      { id: "linear:beta", tracker: "linear", workspace: "Beta", board: "beta", count: 1 },
    ]);
  });

  it("AC6: 2 statuses and 1 source: only those tasks; the source counts do not change with the filter", async () => {
    const { deps } = world();
    const m = await mod();
    const all = await m.listTasks(deps);
    const r = await m.listTasks(deps, { statuses: ["todo", "in_review"], sources: ["linear:acme"] });
    // P3: ACM-416 (todo, a ticket of the plan ACM-414) is a row of its own.
    expect(ids(r)).toEqual(["ACM-470", "ACM-490", "ACM-416", "ACM-452", "ACM-472"]);
    expect(r.sources).toEqual(all.sources);
  });

  it("AC6: several sources are any-of; state-file-only tasks have no source and are left out by a source filter", async () => {
    const { deps } = world();
    expect(ids(await (await mod()).listTasks(deps, { sources: ["linear:beta", "shortcut:acme-stories"] }))).toEqual(["sc-102", "BET-10", "sc-101", "sc-103"]);
  });

  it("AC6: several statuses are any-of; an empty list is every status", async () => {
    const { deps } = world();
    const m = await mod();
    expect(ids(await m.listTasks(deps, { statuses: ["done"] }))).toEqual(["sc-103", "ACM-493", "ACM-492"]);
    expect(ids(await m.listTasks(deps, { statuses: ["backlog", "in_review"] }))).toEqual(["ACM-417", "sc-102", "ACM-460", "ACM-472"]);
    expect(ids(await m.listTasks(deps, { statuses: [], sources: [] }))).toEqual(ALL);
  });

  it("AC6: the board filter keeps that board's tasks and lists only its sources; board all is no filter", async () => {
    const { deps } = world();
    const m = await mod();
    const beta = await m.listTasks(deps, { board: "beta" });
    expect(ids(beta)).toEqual(["BET-10", "BET-95"]);
    expect(beta.sources).toEqual([{ id: "linear:beta", tracker: "linear", workspace: "Beta", board: "beta", count: 1 }]);
    expect(ids(await m.listTasks(deps, { board: "all" }))).toEqual(ALL);
  });

  it("AC6: board, statuses and sources are AND-ed", async () => {
    const { deps } = world();
    const m = await mod();
    expect(ids(await m.listTasks(deps, { board: "acme", statuses: ["todo", "planning"], sources: ["shortcut:acme-stories"] }))).toEqual(["sc-101"]);
    expect(ids(await m.listTasks(deps, { board: "beta", sources: ["linear:acme"] }))).toEqual([]);
  });

  it("AC6: a board without a token has no source; with no source at all, the state files still give their tasks and syncedAt is null", async () => {
    writeSecrets({});
    const { deps, linearTasks, shortcutTasks } = world();
    const r = await (await mod()).listTasks(deps);
    expect(r.sources).toEqual([]);
    expect(r.errors).toEqual([]);
    expect(r.syncedAt).toBeNull();
    expect(linearTasks).not.toHaveBeenCalled();
    expect(shortcutTasks).not.toHaveBeenCalled();
    // Without a tracker ticket the id is the state file's `ticket:` (its folder when it has none).
    expect(ids(r)).toEqual(["ACM-473", "ACM-470", "BET-95", "ACM-415", "ACM-474", "acm-471", "ACM-480", "ACM-9800", "ACM-475", "ACM-472", "ACM-492"]);
  });
});

describe("RNF4 / T5: sync cost and failures", () => {
  it("RNF4: a tracker answer is kept 60 s per source: a second call within 60 s asks no tracker, at 60 s it asks again", async () => {
    const { deps, linearTasks, shortcutTasks, now } = world();
    const m = await mod();
    await m.listTasks(deps);
    expect(linearTasks).toHaveBeenCalledTimes(2);
    expect(shortcutTasks).toHaveBeenCalledTimes(1);
    now.value = T0 + 30_000;
    await m.listTasks(deps, { board: "beta" });
    expect(linearTasks).toHaveBeenCalledTimes(2);
    expect(shortcutTasks).toHaveBeenCalledTimes(1);
    now.value = T0 + 60_000;
    await m.listTasks(deps);
    expect(linearTasks).toHaveBeenCalledTimes(4);
    expect(shortcutTasks).toHaveBeenCalledTimes(2);
  });

  it("RNF4: concurrent calls share one request per source", async () => {
    const { deps, linearTasks, shortcutTasks } = world();
    const m = await mod();
    await Promise.all([m.listTasks(deps), m.listTasks(deps), m.listTasks(deps, { board: "acme" })]);
    expect(linearTasks).toHaveBeenCalledTimes(2);
    expect(shortcutTasks).toHaveBeenCalledTimes(1);
  });

  it("RNF4: syncedAt is when the answers in use were asked: kept with the cache, new after 60 s", async () => {
    const { deps, now } = world();
    const m = await mod();
    expect((await m.listTasks(deps)).syncedAt).toEqual(new Date(T0));
    now.value = T0 + 30_000;
    expect((await m.listTasks(deps)).syncedAt).toEqual(new Date(T0));
    now.value = T0 + 61_000;
    expect((await m.listTasks(deps)).syncedAt).toEqual(new Date(T0 + 61_000));
  });

  it("RNF4: the state files are read on every call: a work order planned meanwhile shows at once, the tracker not asked again", async () => {
    const { deps, linearTasks, now } = world();
    const m = await mod();
    expect(byId(await m.listTasks(deps))["ACM-452"].status).toBe("todo");
    writeState("ACM-452", { status: "planning", updated: at(-1000).toISOString() });
    now.value = T0 + 10_000;
    const t = byId(await m.listTasks(deps))["ACM-452"];
    // Board lifecycle: the status stays the board's column; the new work order shows as the jidoka stage.
    expect(t).toMatchObject({ status: "todo", jidoka: { stage: "plan", end: null, marks: [] }, workOrder: "ACM-452", account: "claude-acme", source: "linear:acme" });
    expect(linearTasks).toHaveBeenCalledTimes(2);
  });

  it("T5: a failed source is one line in errors (board, source, kind; no message, no token); the other sources and the state-file tasks still come", async () => {
    const { LinearError } = await import("../lib/linear");
    const { deps } = world({
      linear: { [LIN_ACME]: new LinearError("auth", `Linear: bad key ${LIN_ACME}`), [LIN_BETA]: [lin("BET-10", "todo", at(-1 * H))] },
    });
    const r = await (await mod()).listTasks(deps);
    expect(r.errors).toEqual([{ board: "acme", source: "linear:acme", kind: "auth" }]);
    const t = byId(r);
    expect(t["BET-10"]).toBeDefined();
    expect(t["sc-101"]).toBeDefined();
    expect(t["ACM-480"]).toMatchObject({ board: "acme", source: null });
    // ACM-470 has a state file: it stays, without its tracker ticket.
    expect(t["ACM-470"]).toMatchObject({ status: "planning", source: null, board: "acme", title: "Work order ACM-470", workOrder: "ACM-470" });
    expect(t["ACM-452"]).toBeUndefined();
    expect(r.sources.find((s) => s.id === "linear:acme")?.count).toBe(0);
    const text = JSON.stringify(r);
    for (const token of TOKENS) expect(text).not.toContain(token);
  });

  it("T5: a Shortcut error gives its kind; an error that is not a tracker error is `unavailable`", async () => {
    const { ShortcutError } = await import("../lib/shortcut");
    const { deps } = world({ linear: { [LIN_ACME]: new Error(`socket closed ${LIN_ACME}`) }, shortcut: { [SC_ACME]: new ShortcutError("rate_limited", "Shortcut: HTTP 429") } });
    const r = await (await mod()).listTasks(deps);
    expect(r.errors).toEqual([
      { board: "acme", source: "linear:acme", kind: "unavailable" },
      { board: "acme", source: "shortcut:acme-stories", kind: "rate_limited" },
    ]);
    expect(JSON.stringify(r)).not.toContain(LIN_ACME);
  });

  it("RNF4: a failed answer is not kept: the next call asks that source again, the others stay cached", async () => {
    const { LinearError } = await import("../lib/linear");
    const { deps, linearTasks, shortcutTasks, now } = world({ linear: { [LIN_ACME]: new LinearError("rate_limited", "Linear: slow down"), [LIN_BETA]: [] } });
    const m = await mod();
    await m.listTasks(deps);
    now.value = T0 + 5_000;
    await m.listTasks(deps);
    expect(linearTasks.mock.calls.filter(([token]) => token === LIN_ACME)).toHaveLength(2);
    expect(linearTasks.mock.calls.filter(([token]) => token === LIN_BETA)).toHaveLength(1);
    expect(shortcutTasks).toHaveBeenCalledTimes(1);
  });

  it("RNF2: no token text anywhere in the result", async () => {
    const { deps } = world();
    const text = JSON.stringify(await (await mod()).listTasks(deps));
    for (const token of TOKENS) expect(text).not.toContain(token);
  });
});

describe("RF3 / RF5: groupTasks", () => {
  it("RF3 / QUEUED: the seven statuses in order, empty groups included, each with its tasks in list order and how many need the user", async () => {
    const { deps } = world();
    const m = await mod();
    const r = await m.listTasks(deps);
    const groups = m.groupTasks(r.tasks);
    expect(groups.map((g) => g.status)).toEqual(["backlog", "todo", "planning", "queued", "in_progress", "in_review", "done"]);
    expect(groups.map((g) => g.tasks.map((t) => t.id))).toEqual([
      ["ACM-417", "sc-102", "ACM-460"],
      ["ACM-470", "ACM-490", "BET-10", "ACM-416", "sc-101", "ACM-452"],
      ["ACM-473"],
      ["BET-95", "ACM-415"],
      ["ACM-474", "ACM-471", "ACM-461", "ACM-480", "ACM-9800", "ACM-475"],
      ["ACM-472"],
      ["sc-103", "ACM-493", "ACM-492"],
    ]);
    expect(groups.map((g) => g.needs)).toEqual([0, 1, 1, 0, 1, 0, 0]); // ACM-470 needs the user in todo, its board column
  });

  it("RF3 / QUEUED: no task: seven empty groups", async () => {
    expect((await mod()).groupTasks([])).toEqual(
      ["backlog", "todo", "planning", "queued", "in_progress", "in_review", "done"].map((status) => ({ status, tasks: [], needs: 0 })),
    );
  });
});

describe("RF11: getTask", () => {
  it("RF11: a planned task: the task as the list has it, and the work order detail of its folder (getWorkOrder)", async () => {
    const { deps } = world();
    const m = await mod();
    const listed = byId(await m.listTasks(deps))["ACM-470"];
    const hit = await m.getTask("ACM-470", deps);
    expect(hit?.task).toEqual(listed);
    expect(hit?.detail?.workOrder.id).toBe("ACM-470");
    expect(hit?.detail?.goal?.markdown).toContain("# Goal of ACM-470");
    expect(hit?.detail?.approvable).toBe(true);
  });

  it("RF11: a task whose state folder is not named like the ticket: the detail of that folder", async () => {
    const { deps } = world();
    expect((await (await mod()).getTask("ACM-472", deps))?.detail?.workOrder.id).toBe("ACM-472-v2");
  });

  it("RF11: a tracker ticket without a state file: the task, detail null", async () => {
    const { deps } = world();
    const hit = await (await mod()).getTask("ACM-452", deps);
    expect(hit?.task).toMatchObject({ id: "ACM-452", status: "todo", workOrder: null });
    expect(hit?.detail).toBeNull();
  });

  it("RF11: an unknown id: null", async () => {
    const { deps } = world();
    expect(await (await mod()).getTask("ACM-1", deps)).toBeNull();
  });

  it("RNF4: getTask uses the same 60 s cache as the list: no new tracker request", async () => {
    const { deps, linearTasks, shortcutTasks, now } = world();
    const m = await mod();
    await m.listTasks(deps);
    now.value = T0 + 20_000;
    await m.getTask("ACM-470", deps);
    expect(linearTasks).toHaveBeenCalledTimes(2);
    expect(shortcutTasks).toHaveBeenCalledTimes(1);
  });
});

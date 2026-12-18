// JIDOKA-TASKS B4 / B6 · lib/task-view.ts (new): the pure view helpers of the Tasks screen, the task page and
// Notificações (RF3, RF4, RF5, RF9, RF10, RF11; AC6, AC7, AC11, AC14). No Node built-in and no server module: the
// client components (the status menu, the selection bar) import it. Contracts (tdd-ui.md has the full text):
// - `secondLine(task) -> LinePart[]`, the parts of a row's second line, t-free (the row turns each into text):
//     { kind: "state"; state: string; tracker: "linear" | "shortcut" }   the tracker's state name ("Todo no Linear")
//     { kind: "parent"; label: string }                                  the parent's title, else its id
//     { kind: "noParent" }                                               "sem ticket pai"
//     { kind: "need"; need: Need }                                       what the user must do (amber)
//     { kind: "waits"; waits: Wait }                                     why a ready work order waits
//     { kind: "pr"; number: number }                                     "PR #214 aberta"
//     { kind: "running"; since: Date }                                   "Rodando há 12 min"
//     { kind: "score"; score: number }                                   "nota 7"
//   Unplanned (`second.kind === "tracker"`): state (when the tracker gave a state name and the task has a source; the
//   tracker is the source id's prefix), then parent or noParent. Planned (`second.kind === "work_order"`), in this
//   order: need (task.need), waits (task.waits), pr (status in_review and a PR), running (status in_progress, no need,
//   no waits, updatedAt set; since = updatedAt), score (status planning and a score).
// - `statusCounts(tasks) -> { counts: Record<TaskStatus, number>; needs: number }` (the Status menu: the six counts and
//   "Só o que precisa de você").
// - `toggleStatus(statuses, s) -> TaskStatus[]` (add or remove; TASK_STATUSES order) and `toggleSource(sources, id)
//   -> string[]` (remove, or append at the end): the filter links; the input is never changed.
// - `visibleGroups(groups, { statuses }) -> (group & { open: boolean })[]`: every group with no status chosen, else the
//   chosen ones in group order; Done is folded (open false) unless Done is chosen; the others are open.
// - `canPlan(task)`: backlog or todo, and no work order.
// - `needLink(task, query) -> { reason, href } | null`: approve -> the task page's plan tab; answer -> its asks anchor
//   `#needs-you` (AsksBlock's heading); blocked -> the task page.
// - `boardCounts(tasks, boards) -> { id, name, count, needs }[]`: "all" first (name null, every task), then each board
//   in the given order; needs = a task of it needs the user (the sidebar's dot).
// - `barAccount(picks, accounts) -> string | null`: the account the selection bar names: only when every pick is of
//   one board; `accounts` is the board -> pickAccount result the server computed.
// - `timeline(status) -> { status, state: "done" | "current" | "todo" }[]`: the steps of the task page (QUEUED: seven,
//   queued between planning and in_progress).
// - PAUSED: secondLine gives no running part to a paused task (`task.paused` set).
// - `notificationHint(trackers) -> "shortcut_only" | "no_source" | null`: the one-line hint of a board on
//   Notificações: no tracker at all, or Shortcut only (Shortcut has no notifications); null with a Linear token.
import { existsSync, readFileSync } from "node:fs";
import { builtinModules } from "node:module";
import { dirname, join, relative } from "node:path";
import ts from "typescript";
import { describe, expect, it } from "vitest";

const ROOT = join(import.meta.dirname, "..");
const LIB = "lib/task-view.ts";

type Status = "backlog" | "todo" | "planning" | "queued" | "in_progress" | "in_review" | "done";
type Need = { reason: "approve" } | { reason: "answer"; count: number } | { reason: "blocked" };
type Task = {
  id: string;
  title: string;
  url: string | null;
  status: Status;
  source: string | null;
  board: string | null;
  account: string | null;
  parent: { id: string; title: string | null } | null;
  need: Need | null;
  waits: { reason: string; ids?: string[] } | null;
  second: { kind: "tracker"; state: string | null } | { kind: "work_order"; raw: string; pr: { number: number; url: string } | null; asks: number; score: number | null };
  updatedAt: Date | null;
  paused?: Date | null;
  workOrder: string | null;
  scope: string | null;
};
type Group = { status: Status; tasks: Task[]; needs: number };
type Query = { days: number; client?: string | null; statuses?: Status[]; sources?: string[]; board?: string; needs?: boolean };
type Mod = {
  secondLine: (task: Task) => unknown[];
  statusCounts: (tasks: Task[]) => { counts: Record<Status, number>; needs: number };
  toggleStatus: (statuses: Status[], s: Status) => Status[];
  toggleSource: (sources: string[], id: string) => string[];
  visibleGroups: (groups: Group[], o: { statuses: Status[] }) => (Group & { open: boolean })[];
  canPlan: (task: Task) => boolean;
  needLink: (task: Task, query: Query) => { reason: string; href: string } | null;
  boardCounts: (tasks: Task[], boards: { id: string; name: string }[]) => { id: string; name: string | null; count: number; needs: boolean }[];
  barAccount: (picks: { board: string | null }[], accounts: Record<string, string | null>) => string | null;
  timeline: (status: Status) => { status: Status; state: "done" | "current" | "todo" }[];
  notificationHint: (trackers: string[]) => "shortcut_only" | "no_source" | null;
};
const mod = async () => (await import("../lib/task-view")) as unknown as Mod;

const STATUSES: Status[] = ["backlog", "todo", "planning", "queued", "in_progress", "in_review", "done"];
const D = new Date("2026-12-08T11:48:00-03:00");

// An unplanned tracker ticket.
const ticket = (id: string, status: Status, o: Partial<Task> = {}): Task => ({
  id,
  title: `Issue ${id}`,
  url: `https://linear.app/acme/issue/${id}/issue`,
  status,
  source: "linear:acme",
  board: "acme",
  account: null,
  parent: null,
  need: null,
  waits: null,
  second: { kind: "tracker", state: status === "backlog" ? "Backlog" : "Todo" },
  updatedAt: D,
  workOrder: null,
  scope: "ACM",
  ...o,
});
// A task with a work order.
const planned = (id: string, status: Status, o: Partial<Task> = {}, w: { pr?: number; score?: number | null; raw?: string } = {}): Task => ({
  ...ticket(id, status),
  account: "claude-acme",
  second: {
    kind: "work_order",
    raw: w.raw ?? "running",
    pr: w.pr ? { number: w.pr, url: `https://github.com/example-org/app-alfa/pull/${w.pr}` } : null,
    asks: 0,
    score: w.score ?? null,
  },
  workOrder: id,
  ...o,
});

// ---------- purity ----------

const parse = (rel: string) => ts.createSourceFile(rel, readFileSync(join(ROOT, rel), "utf8"), ts.ScriptTarget.Latest, true, rel.endsWith(".tsx") ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
const imports = (file: ts.SourceFile) => file.statements.filter((s): s is ts.ImportDeclaration => ts.isImportDeclaration(s) && ts.isStringLiteral(s.moduleSpecifier));
const spec = (s: ts.ImportDeclaration) => (s.moduleSpecifier as ts.StringLiteral).text;
function resolveLocal(from: string, specifier: string): string | null {
  const base = specifier.startsWith("@/") ? join(ROOT, specifier.slice(2)) : specifier.startsWith(".") ? join(ROOT, dirname(from), specifier) : null;
  if (!base) return null;
  const hit = [".ts", ".tsx", "/index.ts", "/index.tsx"].map((e) => base + e).find((p) => existsSync(p));
  return hit ? relative(ROOT, hit) : null;
}
function reach(rel: string, seen = new Set<string>()): string[] {
  if (seen.has(rel)) return [];
  seen.add(rel);
  for (const s of imports(parse(rel))) {
    if (s.importClause?.isTypeOnly) continue;
    const local = resolveLocal(rel, spec(s));
    if (local) reach(local, seen);
  }
  return [...seen];
}

describe("lib/task-view.ts is pure: client components import it", () => {
  it("exists", () => {
    expect(existsSync(join(ROOT, LIB))).toBe(true);
  });

  it("reaches no Node built-in and no server module, through its imports or theirs (type-only imports aside)", () => {
    const NODE = new Set(builtinModules.flatMap((m) => [m, `node:${m}`]));
    const SERVER = ["next/headers", "server-only", "next/cache"];
    const bad: string[] = [];
    for (const file of reach(LIB)) {
      for (const s of imports(parse(file))) {
        if (s.importClause?.isTypeOnly) continue;
        const m = spec(s);
        if (m.startsWith("node:") || NODE.has(m) || SERVER.includes(m) || /(^|\/)app\/actions$/.test(m)) bad.push(`${file}: ${m}`);
      }
      if (/^\s*["']use server["']/.test(readFileSync(join(ROOT, file), "utf8"))) bad.push(`${file}: "use server"`);
    }
    expect(bad).toEqual([]);
  });

  it("exports every helper of the contract", async () => {
    const m = (await mod()) as unknown as Record<string, unknown>;
    for (const name of ["secondLine", "statusCounts", "toggleStatus", "toggleSource", "visibleGroups", "canPlan", "needLink", "boardCounts", "barAccount", "timeline", "notificationHint"])
      expect(typeof m[name], name).toBe("function");
  });
});

// ---------- secondLine ----------

describe("RF5: secondLine, the parts of a row's second line", () => {
  it("unplanned Linear ticket with a project: the tracker's state, then the parent's title (design: \"Todo no Linear · parte do projeto Relatórios\")", async () => {
    const t = ticket("ACM-452", "todo", { parent: { id: "P-RELATORIOS", title: "Relatórios" } });
    expect((await mod()).secondLine(t)).toEqual([
      { kind: "state", state: "Todo", tracker: "linear" },
      { kind: "parent", label: "Relatórios" },
    ]);
  });

  it("unplanned Shortcut story without a parent: its state name and noParent (design: \"Ready for Dev no Shortcut · sem épico\")", async () => {
    const t = ticket("sc-2231", "todo", { source: "shortcut:gama", board: "gama", second: { kind: "tracker", state: "Ready for Dev" } });
    expect((await mod()).secondLine(t)).toEqual([{ kind: "state", state: "Ready for Dev", tracker: "shortcut" }, { kind: "noParent" }]);
  });

  it("a parent without a known title: its id is the label", async () => {
    const t = ticket("ACM-416", "todo", { parent: { id: "ACM-414", title: null } });
    expect((await mod()).secondLine(t)).toEqual([
      { kind: "state", state: "Todo", tracker: "linear" },
      { kind: "parent", label: "ACM-414" },
    ]);
  });

  it("no state name from the tracker: no state part", async () => {
    const t = ticket("ACM-460", "backlog", { second: { kind: "tracker", state: null } });
    expect((await mod()).secondLine(t)).toEqual([{ kind: "noParent" }]);
  });

  it("AC7: a plan waiting for approval: the need first, then the score (design: \"Plano espera sua aprovação · nota 7\")", async () => {
    const t = planned("ACM-412", "planning", { need: { reason: "approve" } }, { raw: "waiting_approval", score: 7 });
    expect((await mod()).secondLine(t)).toEqual([
      { kind: "need", need: { reason: "approve" } },
      { kind: "score", score: 7 },
    ]);
  });

  it("AC7: an open question in progress: the need only, no running part", async () => {
    const t = planned("ACM-421", "in_progress", { need: { reason: "answer", count: 1 } });
    expect((await mod()).secondLine(t)).toEqual([{ kind: "need", need: { reason: "answer", count: 1 } }]);
  });

  it("in progress, nothing needed: running since its last update", async () => {
    const t = planned("sc-2198", "in_progress", { source: "shortcut:gama" });
    expect((await mod()).secondLine(t)).toEqual([{ kind: "running", since: D }]);
  });

  it("PAUSED: a paused ticket in progress has no running part (it is not running)", async () => {
    const paused = new Date("2026-12-08T12:00:00-03:00");
    expect((await mod()).secondLine(planned("ACM-481", "in_progress", { paused }, { raw: "implementing" }))).toEqual([]);
    expect((await mod()).secondLine(planned("ACM-482", "in_progress", { paused }, { raw: "implementing", pr: 302 }))).not.toContainEqual(expect.objectContaining({ kind: "running" }));
  });

  it("in progress without updatedAt: no running part", async () => {
    expect((await mod()).secondLine(planned("ACM-480", "in_progress", { updatedAt: null }))).toEqual([]);
  });

  it("a ready work order that waits for a dependency: the waits part", async () => {
    const waits = { reason: "dependency", ids: ["ACM-480"] };
    expect((await mod()).secondLine(planned("ACM-415", "queued", { waits }, { raw: "ready" }))).toEqual([{ kind: "waits", waits }]);
  });

  it("in review with a PR: its number (design: \"PR #214 aberta\")", async () => {
    expect((await mod()).secondLine(planned("ACM-398", "in_review", {}, { raw: "pr_open", pr: 214 }))).toEqual([{ kind: "pr", number: 214 }]);
  });

  it("a score shows in planning only; a PR in review only; done shows nothing", async () => {
    const m = await mod();
    expect(m.secondLine(planned("ACM-492", "done", {}, { raw: "done", pr: 300, score: 9 }))).toEqual([]);
    expect(m.secondLine(planned("ACM-471", "in_progress", { updatedAt: null }, { pr: 301, score: 8 }))).toEqual([]);
  });

  it("planning with no need, no waits and no score: nothing", async () => {
    expect((await mod()).secondLine(planned("BET-140", "planning", {}, { raw: "planning" }))).toEqual([]);
  });
});

// ---------- the Status menu and the filter links ----------

describe("AC6: statusCounts, toggleStatus and toggleSource", () => {
  it("QUEUED: statusCounts: the seven counts (queued apart from planning), zeros included, and how many need the user", async () => {
    const tasks = [
      ticket("ACM-452", "todo"),
      ticket("sc-2231", "todo"),
      planned("ACM-412", "planning", { need: { reason: "approve" } }),
      planned("BET-140", "planning"),
      planned("ACM-421", "in_progress", { need: { reason: "answer", count: 1 } }),
      planned("ACM-398", "in_review"),
      planned("ACM-415", "queued", {}, { raw: "ready" }),
    ];
    expect((await mod()).statusCounts(tasks)).toEqual({
      counts: { backlog: 0, todo: 2, planning: 2, queued: 1, in_progress: 1, in_review: 1, done: 0 },
      needs: 2,
    });
  });

  it("statusCounts of no task: all zero", async () => {
    expect((await mod()).statusCounts([])).toEqual({ counts: Object.fromEntries(STATUSES.map((s) => [s, 0])), needs: 0 });
  });

  it("toggleStatus adds a status in TASK_STATUSES order and removes a chosen one; the input stays as it was", async () => {
    const m = await mod();
    const chosen: Status[] = ["in_progress"];
    expect(m.toggleStatus(chosen, "planning")).toEqual(["planning", "in_progress"]);
    expect(m.toggleStatus(["planning", "in_progress"], "planning")).toEqual(["in_progress"]);
    expect(m.toggleStatus([], "done")).toEqual(["done"]);
    expect(m.toggleStatus(["done"], "done")).toEqual([]);
    expect(chosen).toEqual(["in_progress"]);
  });

  it("toggleSource appends a new source and removes a chosen one; the input stays as it was", async () => {
    const m = await mod();
    const chosen = ["linear:acme"];
    expect(m.toggleSource(chosen, "shortcut:gama")).toEqual(["linear:acme", "shortcut:gama"]);
    expect(m.toggleSource(["linear:acme", "shortcut:gama"], "linear:acme")).toEqual(["shortcut:gama"]);
    expect(chosen).toEqual(["linear:acme"]);
  });
});

describe("RF3 / AC6: visibleGroups", () => {
  const groups = (): Group[] => STATUSES.map((status) => ({ status, tasks: [], needs: 0 }));

  it("RF3: no status chosen: the seven groups in order, Done folded, the others open", async () => {
    const out = (await mod()).visibleGroups(groups(), { statuses: [] });
    expect(out.map((g) => [g.status, g.open])).toEqual([
      ["backlog", true],
      ["todo", true],
      ["planning", true],
      ["queued", true],
      ["in_progress", true],
      ["in_review", true],
      ["done", false],
    ]);
  });

  it("AC6: two statuses chosen: only those groups, in group order, open", async () => {
    const out = (await mod()).visibleGroups(groups(), { statuses: ["in_progress", "planning"] });
    expect(out.map((g) => [g.status, g.open])).toEqual([
      ["planning", true],
      ["in_progress", true],
    ]);
  });

  it("RF3: Done chosen: Done is open", async () => {
    const out = (await mod()).visibleGroups(groups(), { statuses: ["done", "todo"] });
    expect(out.map((g) => [g.status, g.open])).toEqual([
      ["todo", true],
      ["done", true],
    ]);
  });

  it("each group keeps its tasks and needs count", async () => {
    const g = groups();
    g[2] = { status: "planning", tasks: [planned("ACM-412", "planning", { need: { reason: "approve" } })], needs: 1 };
    const out = (await mod()).visibleGroups(g, { statuses: [] });
    expect(out[2]).toEqual({ ...g[2], open: true });
  });
});

// ---------- planning from the list ----------

describe("RF9 / AC11: canPlan", () => {
  it("backlog and todo without a work order can be planned", async () => {
    const m = await mod();
    expect(m.canPlan(ticket("BET-131", "backlog"))).toBe(true);
    expect(m.canPlan(ticket("ACM-452", "todo"))).toBe(true);
  });

  it("a task with a work order, or in any other status, cannot", async () => {
    const m = await mod();
    expect(m.canPlan(planned("ACM-470", "todo"))).toBe(false);
    for (const s of ["planning", "in_progress", "in_review", "done"] as Status[]) expect(m.canPlan(ticket("ACM-1", s)), s).toBe(false);
  });
});

describe("AC11: barAccount, the account the selection bar names", () => {
  const ACCOUNTS = { acme: "claude-acme", beta: "claude-beta", gama: null };

  it("every pick of one board: that board's account (design: \"Board Acme · vão na conta claude-acme\")", async () => {
    expect((await mod()).barAccount([{ board: "acme" }, { board: "acme" }], ACCOUNTS)).toBe("claude-acme");
  });

  it("picks of two boards: null", async () => {
    expect((await mod()).barAccount([{ board: "acme" }, { board: "beta" }], ACCOUNTS)).toBeNull();
  });

  it("no pick, a pick without a board, a board with no account, an unknown board: null", async () => {
    const m = await mod();
    expect(m.barAccount([], ACCOUNTS)).toBeNull();
    expect(m.barAccount([{ board: null }], ACCOUNTS)).toBeNull();
    expect(m.barAccount([{ board: "gama" }], ACCOUNTS)).toBeNull();
    expect(m.barAccount([{ board: "toString" }], ACCOUNTS)).toBeNull();
  });
});

// ---------- what needs the user ----------

describe("AC7: needLink, the row's one action", () => {
  const Q: Query = { days: 14, board: "acme" };

  it("approve: the task page's plan tab", async () => {
    expect((await mod()).needLink(planned("ACM-412", "planning", { need: { reason: "approve" } }), Q)).toEqual({ reason: "approve", href: "/tasks/ACM-412?board=acme&tab=plan" });
  });

  it("answer: the asks anchor of the task page (#needs-you)", async () => {
    expect((await mod()).needLink(planned("ACM-421", "in_progress", { need: { reason: "answer", count: 1 } }), Q)).toEqual({ reason: "answer", href: "/tasks/ACM-421?board=acme#needs-you" });
  });

  it("blocked: the task page", async () => {
    expect((await mod()).needLink(planned("ACM-474", "in_progress", { need: { reason: "blocked" } }), { days: 14 })).toEqual({ reason: "blocked", href: "/tasks/ACM-474" });
  });

  it("no need: null", async () => {
    expect((await mod()).needLink(ticket("ACM-452", "todo"), Q)).toBeNull();
  });
});

// ---------- the sidebar ----------

describe("RF4: boardCounts, the sidebar's boards", () => {
  it("\"all\" first with every task, then each board in the given order with its count and whether a task needs the user", async () => {
    const tasks = [
      ticket("ACM-452", "todo"),
      planned("ACM-412", "planning", { need: { reason: "approve" } }),
      ticket("BET-131", "backlog", { board: "beta", source: "linear:beta" }),
      planned("ACM-9800", "in_progress", { board: null, source: null }),
    ];
    const boards = [
      { id: "acme", name: "Acme" },
      { id: "beta", name: "Beta" },
      { id: "gama", name: "Gama" },
    ];
    expect((await mod()).boardCounts(tasks, boards)).toEqual([
      { id: "all", name: null, count: 4, needs: true },
      { id: "acme", name: "Acme", count: 2, needs: true },
      { id: "beta", name: "Beta", count: 1, needs: false },
      { id: "gama", name: "Gama", count: 0, needs: false },
    ]);
  });

  it("no board: only \"all\"", async () => {
    expect((await mod()).boardCounts([], [])).toEqual([{ id: "all", name: null, count: 0, needs: false }]);
  });
});

// ---------- the task page ----------

describe("RF11: timeline, the seven steps of the task page", () => {
  it("planning: backlog and todo done, planning current, the rest to do (design: depois-3)", async () => {
    expect((await mod()).timeline("planning")).toEqual([
      { status: "backlog", state: "done" },
      { status: "todo", state: "done" },
      { status: "planning", state: "current" },
      { status: "queued", state: "todo" },
      { status: "in_progress", state: "todo" },
      { status: "in_review", state: "todo" },
      { status: "done", state: "todo" },
    ]);
  });

  it("QUEUED: a queued ticket: planning done, queued current, in_progress to do", async () => {
    expect((await mod()).timeline("queued").map((s) => [s.status, s.state])).toEqual([
      ["backlog", "done"],
      ["todo", "done"],
      ["planning", "done"],
      ["queued", "current"],
      ["in_progress", "todo"],
      ["in_review", "todo"],
      ["done", "todo"],
    ]);
  });

  it.each(STATUSES)("%s: the steps before it done, it current, the ones after to do", async (s) => {
    const at = STATUSES.indexOf(s);
    expect((await mod()).timeline(s)).toEqual(STATUSES.map((status, i) => ({ status, state: i < at ? "done" : i === at ? "current" : "todo" })));
  });
});

// ---------- Notificações ----------

describe("AC14: notificationHint, a board without Linear notifications", () => {
  it("no tracker: no_source", async () => {
    expect((await mod()).notificationHint([])).toBe("no_source");
  });

  it("Shortcut only: shortcut_only", async () => {
    expect((await mod()).notificationHint(["shortcut"])).toBe("shortcut_only");
  });

  it("a Linear token (with or without Shortcut): no hint", async () => {
    const m = await mod();
    expect(m.notificationHint(["linear"])).toBeNull();
    expect(m.notificationHint(["linear", "shortcut"])).toBeNull();
  });
});

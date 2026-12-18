// PLANO-SEM-PAI P1: joinPlan is now joinPlan(input, plan id); a parent work order is now a plan record (kind: plan).
// JIDOKA-TASKS B3 · lib/plan-task.ts (new): `planTask(input, deps?)`, the one server path the Tasks page's Plan button
// and its batch call (RF6, RF9; AC8, AC9; plan decisions 1 and 2).
// Contracts fixed here (the manifest tdd-b3.md has the full text):
// - `planTask(input: { id: string; account?: string; repo?: string; headers }, deps?: PlanTaskDeps)` ->
//   `Promise<IntakeResult | JoinResult | { needs: "repo"; options: string[] } | { error: "forbidden" | "not_found" |
//   "exists" | "unknown_account" | "no_account" }>` (plus the errors planWorkOrder / joinPlan pass through).
// - `PlanTaskDeps = { listTasks: () => Promise<{ tasks: Task[] }>; listBoards: () => Promise<Board[]>; readLimits: () =>
//   Promise<{ account: string; week: { used: number } | null }[]>; readStates: () => Promise<State[]>; planWorkOrder:
//   (input: IntakeInput) => Promise<IntakeResult>; joinPlan: (input: IntakeInput, plan: string) =>
//   Promise<JoinResult>; rememberRepo: (input: { id: string; key: string; repo: string; headers }) => Promise<{ ok: true }
//   | { error: string }> }`.
// - Order: the owner check first (`forbidden`, nothing read); the task is found again in listTasks() by its id (never a
//   title or URL from the browser): none -> `not_found`; a task with a work order -> `exists`; its board (task.board in
//   listBoards); the account: the input's when it belongs to the board, `unknown_account` when it does not; none given:
//   pickAccount(board, week used from readLimits, unknown = 0), null -> `no_account`.
// - A task whose `parent.id` is the ticket of a parent work order that is not finished (findPlan) joins it:
//   joinPlan(input, <plan id>), no repo question, nothing remembered.
// - Else the repo key is repoKey(<tracker of task.source>, task.scope); repo = input.repo when given, else
//   repoFor(board, key), else `{ needs: "repo", options }` (the board's defaultRepos and remembered repos, unique) and
//   nothing is written or started. planWorkOrder({ ticket: task.id, title: task.title, url: task.url, account, repo,
//   request: "<title> <url>", autoIntake: false }); after its `ok` with an explicit repo: rememberRepo({ id: board.id,
//   key, repo, headers }). The results of planWorkOrder and joinPlan come back as they are.
import { describe, expect, it, vi } from "vitest";
import type { Board } from "../lib/boards";
import type { State } from "../lib/sources/states";
import { planRecord, ticketWo, wo } from "./runner-fixtures";

type PlanTask = (input: Record<string, unknown>, deps: unknown) => Promise<unknown>;
const planTaskOf = async () => ((await import("../lib/plan-task")) as unknown as { planTask: PlanTask }).planTask;

const LOCAL = { host: "127.0.0.1:4400" };
const NON_OWNER = { "tailscale-user-login": "someone@example.com", host: "dashboard-host.tail00000.ts.net" };
const ALFA = "/Users/dev/www/app-alfa";
const ALFA_API = "/Users/dev/www/app-alfa-api";
const GAMA = "/Users/dev/www/app-gama";

const board = (id: string, o: Partial<Board> = {}): Board => ({
  id,
  accountFailover: true,
  name: id[0].toUpperCase() + id.slice(1),
  accounts: [],
  autoIntake: false,
  maxParallel: 3,
  onPrOpen: null,
  repos: {},
  defaultRepos: [],
  orgs: [],
  home: null,
  ...o,
});
const ACME = board("acme", {
  accounts: ["claude-acme", "claude-acme2"],
  repos: { "linear:ACM": ALFA, "shortcut:7": GAMA },
  defaultRepos: [ALFA, ALFA_API],
});
const BETA = board("beta", { accounts: ["claude-beta"], defaultRepos: ["/Users/dev/www/app-beta"] });

type Task = Record<string, unknown> & { id: string };
const task = (id: string, o: Partial<Task> = {}): Task => {
  const sc = id.startsWith("sc-");
  return {
    id,
    title: `Issue ${id}`,
    url: sc ? `https://app.shortcut.com/acme-stories/story/${id.slice(3)}/story` : `https://linear.app/acme/issue/${id}/issue`,
    status: "todo",
    source: sc ? "shortcut:acme-stories" : "linear:acme",
    board: "acme",
    account: null,
    parent: null,
    need: null,
    waits: null,
    second: { kind: "tracker", state: "Todo" },
    updatedAt: new Date("2026-12-08T10:00:00-03:00"),
    workOrder: null,
    scope: sc ? "*" : id.split("-")[0],
    ...o,
  };
};
const TASKS = [
  task("ACM-501"),
  task("OPS-502"),
  task("OPS-503"),
  task("sc-504", { scope: "7" }),
  task("sc-505"),
  task("ACM-506", { status: "planning", workOrder: "ACM-506", account: "claude-acme", second: { kind: "work_order", raw: "planning", pr: null, asks: 0, score: null } }),
  task("ACM-507", { parent: { id: "ACM-414", title: "Billing revamp" } }),
  task("OPS-508", { parent: { id: "ACM-414", title: "Billing revamp" } }),
  task("BET-509", { board: "beta", source: "linear:beta", url: "https://linear.app/beta/issue/BET-509/issue" }),
];

function deps(o: { boards?: Board[]; week?: Record<string, number>; states?: State[] } = {}) {
  let boards = o.boards ?? [ACME, BETA];
  const week = o.week ?? { "claude-acme": 80, "claude-acme2": 20, "claude-beta": 0 };
  return {
    listTasks: vi.fn(async () => ({ tasks: TASKS, sources: [], errors: [], syncedAt: null })),
    listBoards: vi.fn(async () => boards),
    readLimits: vi.fn(async () => Object.entries(week).map(([account, used]) => ({ account, week: { used, resetsAt: null }, fiveHour: null, at: null, stale: false }))),
    readStates: vi.fn(async () => o.states ?? [planRecord("ACM-414"), wo("ACM-506", { status: "planning" })]),
    planWorkOrder: vi.fn(async (i: { ticket: string }) => ({ ok: true, id: i.ticket, address: "t60" })),
    joinPlan: vi.fn(async (i: { ticket: string }, plan: string) => ({ ok: true, id: i.ticket, joined: plan })),
    // as the real one: the board remembers the repo for the key
    rememberRepo: vi.fn(async (i: { id: string; key: string; repo: string }) => {
      boards = boards.map((b) => (b.id === i.id ? { ...b, repos: { ...b.repos, [i.key]: i.repo } } : b));
      return { ok: true };
    }),
  };
}
type D = ReturnType<typeof deps>;
const plan = async (input: Record<string, unknown>, d: D) => (await planTaskOf())({ headers: LOCAL, ...input }, d);
const nothingDone = (d: D) => {
  expect(d.planWorkOrder).not.toHaveBeenCalled();
  expect(d.joinPlan).not.toHaveBeenCalled();
  expect(d.rememberRepo).not.toHaveBeenCalled();
};
const planInput = (id: string, account: string, repo: string) => {
  const t = TASKS.find((x) => x.id === id)!;
  return { ticket: id, title: t.title, url: t.url, account, repo, request: `${t.title} ${t.url}`, autoIntake: false };
};

describe("planTask: the owner check and the task", () => {
  it("a visitor who is not the owner gets forbidden, before anything is read", async () => {
    const d = deps();
    expect(await (await planTaskOf())({ id: "ACM-501", headers: NON_OWNER }, d)).toEqual({ error: "forbidden" });
    for (const f of Object.values(d)) expect(f).not.toHaveBeenCalled();
  });

  it("the task is found again in the synced list by id; the browser's title and url are ignored", async () => {
    const d = deps();
    await plan({ id: "ACM-501", title: "Injected title", url: "https://evil.example.com/x", ticket: "ACM-999" }, d);
    expect(d.listTasks).toHaveBeenCalled();
    expect(d.planWorkOrder.mock.calls[0][0]).toEqual(planInput("ACM-501", "claude-acme2", ALFA));
  });

  it("an id the list does not have: not_found, nothing planned", async () => {
    const d = deps();
    expect(await plan({ id: "ACM-999" }, d)).toEqual({ error: "not_found" });
    nothingDone(d);
  });

  it("a task that already has a work order: exists, nothing planned", async () => {
    const d = deps();
    expect(await plan({ id: "ACM-506" }, d)).toEqual({ error: "exists" });
    nothingDone(d);
  });
});

describe("AC8: the account of the plan", () => {
  it("AC8: no account chosen: the board's account with the most weekly limit left (pickAccount)", async () => {
    const d = deps();
    expect(await plan({ id: "ACM-501" }, d)).toEqual({ ok: true, id: "ACM-501", address: "t60" });
    expect(d.planWorkOrder.mock.calls[0][0]).toMatchObject({ account: "claude-acme2" });
  });

  it("AC8: an account the readLimits list does not have counts as 0% used", async () => {
    const d = deps({ week: { "claude-acme2": 5 } });
    await plan({ id: "ACM-501" }, d);
    expect(d.planWorkOrder.mock.calls[0][0]).toMatchObject({ account: "claude-acme" });
  });

  it("AC8: an account the user chose that belongs to the board is kept, though another has more limit left", async () => {
    const d = deps();
    await plan({ id: "ACM-501", account: "claude-acme" }, d);
    expect(d.planWorkOrder.mock.calls[0][0]).toEqual(planInput("ACM-501", "claude-acme", ALFA));
  });

  it("AC8: an account that is not in the task's board: unknown_account, nothing planned", async () => {
    const d = deps();
    expect(await plan({ id: "ACM-501", account: "claude-beta" }, d)).toEqual({ error: "unknown_account" });
    expect(await plan({ id: "ACM-501", account: "claude-gama" }, d)).toEqual({ error: "unknown_account" });
    nothingDone(d);
  });

  it("AC8: every account of the board at its weekly limit: no_account, nothing planned", async () => {
    const d = deps({ week: { "claude-acme": 100, "claude-acme2": 130 } });
    expect(await plan({ id: "ACM-501" }, d)).toEqual({ error: "no_account" });
    nothingDone(d);
  });

  it("AC8: the account of another board's task comes from that board", async () => {
    const d = deps();
    await plan({ id: "BET-509" }, d);
    expect(d.planWorkOrder.mock.calls[0][0]).toMatchObject({ ticket: "BET-509", account: "claude-beta", repo: "/Users/dev/www/app-beta" });
  });
});

describe("AC9: the repo of the plan", () => {
  it("AC9: the board remembers the team's repo: planWorkOrder on it, autoIntake false, nothing remembered", async () => {
    const d = deps();
    expect(await plan({ id: "ACM-501", autoIntake: true }, d)).toEqual({ ok: true, id: "ACM-501", address: "t60" });
    expect(d.planWorkOrder.mock.calls[0][0]).toEqual(planInput("ACM-501", "claude-acme2", ALFA));
    expect(d.rememberRepo).not.toHaveBeenCalled();
  });

  it("AC9: a Shortcut story: the key shortcut:<epic number>", async () => {
    const d = deps();
    await plan({ id: "sc-504" }, d);
    expect(d.planWorkOrder.mock.calls[0][0]).toMatchObject({ ticket: "sc-504", repo: GAMA });
  });

  it("AC9: a team the board does not know and several default repos: { needs: repo, options }, nothing written or started", async () => {
    const d = deps();
    const r = (await plan({ id: "OPS-502" }, d)) as { needs?: string; options?: string[] };
    expect(r.needs).toBe("repo");
    expect([...(r.options ?? [])].sort()).toEqual([ALFA, ALFA_API, GAMA]);
    expect(r.options).toHaveLength(3);
    nothingDone(d);
  });

  it("AC9: a Shortcut story with no epic and no repo for shortcut:* asks too", async () => {
    const d = deps();
    expect(await plan({ id: "sc-505" }, d)).toMatchObject({ needs: "repo" });
    nothingDone(d);
  });

  it("AC9: a board with one default repo plans a team it does not know on it, without asking", async () => {
    const d = deps({ boards: [{ ...ACME, defaultRepos: [ALFA_API] }, BETA] });
    await plan({ id: "OPS-502" }, d);
    expect(d.planWorkOrder.mock.calls[0][0]).toEqual(planInput("OPS-502", "claude-acme2", ALFA_API));
  });

  it("AC9: the repo the user chose: planWorkOrder on it, then rememberRepo for the team's key", async () => {
    const d = deps();
    expect(await plan({ id: "OPS-502", repo: ALFA_API }, d)).toEqual({ ok: true, id: "OPS-502", address: "t60" });
    expect(d.planWorkOrder.mock.calls[0][0]).toEqual(planInput("OPS-502", "claude-acme2", ALFA_API));
    expect(d.rememberRepo).toHaveBeenCalledTimes(1);
    expect(d.rememberRepo.mock.calls[0][0]).toEqual({ id: "acme", key: "linear:OPS", repo: ALFA_API, headers: LOCAL });
    expect(d.planWorkOrder.mock.invocationCallOrder[0]).toBeLessThan(d.rememberRepo.mock.invocationCallOrder[0]);
  });

  it("AC9: the repo the user chose wins over the remembered one", async () => {
    const d = deps();
    await plan({ id: "ACM-501", repo: ALFA_API }, d);
    expect(d.planWorkOrder.mock.calls[0][0]).toMatchObject({ repo: ALFA_API });
  });

  it("AC9: the second task of the same team does not ask: the first plan remembered its repo", async () => {
    const d = deps();
    expect(await plan({ id: "OPS-502" }, d)).toMatchObject({ needs: "repo" });
    expect(await plan({ id: "OPS-502", repo: ALFA_API }, d)).toMatchObject({ ok: true });
    expect(await plan({ id: "OPS-503" }, d)).toEqual({ ok: true, id: "OPS-503", address: "t60" });
    expect(d.planWorkOrder.mock.calls[1][0]).toEqual(planInput("OPS-503", "claude-acme2", ALFA_API));
    expect(d.rememberRepo).toHaveBeenCalledTimes(1);
  });

  it.each([["unknown_repo"], ["exists"], ["hc_failed"]] as const)("AC9: a planWorkOrder error %s comes back as it is, and nothing is remembered", async (code) => {
    const d = deps();
    d.planWorkOrder.mockResolvedValueOnce({ error: code } as never);
    expect(await plan({ id: "OPS-502", repo: ALFA_API }, d)).toEqual({ error: code });
    expect(d.rememberRepo).not.toHaveBeenCalled();
  });
});

describe("planTask: a task whose parent already has a plan", () => {
  it("joins it: joinPlan(input, the parent's state), no Planner, nothing remembered", async () => {
    const d = deps();
    expect(await plan({ id: "ACM-507" }, d)).toEqual({ ok: true, id: "ACM-507", joined: "ACM-414" });
    expect(d.planWorkOrder).not.toHaveBeenCalled();
    expect(d.rememberRepo).not.toHaveBeenCalled();
    const [input, parent] = d.joinPlan.mock.calls[0];
    expect(input).toMatchObject({ ticket: "ACM-507", title: "Issue ACM-507", account: "claude-acme2", autoIntake: false });
    expect(parent).toBe("ACM-414");
  });

  it("no repo question for a join: a team the board does not know joins its parent's plan", async () => {
    const d = deps();
    expect(await plan({ id: "OPS-508" }, d)).toEqual({ ok: true, id: "OPS-508", joined: "ACM-414" });
  });

  it("D3: a closed plan record is no plan: a plan of its own (plan: none)", async () => {
    const d = deps({ states: [planRecord("ACM-414", { closed: new Date("2026-12-05T10:00:00-03:00") })] });
    expect(await plan({ id: "ACM-507" }, d)).toEqual({ ok: true, id: "ACM-507", address: "t60" });
    expect(d.joinPlan).not.toHaveBeenCalled();
  });

  it("AC5: the parent has no plan record: joinPlan(input, the parent id), no repo question, no Planner", async () => {
    const d = deps({ states: [] });
    expect(await plan({ id: "OPS-508" }, d)).toEqual({ ok: true, id: "OPS-508", joined: "ACM-414" });
    expect(d.planWorkOrder).not.toHaveBeenCalled();
    expect(d.joinPlan.mock.calls[0][0]).toMatchObject({ ticket: "OPS-508", repo: "" });
  });

  it("a join error comes back as it is", async () => {
    const d = deps();
    d.joinPlan.mockResolvedValueOnce({ error: "exists" } as never);
    expect(await plan({ id: "ACM-507" }, d)).toEqual({ error: "exists" });
  });
});

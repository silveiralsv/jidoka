// PLANO-SEM-PAI P1: joinPlan is now joinPlan(input, plan id); a parent work order is now a plan record (kind: plan).
// JIDOKA-TASKS B3 · runner/intake.ts `watchIntake(deps)` per board (RF6, RF8, RNF6; AC8, AC9; plan decisions 1, 2, 5).
// Contracts fixed here (the manifest tdd-b3.md has the full text):
// - WatchDeps gains three optional deps: `listBoards?: () => Promise<Board[]>`, `boardToken?: (board: string, tracker:
//   "linear" | "shortcut") => Promise<string | null>`, `weekUsed?: (account: string) => number | null`. Without
//   listBoards (or with []) the watch is exactly today's (RNF6, see b3-safety-net.test.ts).
// - For each board with `autoIntake` on, in listBoards order: its sources are its own tokens (boardToken(board.id,
//   "linear"), then "shortcut"); each source's Todo tickets (`myTodo()`: unstarted only, never Backlog) that have no
//   work order get a Planner: planWorkOrder({ ticket, title, url, account, repo, request: "<title> <url>",
//   autoIntake: true }). account = pickAccount(board, weekUsed); repo = repoFor(board, repoKey(tracker, scope)), scope =
//   the Linear team key, or for Shortcut the epic's number (`sc-epic-7` -> "7"), else "*".
// - At most 3 new plans per board per call across its sources (Linear first); a join (findPlan) does not count and
//   opens no Planner; a ticket whose scope has no known repo is not planned, does not count, and is one error line
//   "<board id> <ticket>: needs a repo" (it waits for the user in the Todo group).
// - Error lines: "<board id>: auto intake is on, but the board has no usable Linear or Shortcut token";
//   "<board id>: <Linear|Shortcut> <error kind>"; "<board id> <ticket>: <plan or join error>";
//   "<board id>: no account with weekly limit left" (every account of the board at 100% or more: nothing planned or
//   joined for the board).
// - The accounts of a board never take the old per-account path, whatever `clients.<account>.autoIntake` says. Accounts
//   in no board with `clients.<account>.autoIntake` keep today's path. The result keeps `{ planned, joined, errors }`.
// - runner/main.ts passes listBoards, boardToken and weekUsed to watchIntake.
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it, vi } from "vitest";
import type { Board } from "../lib/boards";
import { clientSettingsFrom } from "../lib/client-settings";
import { LinearError } from "../lib/linear";
import type { State } from "../lib/sources/states";
import { planRecord, ticketWo, wo } from "./runner-fixtures";

const ALFA = "/Users/dev/www/app-alfa";
const ALFA_API = "/Users/dev/www/app-alfa-api";
const BETA = "/Users/dev/www/app-beta";
const GAMA = "/Users/dev/www/app-gama";
const LIN_ACME = "test-token-aaaa1111";
const SC_ACME = "test-token-aaaa2222";
const LIN_BETA = "test-token-aaaa3333";
const LIN_OLD = "test-token-aaaa4444"; // the per-account token of an account

const board = (id: string, o: Partial<Board> = {}): Board => ({
  id,
  accountFailover: true,
  name: id[0].toUpperCase() + id.slice(1),
  accounts: [],
  autoIntake: true,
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
  repos: { "linear:ACM": ALFA, "shortcut:7": ALFA_API },
  defaultRepos: [ALFA, ALFA_API],
});
const BETA_BOARD = board("beta", { accounts: ["claude-beta"], autoIntake: false, repos: { "linear:BET": BETA } });

const lin = (identifier: string, o: Record<string, unknown> = {}) => ({
  id: `id-${identifier}`,
  identifier,
  title: `Issue ${identifier}`,
  url: `https://linear.app/acme/issue/${identifier}/issue`,
  team: identifier.split("-")[0],
  project: null,
  parent: null,
  updatedAt: new Date("2026-12-08T12:00:00Z"),
  ...o,
});
const sc = (id: number, epic: number | null = 7, o: Record<string, unknown> = {}) => ({
  identifier: `sc-${id}`,
  title: `Story ${id}`,
  url: `https://app.shortcut.com/acme-stories/story/${id}/story-${id}`,
  updatedAt: new Date("2026-12-08T12:00:00Z"),
  epic: epic === null ? null : `sc-epic-${epic}`,
  parent: null,
  ...o,
});

type Todo = Record<string, unknown[] | Error>;
// Each fake client answers myTodo with the Todo tickets, and myTasks with them (state todo) plus one Backlog ticket.
function deps(o: { linear?: Todo; shortcut?: Todo; boards?: Board[]; clients?: Record<string, unknown>; week?: Record<string, number | null>; states?: State[]; tokens?: Record<string, string> } = {}) {
  const linear: Todo = o.linear ?? { [LIN_ACME]: [lin("ACM-801"), lin("ACM-802")] };
  const shortcut: Todo = o.shortcut ?? { [SC_ACME]: [sc(811)] };
  const states: State[] = o.states ?? [];
  const tokens: Record<string, string> = o.tokens ?? { "acme:linear": LIN_ACME, "acme:shortcut": SC_ACME, "beta:linear": LIN_BETA };
  const week = o.week ?? { "claude-acme": 70, "claude-acme2": 30, "claude-beta": 0 };
  const answer = (list: unknown[] | Error | undefined) => {
    if (list instanceof Error) throw list;
    return list ?? [];
  };
  const client = (lists: Todo, backlog: unknown) => ({ token }: { token: string }) => ({
    myTodo: vi.fn(async () => answer(lists[token])),
    myTasks: vi.fn(async () => [...(answer(lists[token]) as Record<string, unknown>[]).map((t) => ({ ...t, state: "todo", stateName: "Todo" })), backlog]),
  });
  return {
    workflows: "/Users/dev/claude-workflows",
    listAccounts: vi.fn(async () =>
      ["claude", "claude-acme", "claude-acme2", "claude-beta"].map((name) => ({ name, configDir: `/Users/dev/.${name}`, default: name === "claude" })),
    ),
    readClientSettings: vi.fn(async () => clientSettingsFrom({ clients: o.clients ?? {} })),
    linearToken: vi.fn(async (a: string) => (a === "claude-acme" || a === "claude-beta" ? LIN_OLD : null)),
    createLinear: vi.fn(client(linear, { ...lin("ACM-899"), state: "backlog", stateName: "Backlog" })),
    shortcutToken: vi.fn(async () => null),
    createShortcut: vi.fn(client(shortcut, { ...sc(899), state: "backlog", stateName: "Backlog" })),
    readStates: vi.fn(async () => states),
    planWorkOrder: vi.fn(async (i: { ticket: string; repo: string }) => {
      states.push(wo(i.ticket, { status: "planning", repo: i.repo }));
      return { ok: true, id: i.ticket, address: "t50" };
    }),
    joinPlan: vi.fn(async (i: { ticket: string }, plan: string) => {
      states.push(ticketWo(i.ticket, { plan }));
      return { ok: true, id: i.ticket, joined: plan };
    }),
    listBoards: vi.fn(async () => o.boards ?? [ACME, BETA_BOARD]),
    boardToken: vi.fn(async (b: string, tracker: string) => tokens[`${b}:${tracker}`] ?? null),
    weekUsed: vi.fn((a: string) => (Object.hasOwn(week, a) ? week[a] : null)),
    states,
  };
}
type D = ReturnType<typeof deps>;
const watch = async (d: D) => (await import("../runner/intake")).watchIntake(d as never);
const planned = (d: D) => d.planWorkOrder.mock.calls.map((c) => c[0] as Record<string, unknown>);
const tokensAsked = (d: D) => [...d.createLinear.mock.calls, ...d.createShortcut.mock.calls].map((c) => c[0].token);

describe("watchIntake per board: who, where and on which account", () => {
  it("a board with auto intake: its Todo tickets (never a Backlog one) get a Planner on pickAccount's account and repoFor's repo, with autoIntake true", async () => {
    const d = deps();
    const out = await watch(d);
    // PLANO-SEM-PAI P1 (AC5): sc-811 is in epic sc-epic-7, which has no plan record: it joins that plan id, no Planner.
    expect(out).toEqual({ planned: ["ACM-801", "ACM-802"], joined: ["sc-811"], errors: [] });
    expect(planned(d)).toEqual([
      { ticket: "ACM-801", title: "Issue ACM-801", url: "https://linear.app/acme/issue/ACM-801/issue", account: "claude-acme2", repo: ALFA, request: "Issue ACM-801 https://linear.app/acme/issue/ACM-801/issue", autoIntake: true },
      { ticket: "ACM-802", title: "Issue ACM-802", url: "https://linear.app/acme/issue/ACM-802/issue", account: "claude-acme2", repo: ALFA, request: "Issue ACM-802 https://linear.app/acme/issue/ACM-802/issue", autoIntake: true },
    ]);
    const [input, plan] = d.joinPlan.mock.calls[0];
    expect(input).toMatchObject({ ticket: "sc-811", account: "claude-acme2", repo: ALFA_API, autoIntake: true });
    expect(plan).toBe("sc-epic-7");
  });

  it("the board's own tokens: boardToken of the board, never the per-account tokens of its accounts", async () => {
    const d = deps();
    await watch(d);
    expect(d.boardToken).toHaveBeenCalledWith("acme", "linear");
    expect(d.boardToken).toHaveBeenCalledWith("acme", "shortcut");
    expect(tokensAsked(d).sort()).toEqual([LIN_ACME, SC_ACME]);
    for (const a of ["claude-acme", "claude-acme2"]) expect(d.linearToken).not.toHaveBeenCalledWith(a);
  });

  it("a board with auto intake off is never queried", async () => {
    const d = deps({ linear: { [LIN_ACME]: [lin("ACM-801")], [LIN_BETA]: [lin("BET-850")] }, shortcut: {} });
    const out = await watch(d);
    expect(out.planned).toEqual(["ACM-801"]);
    expect(tokensAsked(d)).not.toContain(LIN_BETA);
  });

  it("pickAccount: the account with the most weekly limit left; at 100% it is skipped", async () => {
    const d = deps({ week: { "claude-acme": 20, "claude-acme2": 100 }, shortcut: {} });
    await watch(d);
    expect(planned(d).map((p) => p.account)).toEqual(["claude-acme", "claude-acme"]);
  });

  it("every account of the board at its weekly limit: nothing planned or joined for it, one error line", async () => {
    const d = deps({ week: { "claude-acme": 100, "claude-acme2": 120 } });
    const out = await watch(d);
    expect(out).toEqual({ planned: [], joined: [], errors: ["acme: no account with weekly limit left"] });
    expect(d.planWorkOrder).not.toHaveBeenCalled();
    expect(d.joinPlan).not.toHaveBeenCalled();
  });

  it("repoFor: a board with one default repo plans a team it has not seen on that repo", async () => {
    const solo = board("gama", { accounts: ["claude"], defaultRepos: [GAMA] });
    const d = deps({ boards: [solo], tokens: { "gama:linear": LIN_ACME }, linear: { [LIN_ACME]: [lin("OPS-860")] }, week: {} });
    const out = await watch(d);
    expect(out.planned).toEqual(["OPS-860"]);
    expect(planned(d)[0]).toMatchObject({ ticket: "OPS-860", account: "claude", repo: GAMA });
  });

  it("repoFor: a Shortcut story with no epic uses the key shortcut:*", async () => {
    const acme = { ...ACME, repos: { ...ACME.repos, "shortcut:*": GAMA } };
    const d = deps({ boards: [acme], linear: {}, shortcut: { [SC_ACME]: [sc(870, null)] } });
    await watch(d);
    expect(planned(d)).toEqual([expect.objectContaining({ ticket: "sc-870", repo: GAMA })]);
  });
});

describe("watchIntake per board: a ticket whose scope has no known repo", () => {
  it("AC9: is not planned and gives one line `<board> <ticket>: needs a repo`; it does not count toward the cap", async () => {
    const d = deps({
      linear: { [LIN_ACME]: [lin("OPS-803"), lin("OPS-804"), lin("ACM-801"), lin("ACM-802"), lin("ACM-805")] },
      shortcut: { [SC_ACME]: [sc(812, null)] },
    });
    const out = await watch(d);
    expect(out.planned).toEqual(["ACM-801", "ACM-802", "ACM-805"]);
    expect(out.errors).toEqual(["acme OPS-803: needs a repo", "acme OPS-804: needs a repo", "acme sc-812: needs a repo"]);
    expect(planned(d).map((p) => p.ticket)).toEqual(["ACM-801", "ACM-802", "ACM-805"]);
  });

  it("AC9: once the board remembers the team's repo, the next call plans it", async () => {
    const d = deps({ linear: { [LIN_ACME]: [lin("OPS-803")] }, shortcut: {} });
    expect((await watch(d)).errors).toEqual(["acme OPS-803: needs a repo"]);
    d.listBoards.mockResolvedValue([{ ...ACME, repos: { ...ACME.repos, "linear:OPS": GAMA } }, BETA_BOARD]);
    const out = await watch(d);
    expect(out).toEqual({ planned: ["OPS-803"], joined: [], errors: [] });
    expect(planned(d)[0]).toMatchObject({ ticket: "OPS-803", repo: GAMA });
  });
});

describe("watchIntake per board: the cap of 3 and the joins", () => {
  it("at most 3 new plans per board per call across its sources, Linear first; the rest wait; never twice", async () => {
    const d = deps({
      // PLANO-SEM-PAI P1: stories with no epic (an epic would join its plan id, AC5), on the key shortcut:*.
      boards: [{ ...ACME, repos: { ...ACME.repos, "shortcut:*": ALFA_API } }, BETA_BOARD],
      linear: { [LIN_ACME]: [lin("ACM-801"), lin("ACM-802"), lin("ACM-805"), lin("ACM-806")] },
      shortcut: { [SC_ACME]: [sc(811, null), sc(813, null)] },
    });
    expect((await watch(d)).planned).toEqual(["ACM-801", "ACM-802", "ACM-805"]);
    expect((await watch(d)).planned).toEqual(["ACM-806", "sc-811", "sc-813"]);
    expect((await watch(d)).planned).toEqual([]);
    expect(planned(d)).toHaveLength(6);
  });

  it("the cap is per board: two boards with auto intake each start 3", async () => {
    const beta = { ...BETA_BOARD, autoIntake: true };
    const d = deps({
      boards: [ACME, beta],
      linear: { [LIN_ACME]: ["ACM-801", "ACM-802", "ACM-805", "ACM-806"].map((t) => lin(t)), [LIN_BETA]: ["BET-851", "BET-852", "BET-853", "BET-854"].map((t) => lin(t)) },
      shortcut: {},
    });
    const out = await watch(d);
    expect(out.planned).toEqual(["ACM-801", "ACM-802", "ACM-805", "BET-851", "BET-852", "BET-853"]);
    expect(planned(d).filter((p) => p.account === "claude-beta").map((p) => p.repo)).toEqual([BETA, BETA, BETA]);
  });

  it("a ticket that already has a work order is skipped", async () => {
    const d = deps({
      states: [wo("ACM-801", { status: "running" }), wo("ACM-802-v2", { ticket: "ACM-802", folder: "ACM-802-v2" })],
      linear: { [LIN_ACME]: [lin("ACM-801"), lin("ACM-802"), lin("ACM-805")] },
      shortcut: {},
    });
    expect((await watch(d)).planned).toEqual(["ACM-805"]);
  });

  it("joins do not count toward the cap: 3 joins and 4 plain tickets give 3 joins and 3 plans", async () => {
    const parent = planRecord("ACM-414");
    const d = deps({
      states: [parent],
      linear: {
        [LIN_ACME]: [
          lin("ACM-821", { parent: "ACM-414" }),
          lin("ACM-801"),
          lin("ACM-822", { parent: "ACM-414" }),
          lin("ACM-802"),
          lin("ACM-805"),
          lin("ACM-823", { parent: "ACM-414" }),
          lin("ACM-806"),
        ],
      },
      shortcut: {},
    });
    const out = await watch(d);
    expect(out.joined).toEqual(["ACM-821", "ACM-822", "ACM-823"]);
    expect(out.planned).toEqual(["ACM-801", "ACM-802", "ACM-805"]);
    const [input, p] = d.joinPlan.mock.calls[0];
    expect(input).toMatchObject({ ticket: "ACM-821", account: "claude-acme2", autoIntake: true });
    expect(p).toBe("ACM-414");
  });

  it("a join needs no repo: a ticket of a planned parent in a team with no known repo joins with repo \"\" (none), with no `needs a repo` line", async () => {
    const d = deps({ states: [planRecord("ACM-414")], linear: { [LIN_ACME]: [lin("OPS-830", { parent: "ACM-414" })] }, shortcut: {} });
    expect(await watch(d)).toEqual({ planned: [], joined: ["OPS-830"], errors: [] });
    expect(d.joinPlan.mock.calls[0][0]).toMatchObject({ ticket: "OPS-830", repo: "" }); // point 4: the ticket's own repo or none
  });

  it("AC5: a ticket whose parent has no plan record joins the pending plan id (no Planner), no repo needed", async () => {
    const d = deps({ states: [], linear: { [LIN_ACME]: [lin("OPS-831", { parent: "ACM-415" })] }, shortcut: {} });
    expect(await watch(d)).toEqual({ planned: [], joined: ["OPS-831"], errors: [] });
    expect(d.planWorkOrder).not.toHaveBeenCalled();
    expect(d.joinPlan.mock.calls[0][1]).toBe("ACM-415");
  });
});

describe("watchIntake per board: errors", () => {
  it("a board with auto intake and no usable token: one line, no tracker request", async () => {
    const d = deps({ tokens: {} });
    const out = await watch(d);
    expect(out).toEqual({ planned: [], joined: [], errors: ["acme: auto intake is on, but the board has no usable Linear or Shortcut token"] });
    expect(tokensAsked(d)).toEqual([]);
  });

  it("a tracker error is one line naming the board and the tracker, never the token; the other source still plans", async () => {
    // PLANO-SEM-PAI P1: a story with no epic, so it gets a Planner (an epic would join its plan id, AC5).
    const d = deps({
      boards: [{ ...ACME, repos: { ...ACME.repos, "shortcut:*": ALFA_API } }, BETA_BOARD],
      linear: { [LIN_ACME]: new LinearError("auth", `Linear: bad key ${LIN_ACME}`) },
      shortcut: { [SC_ACME]: [sc(811, null)] },
    });
    const out = await watch(d);
    expect(out.errors).toEqual(["acme: Linear auth"]);
    expect(out.planned).toEqual(["sc-811"]);
    expect(JSON.stringify(out)).not.toContain(LIN_ACME);
  });

  it("a plan that fails is a line with the board and the ticket, and is not in planned", async () => {
    const d = deps({ shortcut: {} });
    d.planWorkOrder.mockResolvedValueOnce({ error: "hc_failed" } as never);
    const out = await watch(d);
    expect(out.planned).toEqual(["ACM-802"]);
    expect(out.errors).toEqual(["acme ACM-801: hc_failed"]);
  });
});

describe("watchIntake: boards next to the per-account path", () => {
  it("RNF6: an account of a board never takes the old path, though its client says autoIntake", async () => {
    const d = deps({ boards: [{ ...ACME, autoIntake: false }], clients: { "claude-acme": { autoIntake: true, repos: [ALFA] } }, linear: { [LIN_OLD]: [lin("ACM-880")] } });
    const out = await watch(d);
    expect(out).toEqual({ planned: [], joined: [], errors: [] });
    expect(d.linearToken).not.toHaveBeenCalledWith("claude-acme");
    expect(tokensAsked(d)).toEqual([]);
  });

  it("RNF6: an account in no board with autoIntake keeps today's path: its own token, its first repo", async () => {
    const d = deps({
      boards: [ACME],
      clients: { "claude-beta": { autoIntake: true, repos: [BETA, GAMA] } },
      linear: { [LIN_ACME]: [lin("ACM-801")], [LIN_OLD]: [lin("BET-890")] },
      shortcut: {},
    });
    const out = await watch(d);
    expect([...out.planned].sort()).toEqual(["ACM-801", "BET-890"]);
    expect(planned(d).find((p) => p.ticket === "BET-890")).toEqual({
      ticket: "BET-890",
      title: "Issue BET-890",
      url: "https://linear.app/acme/issue/BET-890/issue",
      account: "claude-beta",
      repo: BETA,
      request: "Issue BET-890 https://linear.app/acme/issue/BET-890/issue",
      autoIntake: true,
    });
    expect(d.linearToken).toHaveBeenCalledWith("claude-beta");
  });
});

describe("runner/main.ts wires the boards into the watch", () => {
  it("watchIntake gets listBoards, boardToken and weekUsed", () => {
    const src = readFileSync(fileURLToPath(new URL("../runner/main.ts", import.meta.url)), "utf8");
    const call = src.slice(src.indexOf("watchIntake({"), src.indexOf("}).catch", src.indexOf("watchIntake({")));
    expect(call).toMatch(/listBoards/);
    expect(call).toMatch(/boardToken/);
    expect(call).toMatch(/weekUsed/);
  });
});

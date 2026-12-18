// PLANO-SEM-PAI P1: joinPlan is now joinPlan(input, plan id); a parent work order is now a plan record (kind: plan).
// JIDOKA-TASKS B3 · lib/notifications.ts by board (RF6, RF10, RNF6; AC8, AC9).
// Contracts fixed here (the manifest tdd-b3.md has the full text):
// - getNotifications' deps gain three optional deps: `listBoards?: () => Promise<Board[]>`, `boardToken?: (board,
//   tracker) => Promise<string | null>`, `boardWorkspace?: (board, tracker) => Promise<{ name: string } | null>`.
//   Without listBoards (or with []) the groups are exactly today's (b3-safety-net.test.ts).
// - With boards: first one group per board that has a Linear board token, in listBoards order:
//   `{ board: <id>, name: <board name>, account: <the board's first account>, workspace: <boardWorkspace(id, "linear")
//   name, else null>, state, items }`, fetched with the board's token (same 60 s cache, same states, same workOrder
//   link). Then one group per account in NO board, in listAccounts order, in today's shape `{ account, workspace,
//   state, items }` (no board or name key). A board without a Linear token has no group; its accounts have none either,
//   and their per-account tokens are never read. `account` stays so the page's keys, filter and badge keep working.
// - planNotificationItem accepts `{ board: string; id: string; account?: string; headers }`: the owner check first; an
//   unknown board, a board without a Linear token, or a notification that is not found again in the board's
//   notifications (or not an issue, or with a work order) -> `not_found`; the issue from resolveUrl; the account: the
//   input's when it belongs to the board, `unknown_account` when it does not, else pickAccount(board, week used from
//   `readLimits`), null -> `no_account`; a parent with a plan -> joinPlan (no repo needed); else repo =
//   repoFor(board, repoKey("linear", issue.team)), null -> `unknown_repo`; planWorkOrder({ ticket, title, url, account,
//   repo, request, autoIntake: false }). The plan deps gain `readLimits?`. With `account` and no `board`: today's path.
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Board } from "../lib/boards";
import type { Notification } from "../lib/linear";
import type { State } from "../lib/sources/states";
import { planRecord, ticketWo, wo } from "./runner-fixtures";

type Mod = { getNotifications: (deps: unknown) => Promise<Record<string, unknown>[]>; planNotificationItem: (input: unknown, deps: unknown) => Promise<unknown> };
let mod: Mod;

const LIN_ACME = "test-token-aaaa7777";
const LIN_OLD = "test-token-aaaa8888"; // a per-account token
const LIN_BETA = "test-token-aaaa9999";
const T0 = Date.parse("2026-12-08T12:00:00-03:00");
const LOCAL = { host: "127.0.0.1:4400" };
const NON_OWNER = { "tailscale-user-login": "someone@example.com", host: "dashboard-host.tail00000.ts.net" };
const ALFA = "/Users/dev/www/app-alfa";
const ALFA_API = "/Users/dev/www/app-alfa-api";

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
const ACME = board("acme", { accounts: ["claude-acme", "claude-acme2"], repos: { "linear:ACM": ALFA }, defaultRepos: [ALFA, ALFA_API] });
const GAMA = board("gama", { accounts: ["claude-gama"] }); // no Linear token

const n = (id: string, ref: string | null, kind: Notification["kind"] = "issue"): Notification => ({
  id,
  type: kind === "issue" ? "issueMention" : "projectUpdateCreated",
  category: kind === "issue" ? "mentions" : "postsAndUpdates",
  createdAt: new Date("2026-12-08T11:00:00-03:00"),
  read: false,
  actor: "Alex",
  kind,
  ref,
  title: ref ? `Title of ${ref}` : null,
  url: ref ? `https://linear.app/acme/issue/${ref}/title-of-it` : null,
  comment: null,
});
const ACME_ITEMS = [n("n-901", "ACM-901"), n("n-902", "OPS-902"), n("n-903", "ACM-903"), n("n-904", "ACM-904")];
const BETA_ITEMS = [n("b-910", "BET-910")];
const PARENT: Record<string, string | null> = { "ACM-903": "ACM-414" };

function deps(o: { boards?: Board[]; week?: Record<string, number>; states?: State[] } = {}) {
  const lists: Record<string, Notification[]> = { [LIN_ACME]: ACME_ITEMS, [LIN_BETA]: BETA_ITEMS, [LIN_OLD]: [n("o-1", "ACM-990")] };
  const week = o.week ?? { "claude-acme": 60, "claude-acme2": 10 };
  const fetched: string[] = [];
  const resolveUrl = vi.fn(async (url: string) => {
    const hit = ACME_ITEMS.find((x) => x.url === url);
    return hit?.ref ? { kind: "issue", identifier: hit.ref, title: hit.title, url: hit.url, team: hit.ref.split("-")[0], project: null, parent: PARENT[hit.ref] ?? null } : null;
  });
  return {
    listAccounts: vi.fn(async () => ["claude", "claude-acme", "claude-acme2", "claude-beta", "claude-gama"].map((name) => ({ name, configDir: `/Users/dev/.${name}`, default: name === "claude" }))),
    linearToken: vi.fn(async (a: string) => ({ "claude-acme": LIN_OLD, "claude-beta": LIN_BETA, "claude-gama": LIN_OLD })[a] ?? null),
    linearWorkspace: vi.fn(async (a: string) => (a === "claude-beta" ? { name: "Beta", urlKey: "beta" } : a === "claude" ? null : { name: "Old", urlKey: "old" })),
    shortcutToken: vi.fn(async () => null),
    createLinear: vi.fn(({ token }: { token: string }) => ({
      notifications: vi.fn(async () => {
        fetched.push(token);
        return lists[token] ?? [];
      }),
      resolveUrl,
    })),
    readStates: vi.fn(async () => o.states ?? [planRecord("ACM-414"), wo("ACM-904", { status: "planning" })]),
    now: vi.fn(() => T0),
    listBoards: vi.fn(async () => o.boards ?? [ACME, GAMA]),
    boardToken: vi.fn(async (b: string, tracker: string) => (b === "acme" && tracker === "linear" ? LIN_ACME : null)),
    boardWorkspace: vi.fn(async (b: string, tracker: string) => (b === "acme" && tracker === "linear" ? { name: "Acme", urlKey: "acme" } : null)),
    readLimits: vi.fn(async () => Object.entries(week).map(([account, used]) => ({ account, week: { used, resetsAt: null }, fiveHour: null, at: null, stale: false }))),
    intakeRepo: vi.fn(async () => ALFA_API),
    planWorkOrder: vi.fn(async (i: { ticket: string }) => ({ ok: true, id: i.ticket, address: "t70" })),
    joinPlan: vi.fn(async (i: { ticket: string }, plan: string) => ({ ok: true, id: i.ticket, joined: plan })),
    fetched,
    resolveUrl,
  };
}
type D = ReturnType<typeof deps>;

beforeEach(async () => {
  vi.resetModules();
  mod = (await import("../lib/notifications")) as unknown as Mod;
});

describe("getNotifications by board", () => {
  it("one group per board with a Linear token, with the board's token, then the accounts in no board as today", async () => {
    const d = deps();
    const out = await mod.getNotifications(d);
    expect(out).toEqual([
      { board: "acme", name: "Acme", account: "claude-acme", workspace: "Acme", state: "ok", items: ACME_ITEMS.map((i) => ({ ...i, workOrder: i.ref === "ACM-904" ? "ACM-904" : null })) },
      { account: "claude", workspace: null, state: "no_token", items: [] },
      { account: "claude-beta", workspace: "Beta", state: "ok", items: BETA_ITEMS.map((i) => ({ ...i, workOrder: null })) },
    ]);
  });

  it("the accounts of a board never read their per-account token; a board without a Linear token has no group", async () => {
    const d = deps();
    await mod.getNotifications(d);
    for (const a of ["claude-acme", "claude-acme2", "claude-gama"]) expect(d.linearToken).not.toHaveBeenCalledWith(a);
    expect(d.fetched.sort()).toEqual([LIN_ACME, LIN_BETA].sort());
  });

  it("a board whose Linear refuses the token is `auth`; the others are still ok", async () => {
    const { LinearError } = await import("../lib/linear");
    const d = deps();
    d.createLinear.mockImplementation(({ token }: { token: string }) => ({
      notifications: vi.fn(async () => {
        if (token === LIN_ACME) throw new LinearError("auth", "Linear: Authentication required");
        return BETA_ITEMS;
      }),
      resolveUrl: d.resolveUrl,
    }));
    const out = await mod.getNotifications(d);
    expect(out[0]).toEqual({ board: "acme", name: "Acme", account: "claude-acme", workspace: "Acme", state: "auth", items: [] });
    expect(out.find((g) => g.account === "claude-beta")?.state).toBe("ok");
  });

  it("unreadCount counts the board groups too", async () => {
    const all = (await import("../lib/notifications")) as unknown as { unreadCount: (g: unknown) => number };
    expect(all.unreadCount(await mod.getNotifications(deps()))).toBe(ACME_ITEMS.length + BETA_ITEMS.length);
  });

  it("the real defaults read the boards: lib/notifications.ts wires listBoards, boardToken and boardWorkspace", () => {
    const src = readFileSync(fileURLToPath(new URL("../lib/notifications.ts", import.meta.url)), "utf8");
    const defaults = src.slice(src.indexOf("const DEFAULTS"), src.indexOf(";", src.indexOf("const DEFAULTS")));
    for (const name of ["listBoards", "boardToken", "boardWorkspace"]) expect(defaults).toContain(name);
  });
});

const plan = (input: Record<string, unknown>, d: D) => mod.planNotificationItem({ headers: LOCAL, ...input }, d);
const nothingPlanned = (d: D) => {
  expect(d.planWorkOrder).not.toHaveBeenCalled();
  expect(d.joinPlan).not.toHaveBeenCalled();
};

describe("planNotificationItem with a board group", () => {
  // Kept behavior with the board input: passes before B3 too (the owner check already comes first).
  it("the owner check first: forbidden, nothing read", async () => {
    const d = deps();
    expect(await mod.planNotificationItem({ board: "acme", id: "n-901", headers: NON_OWNER }, d)).toEqual({ error: "forbidden" });
    for (const f of [d.listBoards, d.boardToken, d.createLinear, d.readStates, d.readLimits, d.planWorkOrder, d.joinPlan]) expect(f).not.toHaveBeenCalled();
  });

  it("AC8 / AC9: the board's token finds the row again; pickAccount's account; repoFor(board, linear:<team>); autoIntake false", async () => {
    const d = deps();
    expect(await plan({ board: "acme", id: "n-901", title: "Injected", url: "https://evil.example.com/x" }, d)).toEqual({ ok: true, id: "ACM-901", address: "t70" });
    expect(d.planWorkOrder.mock.calls[0][0]).toEqual({
      ticket: "ACM-901",
      title: "Title of ACM-901",
      url: "https://linear.app/acme/issue/ACM-901/title-of-it",
      account: "claude-acme2",
      repo: ALFA,
      request: "Title of ACM-901 https://linear.app/acme/issue/ACM-901/title-of-it",
      autoIntake: false,
    });
    expect(d.fetched).toEqual([LIN_ACME]);
    expect(d.intakeRepo).not.toHaveBeenCalled();
  });

  it("AC8: an account of the board that the user chose is kept; one outside the board is unknown_account", async () => {
    const d = deps();
    expect(await plan({ board: "acme", account: "claude-acme", id: "n-901" }, d)).toEqual({ ok: true, id: "ACM-901", address: "t70" });
    expect(d.planWorkOrder.mock.calls[0][0]).toMatchObject({ account: "claude-acme" });
    expect(await plan({ board: "acme", account: "claude-beta", id: "n-901" }, d)).toEqual({ error: "unknown_account" });
    expect(d.planWorkOrder).toHaveBeenCalledTimes(1);
  });

  it("AC8: every account of the board at its weekly limit: no_account, nothing planned", async () => {
    const d = deps({ week: { "claude-acme": 100, "claude-acme2": 100 } });
    expect(await plan({ board: "acme", id: "n-901" }, d)).toEqual({ error: "no_account" });
    nothingPlanned(d);
  });

  it("AC9: a team the board has no repo for: unknown_repo, nothing planned", async () => {
    const d = deps();
    expect(await plan({ board: "acme", id: "n-902" }, d)).toEqual({ error: "unknown_repo" });
    nothingPlanned(d);
  });

  it("a parent with a plan: joinPlan, with no repo needed", async () => {
    const d = deps({ boards: [{ ...ACME, repos: {} }, GAMA] });
    expect(await plan({ board: "acme", id: "n-903" }, d)).toEqual({ ok: true, id: "ACM-903", joined: "ACM-414" });
    expect(d.joinPlan.mock.calls[0][0]).toMatchObject({ ticket: "ACM-903", account: "claude-acme2", autoIntake: false });
  });

  it.each([
    ["an unknown board", { board: "zeta", id: "n-901" }],
    ["a board without a Linear token", { board: "gama", id: "n-901" }],
    ["an id the board's notifications do not have", { board: "acme", id: "b-910" }],
    ["an issue that already has a work order", { board: "acme", id: "n-904" }],
  ])("%s: not_found, nothing planned", async (_, input) => {
    const d = deps();
    expect(await plan(input, d)).toEqual({ error: "not_found" });
    nothingPlanned(d);
  });
});

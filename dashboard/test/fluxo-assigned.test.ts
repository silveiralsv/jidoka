// JIDOKA-FLUXO F3 · AC8 (RF2): the tickets assigned to you that have no work order yet, per account, with Planejar.
// New module lib/assigned.ts (deps injected like runner/intake.ts watchIntake's; nothing here touches the disk):
// - `listAssigned(deps?: AssignedDeps): Promise<AssignedGroup[]>`
//   AssignedDeps = { listAccounts; linearToken(account); createLinear; shortcutToken(account); createShortcut;
//                    readStates; now: () => number }
//   AssignedGroup = { account: string; items: AssignedItem[]; errors: string[] }
//   AssignedItem = { tracker: "linear" | "shortcut"; identifier; title; url; updatedAt: Date | null; joins: string | null }
//   One group per account with a Linear and/or a Shortcut token, in listAccounts order; no token, no group. Items: the
//   Linear myTodo() then the Shortcut myTodo(), each in its order, minus the tickets that already have a work order (a
//   state whose ticket or folder is the identifier). joins = the ticket of lib/parent-match.ts findParent(item, states),
//   else null. A failed tracker is one line in errors that names the tracker ("Linear" or "Shortcut") and never a
//   token; the other tracker's items still come.
//   A cache of 60 s per account for the trackers' answers (deps.now): a refresh within 60 s asks no tracker, 60 s later
//   it asks again; a failed tracker is not cached. The states are read on every call, so a ticket planned meanwhile
//   leaves the list at once.
// - `planAssignedTicket(input: { account; tracker; identifier; headers }, deps?: AssignedDeps & { readClientSettings;
//   planWorkOrder(input); joinParent(input, parent) }): Promise<IntakeResult | JoinResult | { error }>`
//   The owner check first (canSend, as planFromLink): `forbidden`, nothing read. Then the ticket is taken again from the
//   account's tracker list (the cache, else myTodo): never a title or URL from the browser. Not in the list (unknown
//   ticket, wrong tracker, or it already has a work order): `not_found`. Unknown account: `unknown_account`. An account
//   without a repo: `unknown_repo`. Else the join-or-plan path of planFromLink, on the account's FIRST repo, with
//   autoIntake false: findParent -> joinParent(input, parent), else planWorkOrder(input). input = { ticket, title, url,
//   account, repo, request: "<title> <url>", autoIntake: false }.
// - The server action `planAssigned({ account, tracker, identifier })` in app/actions.ts calls planAssignedTicket with
//   the request headers (actions.test.ts and actions-auth.test.ts check every exported action for the owner check).
// The module is loaded fresh per test (vi.resetModules), so the module-level cache starts empty and each test fails on
// its own until lib/assigned.ts exists.
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { ClientSettings } from "../lib/client-settings";
import { LinearError, type TodoIssue } from "../lib/linear";
import { ShortcutError, type TodoStory } from "../lib/shortcut";
import type { State } from "../lib/sources/states";
import { wo } from "./runner-fixtures";

type Item = { tracker: "linear" | "shortcut"; identifier: string; title: string; url: string; updatedAt: Date | null; joins: string | null };
type Group = { account: string; items: Item[]; errors: string[] };
type Mod = {
  listAssigned: (deps: unknown) => Promise<Group[]>;
  planAssignedTicket: (input: unknown, deps: unknown) => Promise<unknown>;
};
const mod = async () => (await import("../lib/assigned")) as unknown as Mod;

const LIN_ACME = "test-token-aaaaaaaaWXYZ";
const SC_ACME = "test-token-bbbbbbbbQRST";
const LIN_BETA = "test-token-ccccccccMNOP";
const LOCAL = { host: "127.0.0.1:4400" };
const ACCOUNTS = [
  { name: "claude", configDir: "/Users/dev/.claude", default: true },
  { name: "claude-acme", configDir: "/Users/dev/.claude-acme", default: false },
  { name: "claude-beta", configDir: "/Users/dev/.claude-beta", default: false },
];
const T0 = Date.parse("2026-12-08T12:00:00-03:00");

const issue = (identifier: string, o: Partial<TodoIssue> = {}): TodoIssue => ({
  id: `id-${identifier}`,
  identifier,
  title: `Work on ${identifier}`,
  url: `https://linear.app/acme/issue/${identifier}/work`,
  team: identifier.split("-")[0],
  project: null,
  parent: null,
  updatedAt: new Date("2026-12-08T09:00:00-03:00"),
  ...o,
});
const story = (id: number, o: Partial<TodoStory> = {}): TodoStory => ({
  identifier: `sc-${id}`,
  title: `Story ${id}`,
  url: `https://app.shortcut.com/acme/story/${id}/story-${id}`,
  updatedAt: null,
  epic: null,
  parent: null,
  ...o,
});
const parentState = (ticket: string, status = "ready") => wo(ticket, { shape: "parent", status });

type Opts = {
  tokens?: { linear?: Record<string, string>; shortcut?: Record<string, string> };
  linear?: Record<string, TodoIssue[] | Error>; // by token
  shortcut?: Record<string, TodoStory[] | Error>;
  states?: State[];
  repos?: Record<string, string[]>;
};

function deps(o: Opts = {}) {
  const tokens = o.tokens ?? { linear: { "claude-acme": LIN_ACME, "claude-beta": LIN_BETA }, shortcut: { "claude-acme": SC_ACME } };
  const linear = o.linear ?? {
    [LIN_ACME]: [issue("ACM-452"), issue("ACM-453", { parent: "ACM-414" }), issue("ACM-440")],
    [LIN_BETA]: [issue("BET-95", { url: "https://linear.app/beta/issue/BET-95/work" })],
  };
  const shortcut = o.shortcut ?? { [SC_ACME]: [story(101), story(102, { epic: "sc-epic-7", updatedAt: new Date("2026-12-07T10:00:00-03:00") })] };
  let states = o.states ?? [parentState("ACM-414"), wo("ACM-440", { status: "planning" })];
  const answer = <T>(v: T[] | Error | undefined) => (v instanceof Error ? Promise.reject(v) : Promise.resolve(v ?? []));
  const linearTodo = vi.fn(async (token: string) => answer(linear[token]));
  const shortcutTodo = vi.fn(async (token: string) => answer(shortcut[token]));
  const now = { value: T0 };
  const settings: ClientSettings = {
    client: (a: string) => ({ repos: (o.repos ?? { "claude-acme": ["/Users/dev/www/app-alfa", "/Users/dev/www/app-beta"], "claude-beta": ["/Users/dev/www/app-beta"] })[a] ?? [], maxParallel: 3, autoIntake: false, onPrOpen: null }),
    repoClient: new Map(),
    onPrOpen: () => null,
    postPrSkill: () => null,
  };
  const d = {
    listAccounts: vi.fn(async () => ACCOUNTS),
    linearToken: vi.fn(async (a: string) => tokens.linear?.[a] ?? null),
    shortcutToken: vi.fn(async (a: string) => tokens.shortcut?.[a] ?? null),
    createLinear: vi.fn(({ token }: { token: string }) => ({ myTodo: () => linearTodo(token), viewer: vi.fn(), notifications: vi.fn(), resolveUrl: vi.fn() })),
    createShortcut: vi.fn(({ token }: { token: string }) => ({ myTodo: () => shortcutTodo(token), member: vi.fn(), resolveUrl: vi.fn() })),
    readStates: vi.fn(async () => states),
    now: vi.fn(() => now.value),
    readClientSettings: vi.fn(async () => settings),
    planWorkOrder: vi.fn(async (i: { ticket: string }) => ({ ok: true, id: i.ticket, address: "t50" })),
    joinParent: vi.fn(async (i: { ticket: string }, p: State) => ({ ok: true, id: i.ticket, joined: p.ticket })),
  };
  return { d, linearTodo, shortcutTodo, now, setStates: (s: State[]) => (states = s) };
}

beforeEach(() => vi.resetModules());

const ids = (g: Group | undefined) => g?.items.map((i) => i.identifier);

// ---------- listAssigned ----------

describe("AC8: listAssigned, the groups and the items", () => {
  it("AC8: one group per account with a token, in listAccounts order; an account without a token has no group", async () => {
    const { d } = deps();
    const out = await (await mod()).listAssigned(d);
    expect(out.map((g) => g.account)).toEqual(["claude-acme", "claude-beta"]);
  });

  it("AC8: the items: Linear then Shortcut, each in its order, with tracker, identifier, title, url, updatedAt and joins", async () => {
    const { d } = deps();
    const acme = (await (await mod()).listAssigned(d)).find((g) => g.account === "claude-acme")!;
    expect(acme).toEqual({
      account: "claude-acme",
      errors: [],
      items: [
        { tracker: "linear", identifier: "ACM-452", title: "Work on ACM-452", url: "https://linear.app/acme/issue/ACM-452/work", updatedAt: new Date("2026-12-08T09:00:00-03:00"), joins: null },
        { tracker: "linear", identifier: "ACM-453", title: "Work on ACM-453", url: "https://linear.app/acme/issue/ACM-453/work", updatedAt: new Date("2026-12-08T09:00:00-03:00"), joins: "ACM-414" },
        { tracker: "shortcut", identifier: "sc-101", title: "Story 101", url: "https://app.shortcut.com/acme/story/101/story-101", updatedAt: null, joins: null },
        { tracker: "shortcut", identifier: "sc-102", title: "Story 102", url: "https://app.shortcut.com/acme/story/102/story-102", updatedAt: new Date("2026-12-07T10:00:00-03:00"), joins: null },
      ],
    });
  });

  it("AC8: an account with only a Shortcut token has a group with its stories", async () => {
    const { d } = deps({ tokens: { shortcut: { claude: SC_ACME } } });
    const out = await (await mod()).listAssigned(d);
    expect(out.map((g) => [g.account, ids(g)])).toEqual([["claude", ["sc-101", "sc-102"]]]);
  });

  it("AC8: no account with a token: no group, no tracker call", async () => {
    const { d, linearTodo, shortcutTodo } = deps({ tokens: {} });
    expect(await (await mod()).listAssigned(d)).toEqual([]);
    expect(linearTodo).not.toHaveBeenCalled();
    expect(shortcutTodo).not.toHaveBeenCalled();
  });

  it("AC8: a ticket that has a work order (a state with that ticket, or that folder) is left out", async () => {
    const { d } = deps({ states: [wo("ACM-440"), wo("ACM-452-old", { ticket: "ACM-452-old", folder: "ACM-452" }), wo("sc-old", { ticket: "sc-101", folder: "sc-old" })] });
    const acme = (await (await mod()).listAssigned(d)).find((g) => g.account === "claude-acme");
    expect(ids(acme)).toEqual(["ACM-453", "sc-102"]);
  });

  it("RF3: joins is the ticket of the parent work order: a parent issue, a Linear project, a Shortcut epic; null when that parent is done", async () => {
    const { d } = deps({
      linear: {
        [LIN_ACME]: [issue("ACM-461", { parent: "ACM-414" }), issue("ACM-462", { project: "Quotes redesign" }), issue("ACM-463", { parent: "ACM-499" })],
      },
      shortcut: { [SC_ACME]: [story(103, { epic: "sc-epic-7" }), story(104, { parent: "sc-55" })] },
      states: [parentState("ACM-414"), parentState("P-QUOTES-REDESIGN", "waiting_approval"), parentState("sc-epic-7", "running"), parentState("sc-55", "done")],
    });
    const acme = (await (await mod()).listAssigned(d)).find((g) => g.account === "claude-acme")!;
    expect(acme.items.map((i) => [i.identifier, i.joins])).toEqual([
      ["ACM-461", "ACM-414"],
      ["ACM-462", "P-QUOTES-REDESIGN"],
      ["ACM-463", null],
      ["sc-103", "sc-epic-7"],
      ["sc-104", null],
    ]);
  });
});

describe("AC8: listAssigned, a tracker that fails", () => {
  it.each([
    ["Linear", new LinearError("auth", "Authentication required"), "linear"],
    ["Linear", new Error("socket hang up"), "linear"],
    ["Shortcut", new ShortcutError("rate_limited", "Too many requests"), "shortcut"],
  ] as const)("AC8: %s fails (%s): one error line naming %s, the other tracker's items still come, no token in the result", async (name, err, tracker) => {
    const { d } = deps(tracker === "linear" ? { linear: { [LIN_ACME]: err, [LIN_BETA]: [issue("BET-95")] } } : { shortcut: { [SC_ACME]: err } });
    const out = await (await mod()).listAssigned(d);
    const acme = out.find((g) => g.account === "claude-acme")!;
    expect(acme.errors).toHaveLength(1);
    expect(acme.errors[0]).toContain(name);
    expect(acme.items.length).toBeGreaterThan(0);
    expect(acme.items.every((i) => i.tracker !== tracker)).toBe(true);
    expect(ids(out.find((g) => g.account === "claude-beta"))).toEqual(["BET-95"]);
    const text = JSON.stringify(out);
    for (const token of [LIN_ACME, SC_ACME, LIN_BETA]) expect(text).not.toContain(token.slice(-8));
  });
});

describe("AC8: listAssigned, the cache of 60 s per account", () => {
  it("AC8: a refresh 59 s later asks no tracker; 61 s later it asks again", async () => {
    const { d, linearTodo, shortcutTodo, now } = deps();
    const { listAssigned } = await mod();
    const first = await listAssigned(d);
    expect(linearTodo).toHaveBeenCalledTimes(2); // claude-acme and claude-beta
    expect(shortcutTodo).toHaveBeenCalledTimes(1);

    now.value = T0 + 59_000;
    expect(await listAssigned(d)).toEqual(first);
    expect(linearTodo).toHaveBeenCalledTimes(2);
    expect(shortcutTodo).toHaveBeenCalledTimes(1);

    now.value = T0 + 61_000;
    await listAssigned(d);
    expect(linearTodo).toHaveBeenCalledTimes(4);
    expect(shortcutTodo).toHaveBeenCalledTimes(2);
  });

  it("AC8: a failed tracker is not cached: the next refresh asks it again", async () => {
    const o = deps({ linear: { [LIN_ACME]: new LinearError("network", "fetch failed"), [LIN_BETA]: [] } });
    const { listAssigned } = await mod();
    await listAssigned(o.d);
    const asked = o.linearTodo.mock.calls.filter(([t]) => t === LIN_ACME).length;
    o.now.value = T0 + 1_000;
    await listAssigned(o.d);
    expect(o.linearTodo.mock.calls.filter(([t]) => t === LIN_ACME).length).toBe(asked + 1);
  });

  it("AC8: the states are read on every call: a ticket planned within the 60 s leaves the list without a tracker call", async () => {
    const { d, linearTodo, now, setStates } = deps();
    const { listAssigned } = await mod();
    const before = (await listAssigned(d)).find((g) => g.account === "claude-acme");
    expect(ids(before)).toContain("ACM-452");
    setStates([parentState("ACM-414"), wo("ACM-440"), wo("ACM-452", { status: "planning" })]);
    now.value = T0 + 5_000;
    const after = (await listAssigned(d)).find((g) => g.account === "claude-acme");
    expect(ids(after)).not.toContain("ACM-452");
    expect(linearTodo).toHaveBeenCalledTimes(2);
  });
});

// ---------- planAssignedTicket ----------

const NON_OWNER = { "tailscale-user-login": "someone@example.com", host: "dashboard-host.tail00000.ts.net" };

describe("AC8: planAssignedTicket, the Planejar of an assigned ticket", () => {
  it("AC8: a visitor who is not the owner gets forbidden, before anything is read or planned", async () => {
    const { d, linearTodo, shortcutTodo } = deps();
    const r = await (await mod()).planAssignedTicket({ account: "claude-acme", tracker: "linear", identifier: "ACM-452", headers: NON_OWNER }, d);
    expect(r).toEqual({ error: "forbidden" });
    for (const f of [d.listAccounts, d.readStates, d.linearToken, d.shortcutToken, d.planWorkOrder, d.joinParent, linearTodo, shortcutTodo]) expect(f).not.toHaveBeenCalled();
  });

  it("AC8: a ticket without a parent: planWorkOrder on the account's first repo, autoIntake false, title and url from the tracker", async () => {
    const { d } = deps();
    const r = await (await mod()).planAssignedTicket(
      { account: "claude-acme", tracker: "linear", identifier: "ACM-452", headers: LOCAL, title: "Injected title", url: "https://evil.example.com/x" },
      d,
    );
    expect(r).toEqual({ ok: true, id: "ACM-452", address: "t50" });
    expect(d.joinParent).not.toHaveBeenCalled();
    expect(d.planWorkOrder).toHaveBeenCalledTimes(1);
    expect(d.planWorkOrder.mock.calls[0][0]).toMatchObject({
      ticket: "ACM-452",
      title: "Work on ACM-452",
      url: "https://linear.app/acme/issue/ACM-452/work",
      account: "claude-acme",
      repo: "/Users/dev/www/app-alfa",
      request: "Work on ACM-452 https://linear.app/acme/issue/ACM-452/work",
      autoIntake: false,
    });
  });

  it("RF3: a ticket whose parent has a plan joins it: joinParent(input, the parent's state), no Planner", async () => {
    const { d } = deps();
    const r = await (await mod()).planAssignedTicket({ account: "claude-acme", tracker: "linear", identifier: "ACM-453", headers: LOCAL }, d);
    expect(r).toEqual({ ok: true, id: "ACM-453", joined: "ACM-414" });
    expect(d.planWorkOrder).not.toHaveBeenCalled();
    expect(d.joinParent).toHaveBeenCalledTimes(1);
    const [input, parent] = d.joinParent.mock.calls[0];
    expect(input).toMatchObject({ ticket: "ACM-453", account: "claude-acme", repo: "/Users/dev/www/app-alfa", autoIntake: false });
    expect(parent.ticket).toBe("ACM-414");
  });

  it("AC8: a Shortcut story plans the same way", async () => {
    const { d } = deps();
    expect(await (await mod()).planAssignedTicket({ account: "claude-acme", tracker: "shortcut", identifier: "sc-101", headers: LOCAL }, d)).toEqual({ ok: true, id: "sc-101", address: "t50" });
    expect(d.planWorkOrder.mock.calls[0][0]).toMatchObject({ ticket: "sc-101", title: "Story 101", url: "https://app.shortcut.com/acme/story/101/story-101", autoIntake: false });
  });

  it.each([
    ["a ticket not assigned to the account", { account: "claude-acme", tracker: "linear", identifier: "ACM-999" }],
    ["the wrong tracker", { account: "claude-acme", tracker: "shortcut", identifier: "ACM-452" }],
    ["a ticket that already has a work order", { account: "claude-acme", tracker: "linear", identifier: "ACM-440" }],
    ["another account's ticket", { account: "claude-acme", tracker: "linear", identifier: "BET-95" }],
  ])("AC8: %s: not_found, nothing planned", async (_, input) => {
    const { d } = deps();
    expect(await (await mod()).planAssignedTicket({ ...input, headers: LOCAL }, d)).toEqual({ error: "not_found" });
    expect(d.planWorkOrder).not.toHaveBeenCalled();
    expect(d.joinParent).not.toHaveBeenCalled();
  });

  it("AC8: an unknown account: unknown_account; an account without a repo: unknown_repo; nothing planned", async () => {
    const { d } = deps({ repos: {} });
    const m = await mod();
    expect(await m.planAssignedTicket({ account: "claude-gama", tracker: "linear", identifier: "ACM-452", headers: LOCAL }, d)).toEqual({ error: "unknown_account" });
    expect(await m.planAssignedTicket({ account: "claude-acme", tracker: "linear", identifier: "ACM-452", headers: LOCAL }, d)).toEqual({ error: "unknown_repo" });
    expect(d.planWorkOrder).not.toHaveBeenCalled();
    expect(d.joinParent).not.toHaveBeenCalled();
  });
});

// Safety net of JIDOKA-FLUXO "planejar vários": the batch (lib/plan-many.ts runMany) reads a `{ error }` result as a
// failure with that code and anything else as done, so the result of planWorkOrder / joinParent comes back as it is.
describe("planAssignedTicket returns the plan's or the join's own result (the batch reads it)", () => {
  it.each([["exists"], ["hc_failed"], ["unknown_repo"]] as const)("a planWorkOrder error %s comes back as { error }", async (code) => {
    const { d } = deps();
    d.planWorkOrder.mockResolvedValueOnce({ error: code } as never);
    expect(await (await mod()).planAssignedTicket({ account: "claude-acme", tracker: "linear", identifier: "ACM-452", headers: LOCAL }, d)).toEqual({ error: code });
  });

  it("a joinParent error comes back as { error }", async () => {
    const { d } = deps();
    d.joinParent.mockResolvedValueOnce({ error: "exists" } as never);
    expect(await (await mod()).planAssignedTicket({ account: "claude-acme", tracker: "linear", identifier: "ACM-453", headers: LOCAL }, d)).toEqual({ error: "exists" });
  });

  it("a plan's ok result is returned as the same object", async () => {
    const { d } = deps();
    const ok = { ok: true, id: "ACM-452", address: "t77" };
    d.planWorkOrder.mockResolvedValueOnce(ok as never);
    expect(await (await mod()).planAssignedTicket({ account: "claude-acme", tracker: "linear", identifier: "ACM-452", headers: LOCAL }, d)).toBe(ok);
  });
});

// ---------- the client filter ----------

describe("AC8: the client filter applies to the assigned groups", () => {
  it("AC8: filterNotifications keeps the account's assigned group (\"all\": every group; null: none)", async () => {
    const { d } = deps();
    const groups = await (await mod()).listAssigned(d);
    const { filterNotifications } = await import("../lib/notifications");
    const filter = filterNotifications as unknown as (g: Group[], c: string | null) => Group[];
    expect(filter(groups, "all").map((g) => g.account)).toEqual(["claude-acme", "claude-beta"]);
    expect(filter(groups, "claude-beta").map((g) => g.account)).toEqual(["claude-beta"]);
    expect(filter(groups, null)).toEqual([]);
  });
});

// ---------- the server action ----------

describe("AC8: the server action", () => {
  it("AC8: app/actions.ts exports planAssigned, which calls planAssignedTicket with the request headers", async () => {
    const { readFileSync } = await import("node:fs");
    const src = readFileSync(new URL("../app/actions.ts", import.meta.url), "utf8");
    expect(src).toMatch(/export async function planAssigned\s*\(/);
    expect(src).toMatch(/planAssignedTicket\s*\(/);
  });
});

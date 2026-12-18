// JIDOKA-ENXUTO CLIENT-FILTER · RF1: the same client filter on Work orders, Chats and Notificações.
// - lib/clients.ts (new):
//   - clientList({ accounts, workOrders }): the sidebar's list. Every account (also one without work orders: count 0),
//     plus any work-order client that is not an account, sorted by name; the null entry ("no client") last, and only
//     when it has work orders. count = the work-order count (boardOf's `clients`).
//   - matchesClient(account, client): "all" matches everything; null matches only null; a name matches exactly.
// - lib/chat-view.ts: filterChats(chats, client) by Chat.account (matchesClient); filterBars(bars, client): "all" every
//   bar, an account only its bar, null none.
// - lib/notifications.ts: filterNotifications(groups, client): "all" every group, an account only its group, null
//   none. unreadCount (the sidebar badge) stays global: it is not filtered.
// Modules are loaded per test, so each test fails on its own.
import { describe, expect, it } from "vitest";
import type { AccountBar } from "../lib/chat-view";
import type { Chat } from "../lib/chats";
import type { NotificationGroup } from "../lib/notifications";
import type { Status } from "../lib/status";
import type { WorkOrder } from "../lib/work-orders";

type Entry = { name: string | null; count: number };
type Client = string | null;
type Clients = {
  clientList: (input: { accounts: string[]; workOrders: Entry[] }) => Entry[];
  matchesClient: (account: string | null, client: Client) => boolean;
};
const clients = async () => (await import("../lib/clients")) as unknown as Clients;
const view = async () =>
  (await import("../lib/chat-view")) as unknown as typeof import("../lib/chat-view") & {
    filterChats: (chats: readonly Chat[], client: Client) => Chat[];
    filterBars: (bars: readonly AccountBar[], client: Client) => AccountBar[];
  };
const notes = async () =>
  (await import("../lib/notifications")) as unknown as typeof import("../lib/notifications") & {
    filterNotifications: (groups: NotificationGroup[], client: Client) => NotificationGroup[];
  };

// ---------- clientList ----------

describe("RF1: clientList, the sidebar's clients", () => {
  it("RF1: every account, also one without work orders (count 0), sorted by name", async () => {
    const { clientList } = await clients();
    expect(
      clientList({
        accounts: ["claude-beta", "claude", "claude-acme"],
        workOrders: [
          { name: "claude-acme", count: 7 },
          { name: "claude-beta", count: 3 },
        ],
      }),
    ).toEqual([
      { name: "claude", count: 0 },
      { name: "claude-acme", count: 7 },
      { name: "claude-beta", count: 3 },
    ]);
  });

  it("RF1: a work-order client that is not an account is listed too, in name order", async () => {
    const { clientList } = await clients();
    expect(
      clientList({
        accounts: ["claude", "claude-beta"],
        workOrders: [
          { name: "claude-acme", count: 2 },
          { name: "claude", count: 1 },
        ],
      }),
    ).toEqual([
      { name: "claude", count: 1 },
      { name: "claude-acme", count: 2 },
      { name: "claude-beta", count: 0 },
    ]);
  });

  it("RF1: the null entry (no client) is last, and only when it has work orders", async () => {
    const { clientList } = await clients();
    const withNone = clientList({
      accounts: ["claude-acme", "claude"],
      workOrders: [
        { name: null, count: 2 },
        { name: "claude-acme", count: 1 },
      ],
    });
    expect(withNone).toEqual([
      { name: "claude", count: 0 },
      { name: "claude-acme", count: 1 },
      { name: null, count: 2 },
    ]);
    expect(clientList({ accounts: ["claude-acme", "claude"], workOrders: [{ name: "claude-acme", count: 1 }] }).map((c) => c.name)).toEqual([
      "claude",
      "claude-acme",
    ]);
  });

  it("RF1: no accounts and no work orders: an empty list", async () => {
    const { clientList } = await clients();
    expect(clientList({ accounts: [], workOrders: [] })).toEqual([]);
  });

  it("RF1: the input is not changed", async () => {
    const { clientList } = await clients();
    const accounts = ["claude-beta", "claude"];
    const workOrders = [{ name: null, count: 1 }, { name: "claude-beta", count: 2 }];
    const copy = structuredClone({ accounts, workOrders });
    clientList({ accounts, workOrders });
    expect({ accounts, workOrders }).toEqual(copy);
  });
});

// ---------- matchesClient ----------

describe("RF1: matchesClient", () => {
  it("RF1: \"all\" matches every account and the null one", async () => {
    const { matchesClient } = await clients();
    for (const account of ["claude", "claude-acme", null]) expect(matchesClient(account, "all")).toBe(true);
  });

  it("RF1: null matches only null", async () => {
    const { matchesClient } = await clients();
    expect(matchesClient(null, null)).toBe(true);
    expect(matchesClient("claude", null)).toBe(false);
    expect(matchesClient("", null)).toBe(false);
  });

  it("RF1: a name matches exactly that name", async () => {
    const { matchesClient } = await clients();
    expect(matchesClient("claude-acme", "claude-acme")).toBe(true);
    expect(matchesClient("claude", "claude-acme")).toBe(false);
    expect(matchesClient("claude-acme", "claude")).toBe(false);
    expect(matchesClient("claude-acme-2", "claude-acme")).toBe(false);
    expect(matchesClient(null, "claude-acme")).toBe(false);
  });
});

// ---------- AC2: the sidebar counts match the rows of the filtered Work orders list ----------

const wo = (id: string, status: Status, client: string | null): WorkOrder => ({
  id,
  ticket: id,
  title: `Title of ${id}`,
  url: null,
  status,
  rawStatus: status,
  kind: "ticket",
  repo: null,
  client,
  pr: null,
  updatedAt: null,
  asks: 0,
  waitsApproval: false,
  waits: null,
  planLabel: { kind: "own" }, // PLANO-SEM-PAI P3
  paused: null,
});
const LIST = [
  wo("ACM-9901", "blocked", "claude-acme"),
  wo("ACM-9902", "running", "claude-acme"),
  wo("ACM-9911", "todo", "claude-beta"),
  wo("ACM-9941", "done", null),
  wo("ACM-9951", "planned", "app-alfa"), // a client that is not an account
];

describe("AC2: the counts of clientList are the rows of the filtered list", () => {
  it("AC2: each entry's count = the rows boardOf gives with that client; 0 for an account without work orders", async () => {
    const { clientList } = await clients();
    const { boardOf } = await import("../lib/work-orders");
    const list = clientList({ accounts: ["claude", "claude-acme", "claude-beta"], workOrders: boardOf(LIST).clients });
    expect(list.map((c) => c.name)).toEqual(["app-alfa", "claude", "claude-acme", "claude-beta", null]);
    for (const c of list) {
      const b = boardOf(LIST, { client: c.name });
      expect(b.groups.flatMap((g) => g.rows)).toHaveLength(c.count);
      expect(b.counts.all).toBe(c.count);
    }
  });

  it("AC2: the counts add up to the rows of the unfiltered list", async () => {
    const { clientList } = await clients();
    const { boardOf } = await import("../lib/work-orders");
    const list = clientList({ accounts: ["claude", "claude-acme", "claude-beta"], workOrders: boardOf(LIST).clients });
    expect(list.reduce((n, c) => n + c.count, 0)).toBe(boardOf(LIST).counts.all);
  });
});

// ---------- filterChats ----------

const chat = (id: string, account: string | null): Chat => ({
  id,
  title: id,
  space: null,
  role: null,
  ticket: null,
  account,
  cwd: null,
  status: "idle",
  statusText: null,
  blocked: false,
  context: null,
  tokensToday: 0,
  lastAt: null,
  session: null,
});
const CHATS = [chat("t300", "claude"), chat("t310", "claude-acme"), chat("t148", "claude-acme"), chat("t320", null), chat("t330", "claude-beta")];
const ids = (list: { id: string }[]) => list.map((c) => c.id);

describe("RF1: filterChats, the Chats page by client", () => {
  it("RF1: \"all\" keeps every chat, in order", async () => {
    const { filterChats } = await view();
    expect(ids(filterChats(CHATS, "all"))).toEqual(["t300", "t310", "t148", "t320", "t330"]);
  });

  it("RF1: an account keeps only its chats, in order", async () => {
    const { filterChats } = await view();
    expect(ids(filterChats(CHATS, "claude-acme"))).toEqual(["t310", "t148"]);
    expect(ids(filterChats(CHATS, "claude"))).toEqual(["t300"]);
  });

  it("RF1: null keeps only the chats without an account", async () => {
    const { filterChats } = await view();
    expect(ids(filterChats(CHATS, null))).toEqual(["t320"]);
  });

  it("RF1: an account without chats gives an empty list", async () => {
    const { filterChats } = await view();
    expect(filterChats(CHATS.filter((c) => c.account !== "claude-beta"), "claude-beta")).toEqual([]);
  });

  it("RF1: the input list is not changed", async () => {
    const { filterChats } = await view();
    const list = [...CHATS];
    filterChats(list, "claude-acme");
    expect(ids(list)).toEqual(ids(CHATS));
  });

  it("AC2: the filtered chats grouped with the filtered bars give one group whose rows are exactly the account's chats", async () => {
    const { filterChats, filterBars, groupChats } = await view();
    const groups = groupChats(filterChats(CHATS, "claude-acme"), filterBars(BARS, "claude-acme").map((b) => b.account));
    expect(groups.map((g) => [g.account, ids(g.chats)])).toEqual([["claude-acme", ["t310", "t148"]]]);
  });

  it("AC2: with null, the one group is the null group, with the chats without an account", async () => {
    const { filterChats, filterBars, groupChats } = await view();
    const groups = groupChats(filterChats(CHATS, null), filterBars(BARS, null).map((b) => b.account));
    expect(groups.map((g) => [g.account, ids(g.chats)])).toEqual([[null, ["t320"]]]);
  });
});

// ---------- filterBars ----------

const bar = (account: string): AccountBar => ({
  account,
  week: 10,
  weekResetsAt: null,
  fiveHour: null,
  fiveHourResetsAt: null,
  stale: false,
  level: "ok",
});
const BARS = [bar("claude"), bar("claude-acme"), bar("claude-beta")];

describe("RF1: filterBars, the account columns of the Chats page", () => {
  it("RF1: \"all\" keeps every bar, in order", async () => {
    const { filterBars } = await view();
    expect(filterBars(BARS, "all").map((b) => b.account)).toEqual(["claude", "claude-acme", "claude-beta"]);
  });

  it("RF1: an account keeps only its bar", async () => {
    const { filterBars } = await view();
    expect(filterBars(BARS, "claude-beta")).toEqual([bar("claude-beta")]);
  });

  it("RF1: null (no client) has no bar; an unknown account neither", async () => {
    const { filterBars } = await view();
    expect(filterBars(BARS, null)).toEqual([]);
    expect(filterBars(BARS, "app-alfa")).toEqual([]);
  });
});

// ---------- filterNotifications ----------

const item = (id: string, read: boolean) => ({
  id,
  type: "issueAssignedToYou",
  category: "assignments",
  createdAt: new Date("2026-12-07T11:00:00Z"),
  read,
  actor: "Alex",
  kind: "issue",
  ref: `ACM-${id}`,
  title: null,
  url: null,
  comment: null,
  workOrder: null,
});
const GROUPS = [
  { account: "claude", workspace: null, state: "no_token", items: [] },
  { account: "claude-acme", workspace: "Acme", state: "ok", items: [item("1", false), item("2", true), item("3", false)] },
  { account: "claude-beta", workspace: "Beta Labs", state: "ok", items: [item("4", false)] },
] as unknown as NotificationGroup[];

describe("RF1: filterNotifications, the Notificações page by client", () => {
  it("RF1: \"all\" keeps every group, in order", async () => {
    const { filterNotifications } = await notes();
    expect(filterNotifications(GROUPS, "all").map((g) => g.account)).toEqual(["claude", "claude-acme", "claude-beta"]);
  });

  it("RF1: an account keeps only its group, items untouched", async () => {
    const { filterNotifications } = await notes();
    expect(filterNotifications(GROUPS, "claude-acme")).toEqual([GROUPS[1]]);
  });

  it("RF1: null (no client) has no group; an unknown account neither", async () => {
    const { filterNotifications } = await notes();
    expect(filterNotifications(GROUPS, null)).toEqual([]);
    expect(filterNotifications(GROUPS, "app-alfa")).toEqual([]);
  });

  it("AC2: the unread of the filtered page are the account's unread; the badge (unreadCount of every group) stays global", async () => {
    const { filterNotifications, unreadCount } = await notes();
    expect(unreadCount(filterNotifications(GROUPS, "claude-acme"))).toBe(2);
    expect(unreadCount(filterNotifications(GROUPS, "claude-beta"))).toBe(1);
    expect(unreadCount(GROUPS)).toBe(3);
  });
});

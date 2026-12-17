// JIDOKA-ENXUTO P9 · lib/chat-view.ts: pure helpers the chat pages, the work order's chat panel and the sidebar call.
// - groupChats(chats, accounts): one group per account in the given order, then `null` for chats without an account
// - chatsOfWorkOrder(chats, tickets): the chats of a work order's tickets, planner, lead, chat, each newest first
// - accountBars(limits): the sidebar's week bar per account (AC13), with the 5h window and a level
// - contextLevel(pct): the level of a chat's context use (AC14)
// The module is loaded per test, so each test fails on its own until lib/chat-view.ts exists.
import { describe, expect, it } from "vitest";
import type { Chat } from "../lib/chats";
import type { AccountLimits } from "../lib/usage-limits";

const view = () => import("../lib/chat-view");

const MIN = 60_000;
const NOW = Date.parse("2026-12-01T18:00:00-03:00");
const ago = (ms: number) => new Date(NOW - ms);

const chat = (id: string, o: Partial<Chat> = {}): Chat => ({
  id,
  title: id,
  space: null,
  role: null,
  ticket: null,
  account: null,
  cwd: null,
  status: "idle",
  statusText: null,
  blocked: false,
  context: null,
  tokensToday: 0,
  lastAt: null,
  session: null,
  ...o,
});
const ids = (list: Chat[]) => list.map((c) => c.id);

describe("groupChats: the chats by account", () => {
  // In the order listChats gives (waiting, working, idle), which the groups keep.
  const LIST = [
    chat("t300", { account: "claude", status: "waiting" }),
    chat("t310", { account: "claude-acme", status: "waiting" }),
    chat("t148", { account: "claude-acme", status: "working" }),
    chat("t320", { account: null, status: "idle" }),
    chat("t330", { account: "claude", status: "idle" }),
  ];

  it("RF7: one group per account, in the order of `accounts`, then the chats without an account", async () => {
    const { groupChats } = await view();
    const groups = groupChats(LIST, ["claude", "claude-acme"]);
    expect(groups.map((g) => [g.account, ids(g.chats)])).toEqual([
      ["claude", ["t300", "t330"]],
      ["claude-acme", ["t310", "t148"]],
      [null, ["t320"]],
    ]);
  });

  it("RF7: the order of `accounts` decides the order of the groups", async () => {
    const { groupChats } = await view();
    expect(groupChats(LIST, ["claude-acme", "claude"]).map((g) => g.account)).toEqual(["claude-acme", "claude", null]);
  });

  it("RF7: inside a group, the order of the list is kept (not re-sorted)", async () => {
    const { groupChats } = await view();
    const list = [chat("t3", { account: "claude", lastAt: ago(1 * MIN) }), chat("t1", { account: "claude", lastAt: ago(30 * MIN) }), chat("t2", { account: "claude" })];
    expect(ids(groupChats(list, ["claude"])[0].chats)).toEqual(["t3", "t1", "t2"]);
    const reversed = [...list].reverse();
    expect(ids(groupChats(reversed, ["claude"])[0].chats)).toEqual(["t2", "t1", "t3"]);
  });

  it("RF7: an account without chats still has its group, empty", async () => {
    const { groupChats } = await view();
    const groups = groupChats([chat("t300", { account: "claude" })], ["claude", "claude-acme"]);
    expect(groups.map((g) => [g.account, ids(g.chats)])).toEqual([
      ["claude", ["t300"]],
      ["claude-acme", []],
    ]);
  });

  it("RF7: no `null` group when every chat has an account", async () => {
    const { groupChats } = await view();
    expect(groupChats([chat("t300", { account: "claude" })], ["claude"]).map((g) => g.account)).toEqual(["claude"]);
  });

  it("RF7: no chats at all: one empty group per account", async () => {
    const { groupChats } = await view();
    expect(groupChats([], ["claude", "claude-acme"])).toEqual([
      { account: "claude", chats: [] },
      { account: "claude-acme", chats: [] },
    ]);
  });

  it("RF7: the input list is not changed", async () => {
    const { groupChats } = await view();
    const list = Object.freeze([...LIST]) as Chat[];
    groupChats(list, ["claude", "claude-acme"]);
    expect(ids(list)).toEqual(["t300", "t310", "t148", "t320", "t330"]);
  });
});

describe("chatsOfWorkOrder: the chat panel of a work order", () => {
  const LIST = [
    chat("t1", { role: "chat", ticket: "ACM-398", lastAt: ago(30 * MIN) }),
    chat("t2", { role: "lead", ticket: "ACM-401", lastAt: ago(5 * MIN) }),
    chat("t3", { role: "planner", ticket: "ACM-398", lastAt: ago(60 * MIN) }),
    chat("t4", { role: "chat", ticket: "ACM-398", lastAt: ago(1 * MIN) }),
    chat("t5", { role: "lead", ticket: "ACM-398", lastAt: ago(20 * MIN) }),
    chat("t6", { role: "lead", ticket: "ACM-500", lastAt: ago(1 * MIN) }), // another work order
    chat("t7", { role: "chat", ticket: null, lastAt: ago(1 * MIN) }), // a chat of no ticket
    chat("t8", { role: "lead", ticket: "ACM-402", lastAt: null }),
  ];
  // The project ACM-398 and its children ACM-401, ACM-402.
  const TICKETS = ["ACM-398", "ACM-401", "ACM-402"];

  it("RF7: only the chats of the work order's tickets: planner first, then lead, then chat, each newest first", async () => {
    const { chatsOfWorkOrder } = await view();
    expect(ids(chatsOfWorkOrder(LIST, TICKETS))).toEqual(["t3", "t2", "t5", "t8", "t4", "t1"]);
  });

  it("RF7: a chat without lastAt comes after the dated ones of its role", async () => {
    const { chatsOfWorkOrder } = await view();
    const list = [chat("a", { role: "lead", ticket: "ACM-398" }), chat("b", { role: "lead", ticket: "ACM-398", lastAt: ago(90 * MIN) })];
    expect(ids(chatsOfWorkOrder(list, ["ACM-398"]))).toEqual(["b", "a"]);
  });

  it("RF7: a single ticket (a work order without children) gets its own chats only", async () => {
    const { chatsOfWorkOrder } = await view();
    expect(ids(chatsOfWorkOrder(LIST, ["ACM-401"]))).toEqual(["t2"]);
  });

  it("RF7: no tickets, or no matching chat: an empty list", async () => {
    const { chatsOfWorkOrder } = await view();
    expect(chatsOfWorkOrder(LIST, [])).toEqual([]);
    expect(chatsOfWorkOrder(LIST, ["ACM-999"])).toEqual([]);
  });

  it("RF7: the ticket must match exactly", async () => {
    const { chatsOfWorkOrder } = await view();
    const list = [chat("x", { role: "lead", ticket: "ACM-3980" }), chat("y", { role: "lead", ticket: "acm-398" })];
    expect(chatsOfWorkOrder(list, ["ACM-398"])).toEqual([]);
  });

  it("RF7: a chat of the work order without a role comes after the chats, newest first", async () => {
    const { chatsOfWorkOrder } = await view();
    const list = [
      chat("n", { role: null, ticket: "ACM-398", lastAt: ago(1 * MIN) }),
      chat("c", { role: "chat", ticket: "ACM-398", lastAt: ago(50 * MIN) }),
      chat("o", { role: null, ticket: "ACM-398", lastAt: ago(10 * MIN) }),
    ];
    expect(ids(chatsOfWorkOrder(list, ["ACM-398"]))).toEqual(["c", "n", "o"]);
  });

  it("RF7: the input list is not changed", async () => {
    const { chatsOfWorkOrder } = await view();
    const list = Object.freeze([...LIST]) as Chat[];
    chatsOfWorkOrder(list, TICKETS);
    expect(ids(list)).toEqual(["t1", "t2", "t3", "t4", "t5", "t6", "t7", "t8"]);
  });
});

describe("accountBars: the week limit of each account in the sidebar", () => {
  const RESET_WEEK = new Date("2026-12-04T09:00:00-03:00");
  const RESET_5H = new Date("2026-12-01T20:00:00-03:00");
  const limits = (account: string, week: number | null, o: Partial<AccountLimits> = {}): AccountLimits => ({
    account,
    week: week === null ? null : { used: week, resetsAt: RESET_WEEK },
    fiveHour: { used: 12.5, resetsAt: RESET_5H },
    at: ago(1 * MIN),
    stale: false,
    ...o,
  });

  it("AC13: one bar per account, in the given order, week = exactly `week.used` (not rounded)", async () => {
    const { accountBars } = await view();
    expect(accountBars([limits("claude", 37.4), limits("claude-acme", 81.66)])).toEqual([
      { account: "claude", week: 37.4, weekResetsAt: RESET_WEEK, fiveHour: 12.5, fiveHourResetsAt: RESET_5H, stale: false, level: "ok" },
      { account: "claude-acme", week: 81.66, weekResetsAt: RESET_WEEK, fiveHour: 12.5, fiveHourResetsAt: RESET_5H, stale: false, level: "warn" },
    ]);
  });

  it("AC13: an unknown week (no status line file yet) is null, with level ok", async () => {
    const { accountBars } = await view();
    expect(accountBars([limits("claude", null, { fiveHour: null, at: null, stale: true })])).toEqual([
      { account: "claude", week: null, weekResetsAt: null, fiveHour: null, fiveHourResetsAt: null, stale: true, level: "ok" },
    ]);
  });

  it("AC13: a window without a reset time gives a null reset", async () => {
    const { accountBars } = await view();
    const [bar] = accountBars([limits("claude", 10, { week: { used: 10, resetsAt: null }, fiveHour: { used: 3, resetsAt: null } })]);
    expect(bar).toMatchObject({ week: 10, weekResetsAt: null, fiveHour: 3, fiveHourResetsAt: null });
  });

  it("AC13: `stale` is passed through", async () => {
    const { accountBars } = await view();
    expect(accountBars([limits("claude", 50, { stale: true })])[0].stale).toBe(true);
  });

  it("AC13: level is warn from 80 and full from 100 on the week value, ok below 80", async () => {
    const { accountBars } = await view();
    const level = (week: number) => accountBars([limits("claude", week)])[0].level;
    expect([0, 50, 79.99].map(level)).toEqual(["ok", "ok", "ok"]);
    expect([80, 95, 99.99].map(level)).toEqual(["warn", "warn", "warn"]);
    expect([100, 104].map(level)).toEqual(["full", "full"]);
  });

  it("AC13: the level follows the week only, not the 5h window", async () => {
    const { accountBars } = await view();
    expect(accountBars([limits("claude", 10, { fiveHour: { used: 100, resetsAt: RESET_5H } })])[0].level).toBe("ok");
  });

  it("AC13: no accounts, no bars", async () => {
    const { accountBars } = await view();
    expect(accountBars([])).toEqual([]);
  });
});

describe("contextLevel: the context use of a chat", () => {
  it("AC14: ok below 80, warn from 80, full from 95", async () => {
    const { contextLevel } = await view();
    expect([0, 42.5, 79.99].map(contextLevel)).toEqual(["ok", "ok", "ok"]);
    expect([80, 90, 94.99].map(contextLevel)).toEqual(["warn", "warn", "warn"]);
    expect([95, 100].map(contextLevel)).toEqual(["full", "full"]);
  });

  it("AC14: an unknown context (null) is ok", async () => {
    const { contextLevel } = await view();
    expect(contextLevel(null)).toBe("ok");
  });
});

// JIDOKA-ENXUTO CLIENT-FILTER · phase 1 safety net. The behavior of href, groupChats, accountBars and getNotifications
// that the client filter keeps, where the older suites do not pin it yet:
// - href carries only the shared query (days) and `extra`: never the query's status or q (the pages pass the whole
//   readQuery() output to it). The client filter adds `client`, nothing else.
// - groupChats with only the accounts it is given: the chats of any other account go to the `null` group.
// - getNotifications: every group carries its account name, the key the client filter matches on.
// - getCosts: the unfiltered numbers stay; "all" is the same as no client (today a client is ignored, so this holds
//   already and must keep holding); and every readUsage call passes `since`, so reading stays cheap.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import ts from "typescript";
import { describe, expect, it, vi } from "vitest";
import type { Chat } from "../lib/chats";
import { href, readQuery } from "../lib/query";
import { setRunner as setHerdrRunner } from "../lib/sources/herdr";
import { NOW, missing } from "./helpers";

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

describe("href keeps only the shared query", () => {
  it("the query's status and q are not put in the link; only `extra` sets them", () => {
    const query = readQuery({ days: "30", status: "done", q: "ACM-9001" });
    expect(href("/work-orders", query)).toBe("/work-orders?days=30");
    expect(href("/work-orders", query, { status: "done" })).toBe("/work-orders?days=30&status=done");
  });

  it("an extra key with the value 0 is kept", () => {
    expect(href("/costs", { days: 14 }, { n: 0 })).toBe("/costs?n=0");
  });
});

describe("groupChats with a subset of the accounts", () => {
  it("RF7: the chats of an account that is not in `accounts` join the null group, after the chats without an account", async () => {
    const { groupChats } = await import("../lib/chat-view");
    const groups = groupChats([chat("t1", "claude-beta"), chat("t2", "claude-acme"), chat("t3", null)], ["claude-acme"]);
    expect(groups.map((g) => [g.account, g.chats.map((c) => c.id)])).toEqual([
      ["claude-acme", ["t2"]],
      [null, ["t1", "t3"]],
    ]);
  });

  it("RF7: no accounts: every chat is in the one null group", async () => {
    const { groupChats } = await import("../lib/chat-view");
    expect(groupChats([chat("t1", "claude"), chat("t2", null)], []).map((g) => [g.account, g.chats.length])).toEqual([[null, 2]]);
  });
});

describe("getNotifications names the account of every group", () => {
  it("AC24: one group per account with its name, also for an account without a token", async () => {
    vi.resetModules();
    const { getNotifications } = await import("../lib/notifications");
    const groups = await getNotifications({
      listAccounts: async () => [
        { name: "claude", configDir: "/Users/dev/.claude", default: true },
        { name: "claude-acme", configDir: "/Users/dev/.claude-acme", default: false },
      ],
      linearToken: async () => null,
      linearWorkspace: async () => null,
      createLinear: (() => {
        throw new Error("no request without a token");
      }) as never,
      readStates: async () => [],
      now: () => 0,
    });
    expect(groups.map((g) => [g.account, g.state, g.items.length])).toEqual([
      ["claude", "no_token", 0],
      ["claude-acme", "no_token", 0],
    ]);
  });
});

const costs = async (o: { days: number; client?: string | null }) =>
  ((await import("../lib/costs")).getCosts as unknown as (o: { days: number; now: Date; client?: string | null }) => Promise<unknown>)({ ...o, now: NOW });

describe("getCosts keeps the unfiltered numbers and the cheap read", () => {
  it("RF1: \"all\" and a missing client are today's numbers", async () => {
    setHerdrRunner(missing);
    const none = (await costs({ days: 14 })) as { total: { cost: number; tokens: number } };
    const all = await costs({ days: 14, client: "all" });
    expect(none.total.cost).toBeCloseTo(0.162, 9);
    expect(none.total.tokens).toBe(205615);
    expect(all).toEqual(none);
  });

  it("RF1: reading stays cheap: every readUsage call in lib/costs.ts passes `since`", () => {
    const rel = "lib/costs.ts";
    const file = ts.createSourceFile(rel, readFileSync(join(import.meta.dirname, "..", rel), "utf8"), ts.ScriptTarget.Latest, true);
    const found: ts.CallExpression[] = [];
    const visit = (n: ts.Node) => {
      if (ts.isCallExpression(n) && ts.isIdentifier(n.expression) && n.expression.text === "readUsage") found.push(n);
      ts.forEachChild(n, visit);
    };
    visit(file);
    expect(found.length).toBeGreaterThan(0);
    for (const call of found) {
      const arg = call.arguments[0];
      const hasSince =
        !!arg &&
        ts.isObjectLiteralExpression(arg) &&
        arg.properties.some((p) => (ts.isPropertyAssignment(p) || ts.isShorthandPropertyAssignment(p)) && p.name.getText() === "since");
      expect(hasSince, `readUsage at line ${file.getLineAndCharacterOfPosition(call.getStart()).line + 1} passes since`).toBe(true);
    }
  });
});

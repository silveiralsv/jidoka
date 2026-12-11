// JIDOKA-TASKS B2 phase 1 (safety net, passes before the change): myTodo of both trackers is what the auto intake and
// Notificações read (runner/intake.ts, lib/assigned.ts). B2 adds a `now` option to createLinear and createShortcut and
// a myTasks method; myTodo must not change with them: same request, same result. listWorkOrders is covered as it is
// by work-orders-*.test.ts and fluxo-work-orders.test.ts. Every fetch is a fake and every token is fake.
import { afterEach, describe, expect, it, vi } from "vitest";

const linear = () => import("../lib/linear");
const shortcut = () => import("../lib/shortcut");

const TOKEN = "test-token-aaaa0002";
const T0 = Date.parse("2026-12-08T12:00:00-03:00");

afterEach(() => vi.restoreAllMocks());

const respond = (...bodies: { status?: number; body: unknown }[]) => {
  const queue = [...bodies];
  return vi.fn(async (_url: string | URL | Request, _init?: RequestInit) => {
    const r = queue.length > 1 ? queue.shift()! : queue[0];
    return new Response(JSON.stringify(r.body), { status: r.status ?? 200, headers: { "content-type": "application/json" } });
  });
};
const norm = (q: string) =>
  q
    .replace(/,/g, " ")
    .replace(/\s+/g, " ")
    .replace(/\s*([{}():!$=])\s*/g, "$1")
    .trim();
const Q_MY_TODO = `query MyTodo($first: Int!, $after: String) {
  issues(first: $first, after: $after, orderBy: updatedAt,
    filter: { assignee: { isMe: { eq: true } }, state: { type: { eq: "unstarted" } } }) {
    nodes { id identifier title url priority createdAt updatedAt state { name type } team { key } project { name } parent { identifier } }
    pageInfo { hasNextPage endCursor }
  }
}`;

describe("B2 safety net: Linear myTodo with the new now option", () => {
  it("same contract query, first: 50, one request, the same mapped issues (the now option changes nothing)", async () => {
    const node = {
      id: "i-3",
      identifier: "ACM-3",
      title: "Ticket 3",
      url: "https://linear.app/acme/issue/ACM-3/ticket-3",
      createdAt: "2026-11-01T12:00:00.000Z",
      updatedAt: "2026-10-01T12:00:00.000Z", // older than any 14-day window: myTodo has none
      state: { name: "Todo", type: "unstarted" },
      team: { key: "ACM" },
      project: { name: "Quotes redesign" },
      parent: { identifier: "ACM-1" },
    };
    const f = respond({ body: { data: { issues: { nodes: [node], pageInfo: { hasNextPage: false, endCursor: null } } } } });
    const c = (await linear()).createLinear({ token: TOKEN, fetch: f as unknown as typeof fetch, now: () => T0 } as { token: string; fetch: typeof fetch });
    const out = await c.myTodo();

    expect(f).toHaveBeenCalledTimes(1);
    const body = JSON.parse(String(f.mock.calls[0][1]!.body));
    expect(norm(body.query)).toBe(norm(Q_MY_TODO));
    expect(body.variables).toEqual({ first: 50, after: null });
    expect(out).toEqual([
      { id: "i-3", identifier: "ACM-3", title: "Ticket 3", url: node.url, team: "ACM", project: "Quotes redesign", parent: "ACM-1", updatedAt: new Date("2026-10-01T12:00:00.000Z"), priority: null },
    ]);
  });
});

describe("B2 safety net: Shortcut myTodo with the new now option", () => {
  it("the member, then one search for unstarted, not archived; the same mapped stories, old ones too", async () => {
    const MEMBER = { id: "m-1", name: "Alex", mention_name: "alex", role: "member", is_owner: false, workspace2: { name: "Acme", url_slug: "acme" }, organization2: { id: "o-1" } };
    const s = {
      id: 101,
      name: "Fix the login",
      app_url: "https://app.shortcut.com/acme/story/101/fix-the-login",
      epic_id: 7,
      parent_story_id: null,
      workflow_state_id: 500000002,
      updated_at: "2026-09-01T12:00:00Z",
      archived: false,
    };
    const f = respond({ body: MEMBER }, { status: 201, body: [s] });
    const c = (await shortcut()).createShortcut({ token: TOKEN, fetch: f as unknown as typeof fetch, now: () => T0 } as { token: string; fetch: typeof fetch });
    const out = await c.myTodo();

    expect(f).toHaveBeenCalledTimes(2);
    expect(String(f.mock.calls[0][0])).toBe("https://api.app.shortcut.com/api/v3/member");
    expect(String(f.mock.calls[1][0])).toBe("https://api.app.shortcut.com/api/v3/stories/search");
    expect(JSON.parse(String(f.mock.calls[1][1]!.body))).toEqual({ owner_ids: ["m-1"], workflow_state_types: ["unstarted"], archived: false });
    expect(out).toEqual([{ identifier: "sc-101", title: "Fix the login", url: s.app_url, updatedAt: new Date("2026-09-01T12:00:00Z"), epic: "sc-epic-7", parent: null, priority: null }]);
  });
});

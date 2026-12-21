// JIDOKA-ENXUTO P12 · lib/linear.ts: reads from the Linear GraphQL API, with an injected fetch.
// `createLinear({ token, fetch? })` (default: the global fetch), `LinearError` (kind, retryAfter), `parseLinearUrl`.
// The queries are the ones of ~/claude-workflows/JIDOKA-ENXUTO/P12/linear-contract.md, compared here with the
// whitespace and the optional commas normalized. Every fetch is a fake: no test calls the real API, every token is fake.
// The module is loaded per test, so each test fails on its own until the module exists.
import { afterEach, describe, expect, it, vi } from "vitest";

const linear = () => import("../lib/linear");

const TOKEN = "test-token-aaaaaaaaWXYZ";
const API = "https://api.linear.app/graphql";

// The contract's queries.
const Q_VIEWER = `query Viewer { viewer { id name displayName email organization { id name urlKey } } }`;
const Q_NOTIFICATIONS = `query Notifications($first: Int!, $after: String) {
  notifications(first: $first, after: $after, orderBy: createdAt) {
    nodes {
      __typename id type category createdAt readAt archivedAt snoozedUntilAt
      actor { id name }
      botActor { name }
      externalUserActor { name }
      ... on IssueNotification { issue { id identifier title url } comment { id body url } parentComment { id body } }
      ... on ProjectNotification { project { id name url } comment { id body } projectUpdate { id body url } }
      ... on InitiativeNotification { initiative { id name url } comment { id body } }
    }
    pageInfo { hasNextPage endCursor }
  }
}`;
const Q_MY_TODO = `query MyTodo($first: Int!, $after: String) {
  issues(first: $first, after: $after, orderBy: updatedAt,
    filter: { assignee: { isMe: { eq: true } }, state: { type: { eq: "unstarted" } } }) {
    nodes { id identifier title url priority createdAt updatedAt state { name type } team { key } project { name } parent { identifier } }
    pageInfo { hasNextPage endCursor }
  }
}`;
const Q_ISSUE = `query IssueByIdentifier($id: String!) { issue(id: $id) { id identifier title url state { name type } team { key } project { name } parent { identifier } } }`;
const Q_PROJECT = `query ProjectByRef($id: String!, $first: Int!, $after: String) {
  project(id: $id) { id name url slugId
    issues(first: $first, after: $after) { nodes { id identifier title state { name type } } pageInfo { hasNextPage endCursor } } }
}`;
const norm = (q: string) =>
  q
    .replace(/,/g, " ")
    .replace(/\s+/g, " ")
    .replace(/\s*([{}():!$=])\s*/g, "$1")
    .trim();

// A reply of the fake fetch: a JSON answer, or an error the fetch throws.
type Reply = { status?: number; body: unknown; headers?: Record<string, string> } | Error;
function fakeFetch(...replies: Reply[]) {
  const queue = [...replies];
  return vi.fn(async (_url: string | URL | Request, _init?: RequestInit) => {
    const r = queue.length > 1 ? queue.shift()! : queue[0];
    if (!r) throw new Error("no reply left");
    if (r instanceof Error) throw r;
    return new Response(JSON.stringify(r.body), { status: r.status ?? 200, headers: { "content-type": "application/json", ...r.headers } });
  });
}
type Fake = ReturnType<typeof fakeFetch>;
const req = (f: Fake, i = 0) => {
  const [url, init] = f.mock.calls[i];
  return { url: String(url), init: init!, body: JSON.parse(String(init!.body)) as { query: string; variables?: Record<string, unknown> } };
};
async function client(f: Fake) {
  return (await linear()).createLinear({ token: TOKEN, fetch: f as unknown as typeof fetch });
}
// The rejection, with everything it could print.
async function rejection(p: Promise<unknown>) {
  try {
    await p;
  } catch (e) {
    const err = e as Error & { kind?: string; retryAfter?: number | null };
    return { err, text: `${err.name} ${err.message} ${String(err.stack)} ${JSON.stringify(err)}` };
  }
  throw new Error("expected a rejection");
}

const VIEWER = { viewer: { id: "u-1", name: "Alex", displayName: "alex", email: "dev@example.com", organization: { id: "o-1", name: "Acme", urlKey: "acme" } } };
const gqlError = (code: string, message = "error") => ({ errors: [{ message, extensions: { type: "x", userError: false, userPresentableMessage: message, code } }] });

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("transport", () => {
  it("AC24: POST to the GraphQL endpoint, Authorization is the bare token (no Bearer), JSON, no-store, a signal", async () => {
    const f = fakeFetch({ body: { data: VIEWER } });
    await (await client(f)).viewer();

    expect(f).toHaveBeenCalledTimes(1);
    const { url, init, body } = req(f);
    expect(url).toBe(API);
    expect(init.method).toBe("POST");
    const h = new Headers(init.headers);
    expect(h.get("authorization")).toBe(TOKEN);
    expect(h.get("content-type")).toBe("application/json");
    expect(init.cache).toBe("no-store");
    expect(init.signal).toBeInstanceOf(AbortSignal);
    expect(norm(body.query)).toBe(norm(Q_VIEWER));
  });

  it("a 15 s timeout through AbortSignal.timeout(15000)", async () => {
    const timeout = vi.spyOn(AbortSignal, "timeout");
    const f = fakeFetch({ body: { data: VIEWER } });
    await (await client(f)).viewer();

    expect(timeout).toHaveBeenCalledWith(15_000);
  });

  it("without an injected fetch it uses the global fetch", async () => {
    const f = fakeFetch({ body: { data: VIEWER } });
    vi.stubGlobal("fetch", f);
    const l = (await linear()).createLinear({ token: TOKEN });
    await l.viewer();

    expect(f).toHaveBeenCalledTimes(1);
    expect(req(f).url).toBe(API);
  });
});

describe("errors", () => {
  it("HTTP 401 with AUTHENTICATION_ERROR: LinearError auth, and the message does not carry the token", async () => {
    const f = fakeFetch({ status: 401, body: gqlError("AUTHENTICATION_ERROR", `Authentication required, not authenticated: ${TOKEN}`) });
    const { LinearError } = await linear();
    const { err, text } = await rejection((await client(f)).viewer());

    expect(err).toBeInstanceOf(LinearError);
    expect(err.kind).toBe("auth");
    expect(text).not.toContain(TOKEN);
  });

  it("HTTP 200 with AUTHENTICATION_ERROR and no data: auth", async () => {
    const f = fakeFetch({ body: gqlError("AUTHENTICATION_ERROR") });
    expect((await rejection((await client(f)).viewer())).err.kind).toBe("auth");
  });

  it("HTTP 401 with any body: auth", async () => {
    const f = fakeFetch({ status: 401, body: { message: "unauthorized" } });
    expect((await rejection((await client(f)).viewer())).err.kind).toBe("auth");
  });

  it("HTTP 429 with Retry-After: rate_limited with retryAfter in seconds", async () => {
    const f = fakeFetch({ status: 429, body: gqlError("RATELIMITED"), headers: { "Retry-After": "30" } });
    const { err, text } = await rejection((await client(f)).viewer());

    expect(err.kind).toBe("rate_limited");
    expect(err.retryAfter).toBe(30);
    expect(text).not.toContain(TOKEN);
  });

  it("HTTP 200 with RATELIMITED: rate_limited, retryAfter from the header", async () => {
    const f = fakeFetch({ body: gqlError("RATELIMITED"), headers: { "Retry-After": "12" } });
    const { err } = await rejection((await client(f)).viewer());

    expect(err.kind).toBe("rate_limited");
    expect(err.retryAfter).toBe(12);
  });

  it("HTTP 429 without Retry-After: rate_limited, no retryAfter", async () => {
    const f = fakeFetch({ status: 429, body: gqlError("RATELIMITED") });
    const { err } = await rejection((await client(f)).viewer());

    expect(err.kind).toBe("rate_limited");
    expect(err.retryAfter ?? null).toBeNull();
  });

  it("HTTP 400 (GRAPHQL_VALIDATION_FAILED): bad_query", async () => {
    const f = fakeFetch({ status: 400, body: gqlError("GRAPHQL_VALIDATION_FAILED", 'Cannot query field "x" on type "Query".') });
    expect((await rejection((await client(f)).viewer())).err.kind).toBe("bad_query");
  });

  it("a fetch that throws: network, and the message does not carry the token", async () => {
    const f = fakeFetch(new TypeError(`fetch failed for ${TOKEN}`));
    const { LinearError } = await linear();
    const { err, text } = await rejection((await client(f)).viewer());

    expect(err).toBeInstanceOf(LinearError);
    expect(err.kind).toBe("network");
    expect(text).not.toContain(TOKEN);
  });

  it("a timeout (the signal aborts with TimeoutError): network", async () => {
    const f = fakeFetch(new DOMException("The operation was aborted due to timeout", "TimeoutError"));
    expect((await rejection((await client(f)).viewer())).err.kind).toBe("network");
  });

  it("HTTP 200 with errors and no data: api, and the message does not carry the token", async () => {
    const f = fakeFetch({ body: gqlError("INTERNAL_SERVER_ERROR", `something failed near ${TOKEN}`) });
    const { err, text } = await rejection((await client(f)).viewer());

    expect(err.kind).toBe("api");
    expect(text).not.toContain(TOKEN);
  });

  it("HTTP 500: a LinearError that does not carry the token", async () => {
    const f = fakeFetch({ status: 500, body: { message: `boom ${TOKEN}` } });
    const { LinearError } = await linear();
    const { err, text } = await rejection((await client(f)).viewer());

    expect(err).toBeInstanceOf(LinearError);
    expect(text).not.toContain(TOKEN);
  });

  it("HTTP 200 with data and errors (partial success): returns the data", async () => {
    const f = fakeFetch({ body: { data: VIEWER, ...gqlError("INTERNAL_SERVER_ERROR") } });
    expect(await (await client(f)).viewer()).toEqual({ id: "u-1", name: "Alex", email: "dev@example.com", workspace: { name: "Acme", urlKey: "acme" } });
  });
});

describe("viewer", () => {
  it("AC24: id, name, email and the workspace (organization name and urlKey)", async () => {
    const f = fakeFetch({ body: { data: VIEWER } });
    expect(await (await client(f)).viewer()).toEqual({ id: "u-1", name: "Alex", email: "dev@example.com", workspace: { name: "Acme", urlKey: "acme" } });
  });
});

// Notification nodes as the API returns them, newest first.
const base = { type: "issueNewComment", category: "commentsAndReplies", readAt: null, archivedAt: null, snoozedUntilAt: null, actor: null, botActor: null, externalUserActor: null };
const ISSUE = { id: "i-1", identifier: "ACM-123", title: "Billing: export the invoices as CSV", url: "https://linear.app/acme/issue/ACM-123/billing-export" };
const PROJECT = { id: "p-1", name: "Quotes redesign", url: "https://linear.app/acme/project/quotes-redesign-0a1b2c3d4e5f" };
const LONG = Array.from({ length: 40 }, (_, i) => `word${String(i).padStart(4, "0")}`).join(" "); // 40 x 8 chars + 39 spaces = 359
const NODES = [
  { ...base, __typename: "IssueNotification", id: "n-1", createdAt: "2026-12-07T21:00:00.000Z", actor: { id: "u-2", name: "Alex" }, issue: ISSUE, comment: { id: "c-1", body: "Can you check the totals?", url: `${ISSUE.url}#comment-c1` }, parentComment: null },
  { ...base, __typename: "IssueNotification", id: "n-2", type: "issueAssignedToYou", category: "assignments", createdAt: "2026-12-07T20:00:00.000Z", readAt: "2026-12-07T20:05:00.000Z", actor: null, botActor: { name: "MailRelay bot" }, issue: ISSUE, comment: null, parentComment: null },
  { ...base, __typename: "IssueNotification", id: "n-archived", createdAt: "2026-12-07T19:30:00.000Z", archivedAt: "2026-12-07T19:40:00.000Z", actor: { id: "u-2", name: "Alex" }, issue: ISSUE, comment: null, parentComment: null },
  { ...base, __typename: "IssueNotification", id: "n-snoozed", createdAt: "2026-12-07T19:20:00.000Z", snoozedUntilAt: "2999-01-01T00:00:00.000Z", actor: { id: "u-2", name: "Alex" }, issue: ISSUE, comment: null, parentComment: null },
  { ...base, __typename: "ProjectNotification", id: "n-3", type: "projectUpdateCreated", category: "postsAndUpdates", createdAt: "2026-12-07T19:00:00.000Z", snoozedUntilAt: "2026-12-01T00:00:00.000Z", externalUserActor: { name: "Herald" }, project: PROJECT, comment: { id: "c-2", body: LONG }, projectUpdate: null },
  { __typename: "FutureNotification", id: "n-4", type: "somethingNew", category: "system", createdAt: "2026-12-07T18:00:00.000Z", readAt: null, archivedAt: null, snoozedUntilAt: null, actor: null, botActor: null, externalUserActor: null, mystery: { deep: [1, 2] } },
];
const page = (nodes: unknown[], hasNextPage = false, endCursor: string | null = null) => ({ nodes, pageInfo: { hasNextPage, endCursor } });

describe("notifications", () => {
  it("AC24: one request with the contract query and first: 50 by default", async () => {
    const f = fakeFetch({ body: { data: { notifications: page(NODES, true, "cur-1") } } });
    await (await client(f)).notifications();

    expect(f).toHaveBeenCalledTimes(1);
    const { body } = req(f);
    expect(norm(body.query)).toBe(norm(Q_NOTIFICATIONS));
    expect(body.variables?.first).toBe(50);
    expect(body.variables?.after ?? null).toBeNull();
  });

  for (const [limit, first] of [
    [10, 10],
    [0, 1],
    [-5, 1],
    [100, 100],
    [500, 100],
  ])
    it(`limit ${limit} asks for first: ${first}`, async () => {
      const f = fakeFetch({ body: { data: { notifications: page([]) } } });
      await (await client(f)).notifications({ limit });
      expect(req(f).body.variables?.first).toBe(first);
    });

  it("AC24: newest first as the API returns them; unread marked; archived and snoozed-into-the-future left out", async () => {
    const f = fakeFetch({ body: { data: { notifications: page(NODES) } } });
    const list = await (await client(f)).notifications({ limit: 50 });

    expect(list.map((n) => n.id)).toEqual(["n-1", "n-2", "n-3", "n-4"]);
    expect(list.map((n) => n.read)).toEqual([false, true, false, false]);
  });

  it("AC24: an issue notification: kind issue, ref the identifier, the issue's title and url, the actor's name, createdAt a Date", async () => {
    const f = fakeFetch({ body: { data: { notifications: page(NODES) } } });
    const [n1, n2] = await (await client(f)).notifications();

    expect(n1).toEqual({
      id: "n-1",
      type: "issueNewComment",
      category: "commentsAndReplies",
      createdAt: new Date("2026-12-07T21:00:00.000Z"),
      read: false,
      actor: "Alex",
      kind: "issue",
      ref: "ACM-123",
      title: "Billing: export the invoices as CSV",
      url: ISSUE.url,
      comment: "Can you check the totals?",
    });
    expect(n1.createdAt).toBeInstanceOf(Date);
    // actor null: the bot's name
    expect(n2).toEqual(expect.objectContaining({ actor: "MailRelay bot", kind: "issue", ref: "ACM-123", comment: null, read: true }));
  });

  it("a project notification: kind project, ref the project name, its url; the actor falls back to the external user", async () => {
    const f = fakeFetch({ body: { data: { notifications: page(NODES) } } });
    const n3 = (await (await client(f)).notifications()).find((n) => n.id === "n-3")!;

    expect(n3).toEqual(expect.objectContaining({ kind: "project", ref: "Quotes redesign", url: PROJECT.url, actor: "Herald" }));
  });

  it("a long comment is cut to 280 characters at a word boundary, with …", async () => {
    const f = fakeFetch({ body: { data: { notifications: page(NODES) } } });
    const c = (await (await client(f)).notifications()).find((n) => n.id === "n-3")!.comment!;

    expect(c.endsWith("…")).toBe(true);
    const kept = c.slice(0, -1).trimEnd();
    expect(kept.length).toBeLessThanOrEqual(280);
    expect(kept.length).toBeGreaterThanOrEqual(270);
    expect(LONG.startsWith(kept)).toBe(true);
    expect(LONG[kept.length]).toMatch(/\s/);
  });

  it("a comment of exactly 280 characters stays whole, without …", async () => {
    const body = `${"a".repeat(139)} ${"b".repeat(140)}`;
    expect(body).toHaveLength(280);
    const node = { ...NODES[0], comment: { id: "c-3", body, url: null } };
    const f = fakeFetch({ body: { data: { notifications: page([node]) } } });

    expect((await (await client(f)).notifications())[0].comment).toBe(body);
  });

  it("an unknown __typename: kind other with nulls, and no throw", async () => {
    const f = fakeFetch({ body: { data: { notifications: page(NODES) } } });
    const n4 = (await (await client(f)).notifications()).find((n) => n.id === "n-4")!;

    expect(n4).toEqual({
      id: "n-4",
      type: "somethingNew",
      category: "system",
      createdAt: new Date("2026-12-07T18:00:00.000Z"),
      read: false,
      actor: null,
      kind: "other",
      ref: null,
      title: null,
      url: null,
      comment: null,
    });
  });
});

const issueNode = (n: number) => ({
  id: `i-${n}`,
  identifier: `ACM-${n}`,
  title: `Ticket ${n}`,
  url: `https://linear.app/acme/issue/ACM-${n}/ticket-${n}`,
  createdAt: "2026-12-01T12:00:00.000Z",
  updatedAt: "2026-12-06T12:00:00.000Z",
  state: { name: "Todo", type: "unstarted" },
  team: { key: "ACM" },
  project: n % 2 ? { name: "Quotes redesign" } : null,
  parent: n % 3 ? null : { identifier: "ACM-1" },
});

describe("myTodo", () => {
  it("the contract query, first: 50, and the issues mapped", async () => {
    const f = fakeFetch({ body: { data: { issues: page([issueNode(3), issueNode(4)]) } } });
    const list = await (await client(f)).myTodo();

    expect(f).toHaveBeenCalledTimes(1);
    const { body } = req(f);
    expect(norm(body.query)).toBe(norm(Q_MY_TODO));
    expect(body.variables?.first).toBe(50);
    expect(body.variables?.after ?? null).toBeNull();
    expect(list).toEqual([
      { id: "i-3", identifier: "ACM-3", title: "Ticket 3", url: "https://linear.app/acme/issue/ACM-3/ticket-3", team: "ACM", project: "Quotes redesign", parent: "ACM-1", updatedAt: new Date("2026-12-06T12:00:00.000Z"), priority: null },
      { id: "i-4", identifier: "ACM-4", title: "Ticket 4", url: "https://linear.app/acme/issue/ACM-4/ticket-4", team: "ACM", project: null, parent: null, updatedAt: new Date("2026-12-06T12:00:00.000Z"), priority: null },
    ]);
  });

  it("follows pageInfo with the end cursor until hasNextPage is false", async () => {
    const f = fakeFetch(
      { body: { data: { issues: page([issueNode(1)], true, "cur-1") } } },
      { body: { data: { issues: page([issueNode(2)], true, "cur-2") } } },
      { body: { data: { issues: page([issueNode(3)], false, null) } } },
    );
    const list = await (await client(f)).myTodo();

    expect(f).toHaveBeenCalledTimes(3);
    expect(req(f, 1).body.variables?.after).toBe("cur-1");
    expect(req(f, 2).body.variables?.after).toBe("cur-2");
    expect(list.map((i) => i.identifier)).toEqual(["ACM-1", "ACM-2", "ACM-3"]);
  });

  it("stops after 5 pages of 50", async () => {
    let n = 0;
    const f = vi.fn(async () => {
      const nodes = Array.from({ length: 50 }, () => issueNode(++n));
      return new Response(JSON.stringify({ data: { issues: page(nodes, true, `cur-${n}`) } }), { status: 200 });
    });
    const list = await (await client(f as unknown as Fake)).myTodo();

    expect(f).toHaveBeenCalledTimes(5);
    expect(list).toHaveLength(250);
  });
});

describe("parseLinearUrl", () => {
  const ok: [string, unknown][] = [
    ["https://linear.app/acme/issue/ACM-123/billing-export", { kind: "issue", workspace: "acme", identifier: "ACM-123" }],
    ["https://linear.app/acme/issue/ACM-123", { kind: "issue", workspace: "acme", identifier: "ACM-123" }],
    ["https://linear.app/acme/issue/ACM-123/billing-export?view=board#comment-c1", { kind: "issue", workspace: "acme", identifier: "ACM-123" }],
    ["https://linear.app/acme/project/quotes-redesign-0a1b2c3d4e5f", { kind: "project", workspace: "acme", segment: "quotes-redesign-0a1b2c3d4e5f" }],
    ["https://linear.app/acme/project/quotes-redesign-0a1b2c3d4e5f/overview", { kind: "project", workspace: "acme", segment: "quotes-redesign-0a1b2c3d4e5f" }],
    ["https://linear.app/acme/project/quotes-redesign-0a1b2c3d4e5f/issues?layout=list#top", { kind: "project", workspace: "acme", segment: "quotes-redesign-0a1b2c3d4e5f" }],
  ];
  for (const [url, want] of ok)
    it(`parses ${url}`, async () => {
      expect((await linear()).parseLinearUrl(url)).toEqual(want);
    });

  for (const url of [
    "http://linear.app/acme/issue/ACM-123",
    "https://www.linear.app/acme/issue/ACM-123",
    "https://linear.app.example.com/acme/issue/ACM-123",
    "https://example.com/acme/issue/ACM-123",
    "https://linear.app:8443/acme/issue/ACM-123",
    "https://linear.app/acme/team/ACM/active",
    "https://linear.app/acme/issue/",
    "https://linear.app/acme/issue/not-an-id-x",
    "https://linear.app/acme/project/",
    "https://linear.app/acme",
    "https://linear.app/",
    "ACM-123",
    "not a url",
    "",
  ])
    it(`null for ${JSON.stringify(url)}`, async () => {
      expect((await linear()).parseLinearUrl(url)).toBeNull();
    });
});

const ISSUE_DATA = { issue: { id: "i-1", identifier: "ACM-123", title: ISSUE.title, url: ISSUE.url, state: { name: "Todo", type: "unstarted" }, team: { key: "ACM" }, project: { name: "Quotes redesign" }, parent: null } };
const PROJECT_DATA = {
  project: {
    id: "p-1",
    name: "Quotes redesign",
    url: PROJECT.url,
    slugId: "0a1b2c3d4e5f",
    issues: page([
      { id: "i-1", identifier: "ACM-123", title: "Quotes: carrier line component", state: { name: "Todo", type: "unstarted" } },
      { id: "i-2", identifier: "ACM-124", title: "Quotes: move the carrier lines", state: { name: "Done", type: "completed" } },
    ]),
  },
};
const PROJECT_OUT = {
  kind: "project",
  id: "p-1",
  name: "Quotes redesign",
  url: PROJECT.url,
  issues: [
    { identifier: "ACM-123", title: "Quotes: carrier line component", stateType: "unstarted" },
    { identifier: "ACM-124", title: "Quotes: move the carrier lines", stateType: "completed" },
  ],
};
const NOT_FOUND = gqlError("INVALID_INPUT", "Entity not found");

describe("resolveUrl", () => {
  it("any other host or path: null without a request", async () => {
    const f = fakeFetch({ body: { data: ISSUE_DATA } });
    const l = await client(f);
    for (const url of ["https://example.com/acme/issue/ACM-123", "https://linear.app/acme/team/ACM/active", "http://linear.app/acme/issue/ACM-123", "garbage"])
      expect(await l.resolveUrl(url)).toBeNull();
    expect(f).not.toHaveBeenCalled();
  });

  it("an issue URL: IssueByIdentifier with the identifier, mapped", async () => {
    const f = fakeFetch({ body: { data: ISSUE_DATA } });
    const r = await (await client(f)).resolveUrl("https://linear.app/acme/issue/ACM-123/billing-export?x=1#c");

    expect(f).toHaveBeenCalledTimes(1);
    const { body } = req(f);
    expect(norm(body.query)).toBe(norm(Q_ISSUE));
    expect(body.variables).toEqual({ id: "ACM-123" });
    expect(r).toEqual({ kind: "issue", identifier: "ACM-123", title: ISSUE.title, url: ISSUE.url, team: "ACM", project: "Quotes redesign", parent: null });
  });

  it("an issue that is missing or forbidden (errors): null", async () => {
    const f = fakeFetch({ body: NOT_FOUND });
    expect(await (await client(f)).resolveUrl(ISSUE.url)).toBeNull();
  });

  it("an issue answered with data.issue null: null", async () => {
    const f = fakeFetch({ body: { data: { issue: null } } });
    expect(await (await client(f)).resolveUrl(ISSUE.url)).toBeNull();
  });

  it("an issue URL with a bad token still throws auth", async () => {
    const f = fakeFetch({ status: 401, body: gqlError("AUTHENTICATION_ERROR") });
    expect((await rejection((await client(f)).resolveUrl(ISSUE.url))).err.kind).toBe("auth");
  });

  it("an issue URL when rate limited still throws rate_limited", async () => {
    const f = fakeFetch({ status: 429, body: gqlError("RATELIMITED"), headers: { "Retry-After": "5" } });
    expect((await rejection((await client(f)).resolveUrl(ISSUE.url))).err.kind).toBe("rate_limited");
  });

  it("a project URL: ProjectByRef with the trailing token first, mapped with each issue's state type", async () => {
    const f = fakeFetch({ body: { data: PROJECT_DATA } });
    const r = await (await client(f)).resolveUrl(`${PROJECT.url}/overview`);

    expect(f).toHaveBeenCalledTimes(1);
    const { body } = req(f);
    expect(norm(body.query)).toBe(norm(Q_PROJECT));
    expect(body.variables?.id).toBe("0a1b2c3d4e5f");
    expect(r).toEqual(PROJECT_OUT);
  });

  it("a project the trailing token does not find (errors): tries the whole segment", async () => {
    const f = fakeFetch({ body: NOT_FOUND }, { body: { data: PROJECT_DATA } });
    const r = await (await client(f)).resolveUrl(PROJECT.url);

    expect(f).toHaveBeenCalledTimes(2);
    expect(req(f, 0).body.variables?.id).toBe("0a1b2c3d4e5f");
    expect(req(f, 1).body.variables?.id).toBe("quotes-redesign-0a1b2c3d4e5f");
    expect(r).toEqual(PROJECT_OUT);
  });

  it("a project the trailing token answers with null: tries the whole segment", async () => {
    const f = fakeFetch({ body: { data: { project: null } } }, { body: { data: PROJECT_DATA } });
    expect(await (await client(f)).resolveUrl(PROJECT.url)).toEqual(PROJECT_OUT);
    expect(f).toHaveBeenCalledTimes(2);
  });

  it("a project neither try finds: null after two requests", async () => {
    const f = fakeFetch({ body: NOT_FOUND }, { body: NOT_FOUND });
    expect(await (await client(f)).resolveUrl(PROJECT.url)).toBeNull();
    expect(f).toHaveBeenCalledTimes(2);
  });

  it("a project URL with a bad token throws auth after one request", async () => {
    const f = fakeFetch({ status: 401, body: gqlError("AUTHENTICATION_ERROR") }, { body: { data: PROJECT_DATA } });
    expect((await rejection((await client(f)).resolveUrl(PROJECT.url))).err.kind).toBe("auth");
    expect(f).toHaveBeenCalledTimes(1);
  });

  it("a project URL when rate limited throws rate_limited after one request", async () => {
    const f = fakeFetch({ status: 429, body: gqlError("RATELIMITED") }, { body: { data: PROJECT_DATA } });
    expect((await rejection((await client(f)).resolveUrl(PROJECT.url))).err.kind).toBe("rate_limited");
    expect(f).toHaveBeenCalledTimes(1);
  });
});

// ---------- Board lifecycle: the ticket as the board has it now, the board's columns, and the one write ----------
// `lookup(identifiers)` -> { ref: <issue id>, identifier, team, column: <state name>, type, mine }[]: one request per
// 40 identifiers, one aliased `issues(filter: { team: { key: { eq } }, number: { eq } })` per identifier.
// `columns(team)` -> { ref: <state id>, name, type }[] in board order. `move(ref, column)`: issueUpdate, stateId.
// Column types: triage and backlog -> backlog, unstarted -> todo, started, completed -> done, canceled and duplicate
// -> canceled.

const found = (n: number, type: string, name: string, assignee: { isMe: boolean } | null = { isMe: true }) => ({ id: `i-${n}`, identifier: `ACM-${n}`, team: { key: "ACM" }, state: { name, type }, assignee });

describe("lookup", () => {
  it("one request with one aliased issues query per identifier, by team key and number, and no variables needed", async () => {
    const f = fakeFetch({ body: { data: { i0: { nodes: [found(12, "started", "In Progress")] }, i1: { nodes: [] } } } });
    await (await client(f)).lookup(["ACM-12", "bet-7"]);

    expect(f).toHaveBeenCalledTimes(1);
    const q = norm(req(f).body.query);
    expect(q).toContain('i0:issues(filter:{team:{key:{eq:"ACM"}}number:{eq:12}}){nodes{id identifier team{key}state{name type}assignee{isMe}}}');
    expect(q).toContain('i1:issues(filter:{team:{key:{eq:"BET"}}number:{eq:7}})'); // the team key in upper case
    expect(q).not.toContain("i2:");
    expect(q).not.toMatch(/mutation/i);
    expect(req(f).init.headers).toMatchObject({ Authorization: TOKEN });
  });

  it("each ticket: ref the issue id, its identifier, team, the state name as column, and whether the key's user owns it", async () => {
    const f = fakeFetch({ body: { data: { i0: { nodes: [found(12, "started", "In Progress")] }, i1: { nodes: [found(13, "unstarted", "Todo", { isMe: false })] }, i2: { nodes: [found(14, "backlog", "Backlog", null)] } } } });
    expect(await (await client(f)).lookup(["ACM-12", "ACM-13", "ACM-14"])).toEqual([
      { ref: "i-12", identifier: "ACM-12", team: "ACM", column: "In Progress", type: "started", mine: true },
      { ref: "i-13", identifier: "ACM-13", team: "ACM", column: "Todo", type: "todo", mine: false },
      { ref: "i-14", identifier: "ACM-14", team: "ACM", column: "Backlog", type: "backlog", mine: false }, // no assignee
    ]);
  });

  for (const [type, expected] of [
    ["triage", "backlog"],
    ["backlog", "backlog"],
    ["unstarted", "todo"],
    ["started", "started"],
    ["completed", "done"],
    ["canceled", "canceled"],
    ["duplicate", "canceled"],
    ["constructor", "canceled"], // a type Linear adds later is a closed column, never a name of Object.prototype
  ])
    it(`a state of type ${type} is a ${expected} column`, async () => {
      const f = fakeFetch({ body: { data: { i0: { nodes: [found(1, type, "Any")] } } } });
      expect((await (await client(f)).lookup(["ACM-1"]))[0].type).toBe(expected);
    });

  it("a ticket Linear does not find is left out", async () => {
    const f = fakeFetch({ body: { data: { i0: { nodes: [] }, i1: { nodes: [found(2, "completed", "Done")] } } } });
    expect((await (await client(f)).lookup(["ACM-1", "ACM-2"])).map((t) => t.identifier)).toEqual(["ACM-2"]);
  });

  it("an identifier of another shape is skipped; with none left, no request", async () => {
    const f = fakeFetch({ body: { data: { i0: { nodes: [found(3, "started", "In Progress")] } } } });
    const c = await client(f);
    expect(await c.lookup(["P-QUOTES-REDESIGN", "12", "ACM-", "", "sc-epic-7"])).toEqual([]);
    expect(f).not.toHaveBeenCalled();

    expect((await c.lookup(["P-QUOTES-REDESIGN", "ACM-3"])).map((t) => t.identifier)).toEqual(["ACM-3"]);
    expect(norm(req(f).body.query)).toContain('i0:issues(filter:{team:{key:{eq:"ACM"}}number:{eq:3}})');
    expect(req(f).body.query).not.toContain("QUOTES");
  });

  it("one request per 40 identifiers", async () => {
    const f = fakeFetch({ body: { data: { i0: { nodes: [] } } } });
    await (await client(f)).lookup(Array.from({ length: 81 }, (_, i) => `ACM-${i + 1}`));

    expect(f).toHaveBeenCalledTimes(3);
    const aliases = (i: number) => norm(req(f, i).body.query).match(/\bi\d+:issues/g)!.length;
    expect([aliases(0), aliases(1), aliases(2)]).toEqual([40, 40, 1]);
    expect(norm(req(f, 1).body.query)).toContain("i0:issues(filter:{team:{key:{eq:\"ACM\"}}number:{eq:41}})");
    expect(norm(req(f, 2).body.query)).toContain("number:{eq:81}");
  });

  it("an error keeps its kind and does not carry the token", async () => {
    const f = fakeFetch({ status: 401, body: gqlError("AUTHENTICATION_ERROR", `bad key ${TOKEN}`) });
    const { err, text } = await rejection((await client(f)).lookup(["ACM-1"]));
    expect(err.kind).toBe("auth");
    expect(text).not.toContain(TOKEN);
  });
});

describe("columns", () => {
  const state = (id: string, name: string, type: string, position: number) => ({ id, name, type, position });
  const TEAM = [
    state("s-done", "Done", "completed", 0),
    state("s-review", "In Review", "started", 2),
    state("s-todo", "Todo", "unstarted", 0),
    state("s-dup", "Duplicate", "duplicate", 0),
    state("s-progress", "In Progress", "started", 1),
    state("s-backlog", "Backlog", "backlog", 5),
    state("s-canceled", "Canceled", "canceled", 0),
    state("s-triage", "Triage", "triage", 9),
  ];

  it("one request for the team's states, by its key", async () => {
    const f = fakeFetch({ body: { data: { teams: { nodes: [{ states: { nodes: TEAM } }] } } } });
    await (await client(f)).columns("ACM");

    expect(f).toHaveBeenCalledTimes(1);
    expect(norm(req(f).body.query)).toContain("teams(filter:{key:{eq:$key}}){nodes{states{nodes{id name type position}}}}");
    expect(req(f).body.variables).toEqual({ key: "ACM" });
  });

  it("in board order: by type (triage, backlog, todo, started, done, canceled), then by position; ref is the state's id", async () => {
    const f = fakeFetch({ body: { data: { teams: { nodes: [{ states: { nodes: TEAM } }] } } } });
    expect(await (await client(f)).columns("ACM")).toEqual([
      { ref: "s-triage", name: "Triage", type: "backlog" },
      { ref: "s-backlog", name: "Backlog", type: "backlog" },
      { ref: "s-todo", name: "Todo", type: "todo" },
      { ref: "s-progress", name: "In Progress", type: "started" },
      { ref: "s-review", name: "In Review", type: "started" },
      { ref: "s-done", name: "Done", type: "done" },
      { ref: "s-canceled", name: "Canceled", type: "canceled" },
      { ref: "s-dup", name: "Duplicate", type: "canceled" },
    ]);
  });

  it("a team Linear does not find: no columns", async () => {
    expect(await (await client(fakeFetch({ body: { data: { teams: { nodes: [] } } } }))).columns("ZZZ")).toEqual([]);
  });
});

describe("move", () => {
  it("issueUpdate with the issue id and the state id as stateId", async () => {
    const f = fakeFetch({ body: { data: { issueUpdate: { success: true } } } });
    await expect((await client(f)).move("i-12", "s-review")).resolves.toBeUndefined();

    expect(f).toHaveBeenCalledTimes(1);
    expect(norm(req(f).body.query)).toContain("issueUpdate(id:$id input:{stateId:$stateId}){success}");
    expect(norm(req(f).body.query)).toMatch(/^mutation /);
    expect(req(f).body.variables).toEqual({ id: "i-12", stateId: "s-review" });
  });

  it("success false: throws a LinearError api", async () => {
    const { LinearError } = await linear();
    const { err } = await rejection((await client(fakeFetch({ body: { data: { issueUpdate: { success: false } } } }))).move("i-12", "s-review"));
    expect(err).toBeInstanceOf(LinearError);
    expect(err.kind).toBe("api");
  });

  it("an error Linear answers (a state of another team) throws, and no error text carries the token", async () => {
    const f = fakeFetch({ body: gqlError("INVALID_INPUT", `stateId is not of this team ${TOKEN}`) });
    const { err, text } = await rejection((await client(f)).move("i-12", "s-other"));
    expect(err.kind).toBe("api");
    expect(text).not.toContain(TOKEN);
  });
});

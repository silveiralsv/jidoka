// JIDOKA-TASKS B2 · AC3 (RF1, RNF3, RNF4): every task assigned to the user, in any open state plus the recently done,
// read from Linear and Shortcut. Read-only; every fetch is a fake and every token is fake.
// Linear (~/claude-workflows/JIDOKA-ENXUTO/P12/linear-contract.md; verified there: the state types are the strings
// triage, backlog, unstarted, started, completed, canceled, duplicate; archived issues are left out by default):
// - `createLinear({ token, fetch?, now?: () => number })` (now: default Date.now) gains
//   `myTasks(o?: { doneSince?: Date }): Promise<LinearTask[]>`, LinearTask = { id, identifier, title, url,
//   state: "backlog" | "todo" | "started" | "done", stateName, team, project: string | null, parent: string | null,
//   updatedAt: Date }. Issues assigned to the key's user (`assignee: { isMe: { eq: true } }`) in triage or backlog
//   (backlog), unstarted (todo), started (started), and completed (done) only when updatedAt >= doneSince (default
//   14 days before now()). Never canceled or duplicate, never archived (no includeArchived). One request per page,
//   first: 50, the end cursor as `after`, at most 5 pages: the bound of myTodo. Errors: the LinearError kinds of myTodo.
// Shortcut (~/claude-workflows/JIDOKA-ENXUTO/SHORTCUT/shortcut-contract.md; verified there: `workflow_state_types`
// takes backlog, unstarted, started, done; a story carries `workflow_state_id`, not its state type, which only
// `GET /api/v3/workflows` gives, as `states[]: { id, name, type }`, type compared case-insensitively):
// - `createShortcut({ token, fetch?, now?: () => number })` gains `myTasks(o?: { doneSince?: Date }):
//   Promise<ShortcutTask[]>`, ShortcutTask = { identifier: "sc-<id>", title, url, state, stateName: string | null,
//   epic: "sc-epic-<id>" | null, parent: "sc-<id>" | null, updatedAt: Date | null }.
//   How the state type is known (fewest requests the contract supports): ONE `GET /api/v3/workflows`, kept per client
//   like member(), and ONE `POST /api/v3/stories/search` with all four types:
//   `{ owner_ids: [<member id>], workflow_state_types: [backlog, unstarted, started, done], archived: false }`.
//   First call on a client: 3 requests (member, workflows, search); every later call: 1 (the search). A done story
//   counts only when updated_at >= doneSince (default 14 days before now()); without updated_at it is left out.
//   Archived stories are left out. Errors: the ShortcutError kinds of myTodo.
// - myTodo of both clients keeps its query, body and result, also after a myTasks on the same client.
// The modules are loaded per test.
import { afterEach, describe, expect, it, vi } from "vitest";

const linear = () => import("../lib/linear");
const shortcut = () => import("../lib/shortcut");

const TOKEN = "test-token-aaaa0001";
const T0 = Date.parse("2026-12-08T12:00:00-03:00");
const DAY = 86_400_000;
const at = (ms: number) => new Date(T0 + ms).toISOString();

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

// A reply of the fake fetch: a JSON answer, or an error the fetch throws. The last reply repeats.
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
async function rejection(p: Promise<unknown>) {
  try {
    await p;
  } catch (e) {
    const err = e as Error & { kind?: string; retryAfter?: number | null };
    return { err, text: `${err.name} ${err.message} ${String(err.stack)} ${JSON.stringify(err)}` };
  }
  throw new Error("expected a rejection");
}

// ---------- Linear ----------

const norm = (q: string) =>
  q
    .replace(/,/g, " ")
    .replace(/\s+/g, " ")
    .replace(/\s*([{}():!$=\[\]])\s*/g, "$1")
    .trim();
const Q_MY_TODO = `query MyTodo($first: Int!, $after: String) {
  issues(first: $first, after: $after, orderBy: updatedAt,
    filter: { assignee: { isMe: { eq: true } }, state: { type: { eq: "unstarted" } } }) {
    nodes { id identifier title url priority createdAt updatedAt state { name type } team { key } project { name } parent { identifier } }
    pageInfo { hasNextPage endCursor }
  }
}`;

const page = (nodes: unknown[], hasNextPage = false, endCursor: string | null = null) => ({ nodes, pageInfo: { hasNextPage, endCursor } });
const issueNode = (n: number, type: string, name: string, updatedAt = at(-DAY), o: Record<string, unknown> = {}) => ({
  id: `i-${n}`,
  identifier: `ACM-${n}`,
  title: `Ticket ${n}`,
  url: `https://linear.app/acme/issue/ACM-${n}/ticket-${n}`,
  createdAt: at(-30 * DAY),
  updatedAt,
  state: { name, type },
  team: { key: "ACM" },
  project: null,
  parent: null,
  ...o,
});
const linReq = (f: Fake, i = 0) => JSON.parse(String(f.mock.calls[i][1]!.body)) as { query: string; variables?: Record<string, unknown> };
async function linClient(f: Fake) {
  return (await linear()).createLinear({ token: TOKEN, fetch: f as unknown as typeof fetch, now: () => T0 } as Parameters<
    Awaited<ReturnType<typeof linear>>["createLinear"]
  >[0]);
}
type LinearTasks = { myTasks: (o?: { doneSince?: Date }) => Promise<Record<string, unknown>[]> };
const linTasks = async (f: Fake, o?: { doneSince?: Date }) => ((await linClient(f)) as unknown as LinearTasks).myTasks(o);

// Every state type of the contract, in the order the API answers.
const MIXED = [
  issueNode(1, "triage", "Triage"),
  issueNode(2, "backlog", "Backlog", at(-2 * DAY), { project: { name: "Quotes redesign" } }),
  issueNode(3, "unstarted", "Todo", at(-3 * DAY), { parent: { identifier: "ACM-1" } }),
  issueNode(4, "started", "In Progress", at(-4 * DAY), { team: { key: "OPS" }, state: { name: "In Progress", type: "started", position: 3 } }),
  issueNode(5, "completed", "Done", at(-2 * DAY)),
  issueNode(6, "completed", "Done", at(-20 * DAY)),
  issueNode(7, "canceled", "Canceled", at(-1 * DAY)),
  issueNode(8, "duplicate", "Duplicate", at(-1 * DAY)),
];

describe("AC3: Linear myTasks", () => {
  it("AC3: one request (first: 50, no cursor) for the issues assigned to the key's user, never archived ones", async () => {
    const f = fakeFetch({ body: { data: { issues: page([]) } } });
    await linTasks(f);

    expect(f).toHaveBeenCalledTimes(1);
    const body = linReq(f);
    expect(body.variables?.first).toBe(50);
    expect(body.variables?.after ?? null).toBeNull();
    expect(norm(body.query)).toContain("assignee:{isMe:{eq:true}}");
    expect(norm(body.query)).not.toMatch(/includeArchived:true/);
    expect(f.mock.calls[0][1]!.headers).toMatchObject({ Authorization: TOKEN });
  });

  it("AC3: triage and backlog are backlog, unstarted todo, started started, a recent completed done; canceled, duplicate and an old completed are left out; the fields mapped, in the API's order", async () => {
    // Board lifecycle: `position` is the state's position among its team's columns (0 when Linear gives none).
    const out = await linTasks(fakeFetch({ body: { data: { issues: page(MIXED) } } }));
    expect(out).toEqual([
      { id: "i-1", identifier: "ACM-1", title: "Ticket 1", url: "https://linear.app/acme/issue/ACM-1/ticket-1", state: "backlog", stateName: "Triage", team: "ACM", project: null, parent: null, updatedAt: new Date(at(-DAY)), priority: null, position: 0 },
      { id: "i-2", identifier: "ACM-2", title: "Ticket 2", url: "https://linear.app/acme/issue/ACM-2/ticket-2", state: "backlog", stateName: "Backlog", team: "ACM", project: "Quotes redesign", parent: null, updatedAt: new Date(at(-2 * DAY)), priority: null, position: 0 },
      { id: "i-3", identifier: "ACM-3", title: "Ticket 3", url: "https://linear.app/acme/issue/ACM-3/ticket-3", state: "todo", stateName: "Todo", team: "ACM", project: null, parent: "ACM-1", updatedAt: new Date(at(-3 * DAY)), priority: null, position: 0 },
      { id: "i-4", identifier: "ACM-4", title: "Ticket 4", url: "https://linear.app/acme/issue/ACM-4/ticket-4", state: "started", stateName: "In Progress", team: "OPS", project: null, parent: null, updatedAt: new Date(at(-4 * DAY)), priority: null, position: 3 },
      { id: "i-5", identifier: "ACM-5", title: "Ticket 5", url: "https://linear.app/acme/issue/ACM-5/ticket-5", state: "done", stateName: "Done", team: "ACM", project: null, parent: null, updatedAt: new Date(at(-2 * DAY)), priority: null, position: 0 },
    ]);
  });

  it("AC3: doneSince defaults to 14 days before now(): a completed issue of 13 days is in, one of 15 days is out", async () => {
    const out = await linTasks(fakeFetch({ body: { data: { issues: page([issueNode(11, "completed", "Done", at(-13 * DAY)), issueNode(12, "completed", "Done", at(-15 * DAY))]) } } }));
    expect(out.map((i) => i.identifier)).toEqual(["ACM-11"]);
  });

  it("AC3: a given doneSince: completed issues updated on or after it are in, older ones out; open states do not depend on it", async () => {
    const since = new Date(T0 - 3 * DAY);
    const out = await linTasks(
      fakeFetch({
        body: {
          data: {
            issues: page([
              issueNode(21, "completed", "Done", at(-2 * DAY)),
              issueNode(22, "completed", "Done", since.toISOString()),
              issueNode(23, "completed", "Done", at(-5 * DAY)),
              issueNode(24, "backlog", "Backlog", at(-90 * DAY)),
            ]),
          },
        },
      }),
      { doneSince: since },
    );
    expect(out.map((i) => i.identifier)).toEqual(["ACM-21", "ACM-22", "ACM-24"]);
  });

  it("AC3: follows the end cursor until hasNextPage is false", async () => {
    const f = fakeFetch(
      { body: { data: { issues: page([issueNode(31, "unstarted", "Todo")], true, "cur-1") } } },
      { body: { data: { issues: page([issueNode(32, "started", "In Progress")], true, "cur-2") } } },
      { body: { data: { issues: page([issueNode(33, "backlog", "Backlog")], false, null) } } },
    );
    const out = await linTasks(f);
    expect(f).toHaveBeenCalledTimes(3);
    expect(linReq(f, 1).variables?.after).toBe("cur-1");
    expect(linReq(f, 2).variables?.after).toBe("cur-2");
    expect(out.map((i) => i.identifier)).toEqual(["ACM-31", "ACM-32", "ACM-33"]);
  });

  it("RNF4: stops after 5 pages of 50, as myTodo", async () => {
    let n = 0;
    const f = vi.fn(async () => {
      const nodes = Array.from({ length: 50 }, () => issueNode(++n, "unstarted", "Todo"));
      return new Response(JSON.stringify({ data: { issues: page(nodes, true, `cur-${n}`) } }), { status: 200 });
    });
    const out = await linTasks(f as unknown as Fake);
    expect(f).toHaveBeenCalledTimes(5);
    expect(out).toHaveLength(250);
  });

  it("AC3: a bad key is auth, a rate limit is rate_limited with retryAfter; nothing carries the token", async () => {
    const bad = await rejection(linTasks(fakeFetch({ status: 401, body: { errors: [{ message: `bad key ${TOKEN}`, extensions: { code: "AUTHENTICATION_ERROR" } }] } })));
    expect(bad.err.kind).toBe("auth");
    expect(bad.text).not.toContain(TOKEN);
    const limited = await rejection(linTasks(fakeFetch({ status: 429, body: { errors: [{ message: "slow down", extensions: { code: "RATELIMITED" } }] }, headers: { "retry-after": "30" } })));
    expect(limited.err.kind).toBe("rate_limited");
    expect(limited.err.retryAfter).toBe(30);
  });

  it("AC3: myTodo keeps its contract query and result after a myTasks on the same client", async () => {
    const f = fakeFetch({ body: { data: { issues: page([issueNode(3, "unstarted", "Todo")]) } } });
    const c = await linClient(f);
    await (c as unknown as LinearTasks).myTasks();
    const todo = await c.myTodo();
    expect(norm(linReq(f, 1).query)).toBe(norm(Q_MY_TODO));
    expect(todo).toEqual([
      { id: "i-3", identifier: "ACM-3", title: "Ticket 3", url: "https://linear.app/acme/issue/ACM-3/ticket-3", team: "ACM", project: null, parent: null, updatedAt: new Date(at(-DAY)), priority: null },
    ]);
  });
});

// ---------- Shortcut ----------

const BASE = "https://api.app.shortcut.com/api/v3";
const MEMBER_ID = "00000000-0000-4000-8000-000000000101";
const MEMBER = {
  id: MEMBER_ID,
  name: "Alex",
  mention_name: "alex",
  role: "member",
  is_owner: false,
  workspace2: { name: "Acme", url_slug: "acme", id: "00000000-0000-4000-8000-000000000201" },
  organization2: { id: "00000000-0000-4000-8000-000000000301" },
};
// Two workflows; the second writes its types with another case.
const WORKFLOWS = [
  {
    id: 500000000,
    name: "Engineering",
    states: [
      { id: 500000001, name: "Icebox", type: "backlog" },
      { id: 500000002, name: "Ready for Dev", type: "unstarted" },
      { id: 500000003, name: "In Development", type: "started" },
      { id: 500000004, name: "Completed", type: "done" },
    ],
  },
  {
    id: 500000100,
    name: "Support",
    states: [
      { id: 500000101, name: "Triage", type: "Backlog" },
      { id: 500000103, name: "Working", type: "Started" },
      { id: 500000104, name: "Closed", type: "Done" },
    ],
  },
];
const story = (id: number, state: number, o: Record<string, unknown> = {}) => ({
  id,
  name: `Story ${id}`,
  app_url: `https://app.shortcut.com/acme/story/${id}/story-${id}`,
  story_type: "feature",
  epic_id: null,
  workflow_state_id: state,
  workflow_id: state > 500000100 ? 500000100 : 500000000,
  updated_at: at(-DAY),
  archived: false,
  started: false,
  completed: false,
  owner_ids: [MEMBER_ID],
  parent_story_id: null,
  ...o,
});
const scReq = (f: Fake, i: number) => {
  const [url, init] = f.mock.calls[i];
  return { url: String(url), method: String(init?.method ?? "GET").toUpperCase(), body: init?.body ? JSON.parse(String(init.body)) : undefined, headers: new Headers(init?.headers) };
};
// Answers by route, so the order of the member and workflows requests is free.
function routes(r: { member?: Reply; workflows?: Reply; search?: Reply }) {
  const reply = (x: Reply | undefined) => {
    if (!x) throw new Error("unexpected request");
    if (x instanceof Error) throw x;
    return new Response(JSON.stringify(x.body), { status: x.status ?? 200, headers: { "content-type": "application/json" } });
  };
  return vi.fn(async (url: string | URL | Request, _init?: RequestInit) => {
    const u = String(url);
    if (u === `${BASE}/member`) return reply(r.member ?? { body: MEMBER });
    if (u === `${BASE}/workflows`) return reply(r.workflows ?? { body: WORKFLOWS });
    if (u === `${BASE}/stories/search`) return reply(r.search ?? { status: 201, body: [] });
    throw new Error(`unexpected request ${u}`);
  });
}
async function scClient(f: Fake) {
  return (await shortcut()).createShortcut({ token: TOKEN, fetch: f as unknown as typeof fetch, now: () => T0 } as Parameters<
    Awaited<ReturnType<typeof shortcut>>["createShortcut"]
  >[0]);
}
type ShortcutTasks = { myTasks: (o?: { doneSince?: Date }) => Promise<Record<string, unknown>[]> };
const scTasks = async (f: Fake, o?: { doneSince?: Date }) => ((await scClient(f)) as unknown as ShortcutTasks).myTasks(o);
const TYPES = ["backlog", "unstarted", "started", "done"];

describe("AC3: Shortcut myTasks", () => {
  it("AC3 / RNF4: the first call is 3 requests: GET member, GET workflows, one POST stories/search with the four state types, not archived", async () => {
    const f = routes({});
    await scTasks(f);

    expect(f).toHaveBeenCalledTimes(3);
    const calls = [0, 1, 2].map((i) => scReq(f, i));
    expect(calls.filter((c) => c.method === "GET").map((c) => c.url).sort()).toEqual([`${BASE}/member`, `${BASE}/workflows`]);
    const search = calls.find((c) => c.method === "POST")!;
    expect(search.url).toBe(`${BASE}/stories/search`);
    expect(search.headers.get("shortcut-token")).toBe(TOKEN);
    expect(Object.keys(search.body).sort()).toEqual(["archived", "owner_ids", "workflow_state_types"]);
    expect(search.body.owner_ids).toEqual([MEMBER_ID]);
    expect(search.body.archived).toBe(false);
    expect([...search.body.workflow_state_types].sort()).toEqual([...TYPES].sort());
    expect(calls.at(-1)!.method).toBe("POST"); // the search needs the member's id and the workflows first
  });

  it("RNF4: a later call on the same client is 1 request: the search; member and workflows are kept", async () => {
    const f = routes({});
    const c = (await scClient(f)) as unknown as ShortcutTasks;
    await c.myTasks();
    await c.myTasks();
    expect(f).toHaveBeenCalledTimes(4);
    expect(scReq(f, 3).url).toBe(`${BASE}/stories/search`);
  });

  it("AC3: the state type comes from the story's workflow state (any case): backlog, todo, started, done; the fields mapped, in the API's order", async () => {
    const f = routes({
      search: {
        status: 201,
        body: [
          story(101, 500000001, { epic_id: 7 }),
          story(102, 500000002, { parent_story_id: 100 }),
          story(103, 500000003, { updated_at: null }),
          story(104, 500000004, { updated_at: at(-2 * DAY) }),
          story(105, 500000101),
          story(106, 500000103),
          story(107, 500000104, { updated_at: at(-3 * DAY) }),
        ],
      },
    });
    const out = await scTasks(f);
    const url = (id: number) => `https://app.shortcut.com/acme/story/${id}/story-${id}`;
    // Board lifecycle: `position` is the index of the state in its workflow.
    expect(out).toEqual([
      { identifier: "sc-101", title: "Story 101", url: url(101), state: "backlog", stateName: "Icebox", epic: "sc-epic-7", parent: null, updatedAt: new Date(at(-DAY)), priority: null, position: 0 },
      { identifier: "sc-102", title: "Story 102", url: url(102), state: "todo", stateName: "Ready for Dev", epic: null, parent: "sc-100", updatedAt: new Date(at(-DAY)), priority: null, position: 1 },
      { identifier: "sc-103", title: "Story 103", url: url(103), state: "started", stateName: "In Development", epic: null, parent: null, updatedAt: null, priority: null, position: 2 },
      { identifier: "sc-104", title: "Story 104", url: url(104), state: "done", stateName: "Completed", epic: null, parent: null, updatedAt: new Date(at(-2 * DAY)), priority: null, position: 3 },
      { identifier: "sc-105", title: "Story 105", url: url(105), state: "backlog", stateName: "Triage", epic: null, parent: null, updatedAt: new Date(at(-DAY)), priority: null, position: 0 },
      { identifier: "sc-106", title: "Story 106", url: url(106), state: "started", stateName: "Working", epic: null, parent: null, updatedAt: new Date(at(-DAY)), priority: null, position: 1 },
      { identifier: "sc-107", title: "Story 107", url: url(107), state: "done", stateName: "Closed", epic: null, parent: null, updatedAt: new Date(at(-3 * DAY)), priority: null, position: 2 },
    ]);
  });

  it("AC3: done stories: 14 days before now() by default; a given doneSince counts from it (on or after); none without updated_at", async () => {
    const body = [
      story(201, 500000004, { updated_at: at(-13 * DAY) }),
      story(202, 500000004, { updated_at: at(-15 * DAY) }),
      story(203, 500000004, { updated_at: null }),
      story(204, 500000004, { updated_at: at(-3 * DAY) }),
      story(205, 500000001, { updated_at: at(-90 * DAY) }),
    ];
    expect((await scTasks(routes({ search: { status: 201, body } }))).map((s) => s.identifier)).toEqual(["sc-201", "sc-204", "sc-205"]);
    const since = new Date(at(-3 * DAY));
    expect((await scTasks(routes({ search: { status: 201, body } }), { doneSince: since })).map((s) => s.identifier)).toEqual(["sc-204", "sc-205"]);
  });

  it("AC3: archived stories are left out", async () => {
    const out = await scTasks(routes({ search: { status: 200, body: [story(301, 500000002), story(302, 500000002, { archived: true }), story(303, 500000003)] } }));
    expect(out.map((s) => s.identifier)).toEqual(["sc-301", "sc-303"]);
  });

  it("AC3: a 401 is auth, a 429 on the search rate_limited, a 401 on workflows auth; nothing carries the token", async () => {
    const a = await rejection(scTasks(routes({ member: { status: 401, body: { message: TOKEN } } })));
    expect(a.err.kind).toBe("auth");
    expect(a.text).not.toContain(TOKEN);
    const r = await rejection(scTasks(routes({ search: { status: 429, body: {} } })));
    expect(r.err.kind).toBe("rate_limited");
    const w = await rejection(scTasks(routes({ workflows: { status: 401, body: {} } })));
    expect(w.err.kind).toBe("auth");
  });

  it("AC3: myTodo keeps its one search (unstarted only) after a myTasks on the same client, and the member is not asked again", async () => {
    const f = routes({ search: { status: 201, body: [story(401, 500000002)] } });
    const c = await scClient(f);
    await (c as unknown as ShortcutTasks).myTasks();
    const todo = await c.myTodo();
    expect(f).toHaveBeenCalledTimes(4);
    const s = scReq(f, 3);
    expect(s.url).toBe(`${BASE}/stories/search`);
    expect(s.body).toEqual({ owner_ids: [MEMBER_ID], workflow_state_types: ["unstarted"], archived: false });
    expect(todo).toEqual([{ identifier: "sc-401", title: "Story 401", url: "https://app.shortcut.com/acme/story/401/story-401", updatedAt: new Date(at(-DAY)), epic: null, parent: null, priority: null }]);
  });
});

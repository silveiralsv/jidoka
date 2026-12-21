// SHORTCUT · lib/shortcut.ts: reads from the Shortcut REST API v3 with a per-client token, with an injected fetch.
// Contract: ~/claude-workflows/JIDOKA-ENXUTO/SHORTCUT/shortcut-contract.md.
// - `createShortcut({ token, fetch? })` (default: the global fetch) with `member()`, `myTodo()` and `resolveUrl(url)`.
// - Base https://api.app.shortcut.com/api/v3/; header `Shortcut-Token: <token>`, never `Authorization`; JSON.
// - `ShortcutError` with `kind`: 401 auth, 429 rate_limited, 404 not_found, a fetch that throws network, any other
//   failure api. No message, stack or serialized form of an error carries the token.
// - `parseShortcutUrl(text)`: `{ kind: "story" | "epic", workspace, id }` (id: the digits, a string) for
//   https://app.shortcut.com/<workspace>/story|epic/<id>[/<slug>]; null for anything else (http, another host).
// Every fetch is a fake: no test calls the real API; every token is fake. The module is loaded per test, so each test
// fails on its own until the module exists.
import { afterEach, describe, expect, it, vi } from "vitest";

const shortcut = () => import("../lib/shortcut");

const TOKEN = "test-token-aaaaaaaaWXYZ";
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
const story = (id: number, name: string, o: Record<string, unknown> = {}) => ({
  id,
  name,
  app_url: `https://app.shortcut.com/acme/story/${id}/${name.toLowerCase().replace(/\W+/g, "-")}`,
  story_type: "feature",
  epic_id: null,
  workflow_state_id: 500000001,
  workflow_id: 500000000,
  updated_at: "2026-12-07T12:00:00Z",
  archived: false,
  started: false,
  completed: false,
  owner_ids: [MEMBER_ID],
  parent_story_id: null,
  ...o,
});
const EPIC = { id: 7, name: "Billing retry flow", app_url: "https://app.shortcut.com/acme/epic/7/billing-retry-flow", archived: false, started: true, completed: false, stats: { num_stories_total: 2 } };

// A reply of the fake fetch: a JSON answer, or an error the fetch throws. The last reply repeats.
type Reply = { status?: number; body?: unknown; text?: string } | Error;
function fakeFetch(...replies: Reply[]) {
  const queue = [...replies];
  return vi.fn(async (_url: string | URL | Request, _init?: RequestInit) => {
    const r = queue.length > 1 ? queue.shift()! : queue[0];
    if (!r) throw new Error("no reply left");
    if (r instanceof Error) throw r;
    return new Response(r.text ?? JSON.stringify(r.body ?? null), { status: r.status ?? 200, headers: { "content-type": "application/json" } });
  });
}
type Fake = ReturnType<typeof fakeFetch>;
const req = (f: Fake, i = 0) => {
  const [url, init] = f.mock.calls[i];
  return { url: new URL(String(url)), method: String(init?.method ?? "GET").toUpperCase(), init: init ?? {}, headers: new Headers(init?.headers) };
};
async function client(f: Fake, token = TOKEN) {
  return (await shortcut()).createShortcut({ token, fetch: f as unknown as typeof fetch });
}
// The rejection, with everything it could print.
async function rejection(p: Promise<unknown>) {
  try {
    await p;
  } catch (e) {
    const err = e as Error & { kind?: string };
    return { err, text: `${err.name} ${err.message} ${String(err.stack)} ${JSON.stringify(err)}` };
  }
  throw new Error("expected a rejection");
}

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("transport", () => {
  it("member(): GET <base>/member with the Shortcut-Token header, JSON, and no Authorization header", async () => {
    const f = fakeFetch({ body: MEMBER });
    await (await client(f)).member();

    expect(f).toHaveBeenCalledTimes(1);
    const { url, method, headers } = req(f);
    expect(url.href).toBe(`${BASE}/member`);
    expect(method).toBe("GET");
    expect(headers.get("shortcut-token")).toBe(TOKEN);
    expect(headers.get("content-type")).toBe("application/json");
    expect(headers.has("authorization")).toBe(false);
  });

  it("the token is only in the Shortcut-Token header: never in the URL, never with Bearer", async () => {
    const f = fakeFetch({ body: MEMBER }, { status: 201, body: [] });
    await (await client(f)).myTodo();

    for (let i = 0; i < f.mock.calls.length; i++) {
      const { url, headers, init } = req(f, i);
      expect(url.href).not.toContain(TOKEN);
      expect(url.protocol).toBe("https:");
      expect(url.host).toBe("api.app.shortcut.com");
      expect([...headers.values()].join(" ")).not.toMatch(/bearer/i);
      expect(String(init.body ?? "")).not.toContain(TOKEN);
    }
  });

  it("every request carries an abort signal (a request never hangs the scheduler; contract fixed)", async () => {
    const f = fakeFetch({ body: MEMBER });
    await (await client(f)).member();
    expect(req(f).init.signal).toBeInstanceOf(AbortSignal);
  });

  it("without an injected fetch it uses the global fetch", async () => {
    const f = fakeFetch({ body: MEMBER });
    vi.stubGlobal("fetch", f);
    await (await shortcut()).createShortcut({ token: TOKEN }).member();

    expect(f).toHaveBeenCalledTimes(1);
    expect(req(f).url.href).toBe(`${BASE}/member`);
  });

  it("nothing in the module writes to the console", async () => {
    const spies = (["log", "info", "warn", "error", "debug", "trace"] as const).map((k) => vi.spyOn(console, k).mockImplementation(() => {}));
    const c = await client(fakeFetch({ body: MEMBER }, { status: 201, body: [story(101, "Fix the login")] }));
    await c.member();
    await c.myTodo();
    await (await client(fakeFetch({ status: 401, body: { message: "Unauthorized" } }))).member().catch(() => {});
    await (await client(fakeFetch(new Error("fetch failed")))).member().catch(() => {});
    for (const spy of spies) expect(spy).not.toHaveBeenCalled();
  });
});

describe("errors", () => {
  const cases: [string, Reply, string][] = [
    ["HTTP 401", { status: 401, body: { message: `Unauthorized ${TOKEN}` } }, "auth"],
    ["HTTP 401 with an empty body", { status: 401, text: "" }, "auth"],
    ["HTTP 429", { status: 429, body: { message: `Too many requests for ${TOKEN}` } }, "rate_limited"],
    ["HTTP 404", { status: 404, body: { message: "Resource not found." } }, "not_found"],
    ["HTTP 400", { status: 400, body: { message: "schema mismatch" } }, "api"],
    ["HTTP 422", { status: 422, body: { message: `Unprocessable ${TOKEN}` } }, "api"],
    ["HTTP 500", { status: 500, text: `<html>${TOKEN}</html>` }, "api"],
    ["HTTP 200 that is not JSON", { status: 200, text: "<html>maintenance</html>" }, "api"],
    ["a fetch that throws (its message quotes the token)", new Error(`connect ECONNREFUSED Shortcut-Token: ${TOKEN}`), "network"],
    ["a timeout", Object.assign(new Error("The operation was aborted due to timeout"), { name: "TimeoutError" }), "network"],
  ];
  for (const [why, reply, kind] of cases)
    it(`${why}: ShortcutError ${kind}, and nothing it prints carries the token`, async () => {
      const { ShortcutError } = await shortcut();
      const { err, text } = await rejection((await client(fakeFetch(reply))).member());

      expect(err).toBeInstanceOf(ShortcutError);
      expect(err.kind).toBe(kind);
      expect(text).not.toContain(TOKEN);
      expect(text).not.toContain(TOKEN.slice(-8));
    });

  it("ShortcutError is an Error named ShortcutError", async () => {
    const { ShortcutError } = await shortcut();
    const e = new ShortcutError("auth", "Shortcut: HTTP 401");
    expect(e).toBeInstanceOf(Error);
    expect(e.name).toBe("ShortcutError");
    expect(e.kind).toBe("auth");
  });
});

describe("member", () => {
  it("id, name, and the workspace: workspace2's name and url_slug as urlKey", async () => {
    const m = await (await client(fakeFetch({ body: MEMBER }))).member();
    expect(m).toEqual({ id: MEMBER_ID, name: "Alex", workspace: { name: "Acme", urlKey: "acme" } });
  });
});

describe("myTodo", () => {
  const SEARCH = { owner_ids: [MEMBER_ID], workflow_state_types: ["unstarted"], archived: false };

  it("the member first, then POST <base>/stories/search with the member's id, unstarted, not archived", async () => {
    const f = fakeFetch({ body: MEMBER }, { status: 201, body: [] });
    await (await client(f)).myTodo();

    expect(f).toHaveBeenCalledTimes(2);
    expect(req(f, 0).url.href).toBe(`${BASE}/member`);
    const s = req(f, 1);
    expect(s.url.href).toBe(`${BASE}/stories/search`);
    expect(s.method).toBe("POST");
    expect(s.headers.get("shortcut-token")).toBe(TOKEN);
    expect(s.headers.get("content-type")).toBe("application/json");
    expect(JSON.parse(String(s.init.body))).toEqual(SEARCH);
  });

  for (const status of [201, 200])
    it(`a search answered with HTTP ${status}: the stories as sc-<id>, in the API's order`, async () => {
      const a = story(101, "Fix the login");
      const b = story(102, "Export contracts as PDF", { updated_at: "2026-12-06T09:30:00Z", story_type: "bug" });
      const out = await (await client(fakeFetch({ body: MEMBER }, { status, body: [a, b] }))).myTodo();

      expect(out).toEqual([
        // F2 (JIDOKA-FLUXO): each item also has epic and parent, null here
        { identifier: "sc-101", title: "Fix the login", url: a.app_url, updatedAt: new Date("2026-12-07T12:00:00Z"), epic: null, parent: null, priority: null },
        { identifier: "sc-102", title: "Export contracts as PDF", url: b.app_url, updatedAt: new Date("2026-12-06T09:30:00Z"), epic: null, parent: null, priority: null },
      ]);
    });

  it("archived stories are left out", async () => {
    const out = await (await client(fakeFetch({ body: MEMBER }, { status: 201, body: [story(101, "Kept"), story(103, "Archived", { archived: true }), story(104, "Kept too")] }))).myTodo();
    expect(out.map((s) => s.identifier)).toEqual(["sc-101", "sc-104"]);
  });

  it("a 401 on the member call: auth, and no search request", async () => {
    const f = fakeFetch({ status: 401, body: { message: "Unauthorized" } });
    const { err } = await rejection((await client(f)).myTodo());
    expect(err.kind).toBe("auth");
    expect(f).toHaveBeenCalledTimes(1);
  });

  it("a 429 on the search: rate_limited", async () => {
    const { err } = await rejection((await client(fakeFetch({ body: MEMBER }, { status: 429, body: {} }))).myTodo());
    expect(err.kind).toBe("rate_limited");
  });
});

describe("parseShortcutUrl", () => {
  const parse = async (u: string) => (await shortcut()).parseShortcutUrl(u);

  for (const [url, ref] of [
    ["https://app.shortcut.com/acme/story/101", { kind: "story", workspace: "acme", id: "101" }],
    ["https://app.shortcut.com/acme/story/101/fix-the-login", { kind: "story", workspace: "acme", id: "101" }],
    ["https://app.shortcut.com/acme/story/101/fix-the-login?vc_group_by=day#activity", { kind: "story", workspace: "acme", id: "101" }],
    ["https://app.shortcut.com/acme/story/101/", { kind: "story", workspace: "acme", id: "101" }],
    ["https://app.shortcut.com/acme/epic/7", { kind: "epic", workspace: "acme", id: "7" }],
    ["https://app.shortcut.com/acme/epic/7/billing-retry-flow", { kind: "epic", workspace: "acme", id: "7" }],
  ] as const)
    it(`parses ${url}`, async () => {
      expect(await parse(url)).toEqual(ref);
    });

  for (const url of [
    "",
    "not a url",
    "app.shortcut.com/acme/story/101",
    "http://app.shortcut.com/acme/story/101",
    "https://shortcut.com/acme/story/101",
    "https://www.shortcut.com/acme/story/101",
    "https://app.shortcut.com.evil.example/acme/story/101",
    "https://evil.example/app.shortcut.com/acme/story/101",
    "https://app.shortcut.com:8443/acme/story/101",
    "https://app.shortcut.com/acme/story/abc",
    "https://app.shortcut.com/acme/story/",
    "https://app.shortcut.com/acme/story/101abc",
    "https://app.shortcut.com/acme/iteration/5",
    "https://app.shortcut.com/acme/epics",
    "https://app.shortcut.com/story/101",
    "https://linear.app/acme/issue/ACM-7120/export-contracts-as-pdf",
  ])
    it(`null for ${JSON.stringify(url)}`, async () => {
      expect(await parse(url)).toBeNull();
    });
});

describe("resolveUrl", () => {
  it("not a Shortcut URL: null without a request", async () => {
    const f = fakeFetch({ body: MEMBER });
    const c = await client(f);
    for (const url of ["https://linear.app/acme/issue/ACM-1/x", "http://app.shortcut.com/acme/story/101", "https://app.shortcut.com.evil.example/acme/story/101"])
      expect(await c.resolveUrl(url), url).toBeNull();
    expect(f).not.toHaveBeenCalled();
  });

  it("a story URL: GET <base>/stories/<id>, an issue sc-<id> with the API's title and app_url", async () => {
    const s = story(101, "Fix the login");
    const f = fakeFetch({ body: s });
    const out = await (await client(f)).resolveUrl("https://app.shortcut.com/acme/story/101");

    // F2 (JIDOKA-FLUXO): the resolved issue also has parent and epic, null here
    expect(out).toEqual({ kind: "issue", identifier: "sc-101", title: "Fix the login", url: s.app_url, parent: null, epic: null });
    expect(f).toHaveBeenCalledTimes(1);
    expect(req(f).url.href).toBe(`${BASE}/stories/101`);
    expect(req(f).method).toBe("GET");
    expect(req(f).headers.get("shortcut-token")).toBe(TOKEN);
  });

  it("an epic URL: the epic, then its stories; a project sc-epic-<id> with each story as sc-<id>", async () => {
    const a = story(201, "Retry a failed invoice", { epic_id: 7 });
    const b = story(202, "Show the retry count", { epic_id: 7 });
    const f = fakeFetch({ body: EPIC }, { body: [a, b] });
    const out = await (await client(f)).resolveUrl("https://app.shortcut.com/acme/epic/7/billing-retry-flow");

    expect(out).toEqual({
      kind: "project",
      name: "Billing retry flow",
      url: EPIC.app_url,
      identifier: "sc-epic-7",
      issues: [
        { identifier: "sc-201", title: "Retry a failed invoice", url: a.app_url },
        { identifier: "sc-202", title: "Show the retry count", url: b.app_url },
      ],
    });
    expect(f).toHaveBeenCalledTimes(2);
    expect(req(f, 0).url.pathname).toBe("/api/v3/epics/7");
    expect(req(f, 1).url.pathname).toBe("/api/v3/epics/7/stories");
    for (const i of [0, 1]) expect(req(f, i).method).toBe("GET");
  });

  it("a story that is missing or forbidden (404): null", async () => {
    expect(await (await client(fakeFetch({ status: 404, body: { message: "Resource not found." } }))).resolveUrl("https://app.shortcut.com/acme/story/999")).toBeNull();
  });

  it("an epic that is missing (404): null, without asking for its stories", async () => {
    const f = fakeFetch({ status: 404, body: { message: "Resource not found." } });
    expect(await (await client(f)).resolveUrl("https://app.shortcut.com/acme/epic/999")).toBeNull();
    expect(f).toHaveBeenCalledTimes(1);
  });

  it("a bad token still throws auth; a rate limit still throws rate_limited; neither carries the token", async () => {
    for (const [status, kind] of [
      [401, "auth"],
      [429, "rate_limited"],
    ] as const) {
      const { err, text } = await rejection((await client(fakeFetch({ status, body: { message: TOKEN } }))).resolveUrl("https://app.shortcut.com/acme/story/101"));
      expect(err.kind, String(status)).toBe(kind);
      expect(text).not.toContain(TOKEN);
    }
  });

  it("a network error throws network", async () => {
    const { err } = await rejection((await client(fakeFetch(new Error("fetch failed")))).resolveUrl("https://app.shortcut.com/acme/epic/7"));
    expect(err.kind).toBe("network");
  });
});

// ---------- JIDOKA-FLUXO F2: the parent and the epic of a story ----------
// myTodo() items and the issue resolveUrl() gives gain `epic: "sc-epic-<epic_id>" | null` and
// `parent: "sc-<parent_story_id>" | null`, so lib/parent-match.ts can find the work order a story joins.

describe("F2: a story's epic and parent", () => {
  it("AC1: myTodo gives epic sc-epic-<epic_id> and parent sc-<parent_story_id>, null when the story has none", async () => {
    const a = story(101, "Fix the login", { epic_id: 7, parent_story_id: 55 });
    const b = story(102, "Export contracts as PDF", { epic_id: 7 });
    const c = story(103, "Show the retry count", { parent_story_id: 55 });
    const d = story(104, "Loose story");
    const out = await (await client(fakeFetch({ body: MEMBER }, { status: 201, body: [a, b, c, d] }))).myTodo();

    expect(out.map((x) => [x.identifier, (x as { epic?: unknown }).epic, (x as { parent?: unknown }).parent])).toEqual([
      ["sc-101", "sc-epic-7", "sc-55"],
      ["sc-102", "sc-epic-7", null],
      ["sc-103", null, "sc-55"],
      ["sc-104", null, null],
    ]);
  });

  it("AC1: a story without the parent_story_id field (Sub-task feature off) has parent null", async () => {
    const { parent_story_id, ...bare } = story(101, "Fix the login", { epic_id: 7 });
    void parent_story_id;
    const out = await (await client(fakeFetch({ body: MEMBER }, { status: 201, body: [bare] }))).myTodo();
    expect(out[0]).toMatchObject({ identifier: "sc-101", epic: "sc-epic-7", parent: null });
  });

  it("AC1: resolveUrl of a story gives its parent and epic", async () => {
    const s = story(101, "Fix the login", { epic_id: 7, parent_story_id: 55 });
    const out = await (await client(fakeFetch({ body: s }))).resolveUrl("https://app.shortcut.com/acme/story/101");
    expect(out).toEqual({ kind: "issue", identifier: "sc-101", title: "Fix the login", url: s.app_url, parent: "sc-55", epic: "sc-epic-7" });
  });
});

// ---------- Board lifecycle: the story as the board has it now, the workflow's columns, and the one write ----------
// `lookup(["sc-<n>"])` -> { ref: "<story id>", identifier: "sc-<n>", team: "<workflow id>", column: <state name>, type,
// mine }[]: the member and the workflows once per client, then `GET stories/<n>` per story. `columns(workflow)` ->
// { ref: "<state id>", name, type }[] in workflow order. `move(ref, column)`: `PUT stories/<ref>` with
// `{ workflow_state_id }`.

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
      { id: 500000105, name: "Parked", type: "someday" },
    ],
  },
];
// Answers by route: the member, the workflows, and each story by its id (a story not listed here is a 404).
function board(stories: Record<number, Reply> = {}, put: Reply = { body: {} }) {
  const reply = (r: Reply) => {
    if (r instanceof Error) throw r;
    return new Response(r.text ?? JSON.stringify(r.body ?? null), { status: r.status ?? 200, headers: { "content-type": "application/json" } });
  };
  return vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
    const path = String(url).slice(BASE.length + 1);
    if (path === "member") return reply({ body: MEMBER });
    if (path === "workflows") return reply({ body: WORKFLOWS });
    const id = /^stories\/(\d+)$/.exec(path)?.[1];
    if (!id) throw new Error(`unexpected request ${path}`);
    if (init?.method === "PUT") return reply(put);
    return reply(stories[Number(id)] ?? { status: 404, body: { message: "Resource not found." } });
  }) as unknown as Fake;
}
const paths = (f: Fake) => f.mock.calls.map((_, i) => `${req(f, i).method} ${req(f, i).url.pathname.replace("/api/v3/", "")}`);

describe("lookup", () => {
  it("the member and the workflows, then GET stories/<n> for each story; no write", async () => {
    const f = board({ 101: { body: story(101, "Fix the login") }, 102: { body: story(102, "Retry billing") } });
    await (await client(f)).lookup(["sc-101", "SC-102"]);

    expect(paths(f).slice(0, 2).sort()).toEqual(["GET member", "GET workflows"]);
    expect(paths(f).slice(2)).toEqual(["GET stories/101", "GET stories/102"]);
    for (let i = 0; i < f.mock.calls.length; i++) expect(req(f, i).headers.get("shortcut-token")).toBe(TOKEN);
  });

  it("each story: ref its id, sc-<id>, team its workflow, the state name as column, the state type, and whether the member owns it", async () => {
    const f = board({
      101: { body: story(101, "Fix the login", { workflow_state_id: 500000001 }) },
      102: { body: story(102, "Retry billing", { workflow_state_id: 500000002, owner_ids: ["00000000-0000-4000-8000-000000000999"] }) },
      103: { body: story(103, "Send receipts", { workflow_state_id: 500000003, owner_ids: [] }) },
      104: { body: story(104, "Old flow", { workflow_state_id: 500000004 }) },
      105: { body: story(105, "Support case", { workflow_state_id: 500000103, workflow_id: 500000100 }) },
    });
    expect(await (await client(f)).lookup(["sc-101", "sc-102", "sc-103", "sc-104", "sc-105"])).toEqual([
      { ref: "101", identifier: "sc-101", team: "500000000", column: "Icebox", type: "backlog", mine: true },
      { ref: "102", identifier: "sc-102", team: "500000000", column: "Ready for Dev", type: "todo", mine: false },
      { ref: "103", identifier: "sc-103", team: "500000000", column: "In Development", type: "started", mine: false },
      { ref: "104", identifier: "sc-104", team: "500000000", column: "Completed", type: "done", mine: true },
      { ref: "105", identifier: "sc-105", team: "500000100", column: "Working", type: "started", mine: true }, // the type in any case
    ]);
  });

  it("an archived story counts as canceled, in whatever column it is", async () => {
    const f = board({ 101: { body: story(101, "Fix the login", { workflow_state_id: 500000003, archived: true }) } });
    expect(await (await client(f)).lookup(["sc-101"])).toEqual([{ ref: "101", identifier: "sc-101", team: "500000000", column: "In Development", type: "canceled", mine: true }]);
  });

  it("a state type the client does not know is a canceled column", async () => {
    const f = board({ 101: { body: story(101, "Fix the login", { workflow_state_id: 500000105 }) } });
    expect((await (await client(f)).lookup(["sc-101"]))[0]).toMatchObject({ column: "Parked", type: "canceled" });
  });

  it("a story that 404s is left out, and so is one whose state the workflows do not list; the others still come", async () => {
    const f = board({ 101: { body: story(101, "Fix the login") }, 103: { body: story(103, "Send receipts", { workflow_state_id: 599999999 }) } });
    expect((await (await client(f)).lookup(["sc-101", "sc-102", "sc-103"])).map((s) => s.identifier)).toEqual(["sc-101"]);
    expect(paths(f).slice(2)).toEqual(["GET stories/101", "GET stories/102", "GET stories/103"]);
  });

  it("an identifier of another shape is skipped; with none left, no request", async () => {
    const f = board({ 101: { body: story(101, "Fix the login") } });
    const c = await client(f);
    expect(await c.lookup(["ACM-12", "sc-epic-7", "sc-", "101", ""])).toEqual([]);
    expect(f).not.toHaveBeenCalled();

    expect((await c.lookup(["ACM-12", "sc-101"])).map((s) => s.identifier)).toEqual(["sc-101"]);
    expect(paths(f).slice(2)).toEqual(["GET stories/101"]);
  });

  it("the member and the workflows are asked once per client", async () => {
    const f = board({ 101: { body: story(101, "Fix the login") } });
    const c = await client(f);
    await c.lookup(["sc-101"]);
    await c.lookup(["sc-101"]);
    expect(paths(f).filter((p) => p === "GET member" || p === "GET workflows")).toHaveLength(2);
    expect(paths(f).filter((p) => p === "GET stories/101")).toHaveLength(2);
  });

  it("an error that is not a 404 still throws its kind, and does not carry the token", async () => {
    for (const [status, kind] of [
      [401, "auth"],
      [429, "rate_limited"],
      [500, "api"],
    ] as const) {
      const { err, text } = await rejection((await client(board({ 101: { status, body: { message: TOKEN } } }))).lookup(["sc-101"]));
      expect(err.kind, String(status)).toBe(kind);
      expect(text).not.toContain(TOKEN);
    }
  });
});

describe("columns", () => {
  it("the states of the workflow, in its order: ref the state's id, its name and type", async () => {
    const f = board();
    const c = await client(f);
    expect(await c.columns("500000000")).toEqual([
      { ref: "500000001", name: "Icebox", type: "backlog" },
      { ref: "500000002", name: "Ready for Dev", type: "todo" },
      { ref: "500000003", name: "In Development", type: "started" },
      { ref: "500000004", name: "Completed", type: "done" },
    ]);
    expect(await c.columns("500000100")).toEqual([
      { ref: "500000101", name: "Triage", type: "backlog" },
      { ref: "500000103", name: "Working", type: "started" },
      { ref: "500000104", name: "Closed", type: "done" },
      { ref: "500000105", name: "Parked", type: "canceled" },
    ]);
    expect(paths(f)).toEqual(["GET workflows"]); // once for both
  });

  it("a workflow the workspace does not have: no columns", async () => {
    expect(await (await client(board())).columns("599999999")).toEqual([]);
  });
});

describe("move", () => {
  it("PUT stories/<ref> with { workflow_state_id } as a number, the token in its header only", async () => {
    const f = board();
    await expect((await client(f)).move("101", "500000003")).resolves.toBeUndefined();

    expect(paths(f)).toEqual(["PUT stories/101"]);
    const { init, headers, url } = req(f);
    expect(JSON.parse(String(init.body))).toEqual({ workflow_state_id: 500000003 });
    expect(headers.get("shortcut-token")).toBe(TOKEN);
    expect(headers.has("authorization")).toBe(false);
    expect(url.href).not.toContain(TOKEN);
    expect(String(init.body)).not.toContain(TOKEN);
  });

  it("a story Shortcut refuses to move throws (a 404 too), and no error text carries the token", async () => {
    for (const [status, kind] of [
      [404, "not_found"],
      [401, "auth"],
      [422, "api"],
    ] as const) {
      const { err, text } = await rejection((await client(board({}, { status, body: { message: TOKEN } }))).move("101", "500000003"));
      expect(err.kind, String(status)).toBe(kind);
      expect(text).not.toContain(TOKEN);
    }
  });

  it("a network error throws network, without the fetch error's text", async () => {
    const { err, text } = await rejection((await client(board({}, new Error(`fetch failed for ${TOKEN}`)))).move("101", "500000003"));
    expect(err.kind).toBe("network");
    expect(text).not.toContain(TOKEN);
  });
});

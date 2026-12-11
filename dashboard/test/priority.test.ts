// The tickets' priority: read from Linear and Shortcut, and used by the scheduler's start order and the auto intake.
import { describe, expect, it, vi } from "vitest";
import { createLinear } from "../lib/linear";
import { createShortcut } from "../lib/shortcut";
import { decide } from "../runner/decide";
import { readPriorities } from "../runner/priorities";
import { wo } from "./runner-fixtures";

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
const ALFA = "/Users/dev/www/app-alfa";

describe("Linear priority", () => {
  const node = (n: number, priority: number | null | undefined) => ({
    id: `i-${n}`, identifier: `ACM-${n}`, title: `Ticket ${n}`, url: `https://linear.app/acme/issue/ACM-${n}/ticket-${n}`,
    updatedAt: "2026-12-06T12:00:00.000Z", state: { name: "Todo", type: "unstarted" }, team: { key: "ACM" }, project: null, parent: null, priority,
  });
  it("myTodo and myTasks ask for the priority; 1 to 4 are kept, 0 and a missing one are none", async () => {
    const f = vi.fn(async () => json({ data: { issues: { nodes: [node(1, 1), node(2, 4), node(3, 0), node(4, undefined), node(5, 9)], pageInfo: { hasNextPage: false, endCursor: null } } } }));
    const c = createLinear({ token: "test-token-aaaaaaaaWXYZ", fetch: f as unknown as typeof fetch } as Parameters<typeof createLinear>[0]);
    expect((await c.myTodo()).map((i) => i.priority)).toEqual([1, 4, null, null, null]);
    expect((await c.myTasks()).map((i) => i.priority)).toEqual([1, 4, null, null, null]);
    for (const call of f.mock.calls as unknown as [string, RequestInit][]) expect(JSON.parse(String(call[1].body)).query).toMatch(/\bpriority\b/);
  });
});

describe("Shortcut priority", () => {
  const FIELDS = [
    { name: "Technical Area", canonical_name: "technical-area", values: [{ id: "v-api", position: 0 }] },
    { name: "Priority", canonical_name: "priority", values: [{ id: "v-highest", position: 0 }, { id: "v-high", position: 1 }, { id: "v-lowest", position: 4 }] },
  ];
  const story = (id: number, custom_fields?: { field_id: string; value_id: string }[]) => ({
    id, name: `Story ${id}`, app_url: `https://app.shortcut.com/acme/story/${id}`, updated_at: "2026-12-07T12:00:00Z", archived: false, workflow_state_id: 1, custom_fields,
  });
  const STORIES = [story(1, [{ field_id: "f-area", value_id: "v-api" }, { field_id: "f-pri", value_id: "v-high" }]), story(2, [{ field_id: "f-pri", value_id: "v-lowest" }]), story(3, [{ field_id: "f-area", value_id: "v-api" }]), story(4)];
  const fake = (fields: Response | (() => Response)) =>
    vi.fn(async (url: string | URL | Request) => {
      const path = String(url).split("/api/v3/")[1];
      if (path === "member") return json({ id: "m-1", name: "Alex", workspace2: { name: "Acme", url_slug: "acme" } });
      if (path === "workflows") return json([{ states: [{ id: 1, name: "To Do", type: "unstarted" }] }]);
      if (path === "custom-fields") return typeof fields === "function" ? fields() : fields.clone();
      return json(STORIES, 201);
    });
  const client = (f: ReturnType<typeof fake>) => createShortcut({ token: "test-token-ccccccccMNOP", fetch: f as unknown as typeof fetch });

  it("the rank of the story's Priority value: 1 for the first value; none without the field's value", async () => {
    const f = fake(json(FIELDS));
    const c = client(f);
    expect((await c.myTodo()).map((s) => s.priority)).toEqual([2, 5, null, null]);
    expect((await c.myTasks()).map((s) => s.priority)).toEqual([2, 5, null, null]);
    expect(f.mock.calls.filter(([u]) => String(u).endsWith("/custom-fields"))).toHaveLength(1); // asked once per client
  });
  it("the custom fields fail: the stories still list, with no priority", async () => {
    expect((await client(fake(() => json({}, 500))).myTodo()).map((s) => s.priority)).toEqual([null, null, null, null]);
  });
});

describe("readPriorities", () => {
  it("one ask per board token and per account in no board; a failed source gives nothing; ids in any case", async () => {
    const lists: Record<string, { identifier: string; priority: number | null }[] | Error> = {
      "lin-board": [{ identifier: "ACM-1", priority: 2 }, { identifier: "ACM-2", priority: null }],
      "sc-board": [{ identifier: "sc-7", priority: 1 }],
      "lin-solo": new Error("down"),
    };
    const make = vi.fn(({ token }: { token: string }) => ({
      myTasks: async () => {
        const l = lists[token];
        if (l instanceof Error) throw l;
        return l;
      },
    }));
    const priority = await readPriorities({
      listBoards: async () => [{ id: "acme", accounts: ["claude-acme", "claude-acme2"] } as never],
      listAccounts: async () => [{ name: "claude-acme" }, { name: "claude-acme2" }, { name: "claude-beta" }] as never,
      boardToken: async (_b, tracker) => (tracker === "linear" ? "lin-board" : "sc-board"),
      linearToken: async () => "lin-solo",
      shortcutToken: async () => null,
      createLinear: make,
      createShortcut: make,
    });
    expect([priority("ACM-1"), priority("acm-1"), priority("ACM-2"), priority("SC-7"), priority("ACM-9")]).toEqual([2, 2, null, 1, null]);
    expect(make.mock.calls.map((c) => c[0].token).sort()).toEqual(["lin-board", "lin-solo", "sc-board"]);
  });
});

describe("decide: start order", () => {
  const old = (ticket: string, day: number) => wo(ticket, { status: "ready", repo: ALFA, updatedAt: new Date(`2026-12-0${day}T12:00:00Z`) });
  const run = (priority?: (t: string) => number | null) =>
    decide({ states: [old("ACM-1", 1), old("ACM-2", 2), old("ACM-3", 3), old("ACM-4", 4)], sessions: [], prs: {}, clientOf: () => "claude-acme", maxParallel: () => 2, weekUsed: () => 10, priority });
  const started = (out: ReturnType<typeof run>) => out.actions.flatMap((a) => (a.type === "start_lead" ? [a.ticket] : []));

  it("without priorities: the oldest first", () => {
    expect(started(run())).toEqual(["ACM-1", "ACM-2"]);
  });
  it("the highest priority takes the free places; a ticket with no priority comes after; ties by age", () => {
    const p: Record<string, number> = { "ACM-3": 1, "ACM-4": 2, "ACM-2": 2 };
    expect(started(run((t) => p[t] ?? null))).toEqual(["ACM-3", "ACM-2"]);
    expect(run((t) => p[t] ?? null).waiting).toEqual([{ ticket: "ACM-4", reason: "limit" }, { ticket: "ACM-1", reason: "limit" }]);
  });
});

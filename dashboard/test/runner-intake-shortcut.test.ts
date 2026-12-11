// SHORTCUT · runner/intake.ts `watchIntake(deps)` with Shortcut. deps gain `{ shortcutToken, createShortcut }`.
// - An account with auto intake on is watched on each tracker it has a token for: Linear (myTodo of lib/linear.ts),
//   Shortcut (myTodo of lib/shortcut.ts: `{ identifier: "sc-<id>", title, url, updatedAt }`), or both.
// - The cap of 3 new plans per account per call covers both trackers together.
// - "no usable token" only for an account with neither token. Error lines name the account and the tracker, never a
//   token. One tracker's error does not stop the other.
// - runner/main.ts passes shortcutToken and createShortcut to watchIntake.
// settings.json and the state folders live in a temp workflows root; both trackers and planWorkOrder are fakes.
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { normRepo, readClientSettings } from "../lib/client-settings";
import { LinearError, type TodoIssue } from "../lib/linear";
import { readStates } from "../lib/sources/states";
import { realTmp } from "./runner-fixtures";

const watch = async (d: unknown) => (await import("../runner/intake")).watchIntake(d as never);
const ShortcutError = async () => (await import("../lib/shortcut")).ShortcutError;

const LIN_ACME = "test-token-aaaaaaaaWXYZ";
const SC_ACME = "test-token-bbbbbbbbQRST";
const SC_MAIN = "test-token-ccccccccMNOP";
const ACCOUNTS = [
  { name: "claude", configDir: "/Users/dev/.claude" },
  { name: "claude-acme", configDir: "/Users/dev/.claude-acme" },
];

let root: string;
let W: string;

const issue = (identifier: string): TodoIssue => ({
  id: `id-${identifier}`,
  identifier,
  title: `Work on ${identifier}`,
  url: `https://linear.app/acme/issue/${identifier}/work`,
  team: identifier.split("-")[0],
  project: null,
  parent: null,
  updatedAt: new Date("2026-12-07T12:00:00Z"),
  priority: null,
});
const story = (id: number, title = `Story ${id}`) => ({ identifier: `sc-${id}`, title, url: `https://app.shortcut.com/acme/story/${id}/story-${id}`, updatedAt: new Date("2026-12-07T12:00:00Z") });
type Story = ReturnType<typeof story>;

function settings(clients: Record<string, unknown>) {
  writeFileSync(join(W, "settings.json"), JSON.stringify({ clients, repos: {} }, null, 2));
}
function state(folder: string) {
  mkdirSync(join(W, folder), { recursive: true });
  writeFileSync(join(W, folder, "state.md"), `---\nticket: ${folder}\nkind: work_order\nstatus: planning\n---\n`);
}

function deps(o: { linear?: Record<string, TodoIssue[] | Error>; shortcut?: Record<string, Story[] | Error>; linearTokens?: Record<string, string>; shortcutTokens?: Record<string, string> } = {}) {
  const linearTokens = o.linearTokens ?? {};
  const shortcutTokens = o.shortcutTokens ?? {};
  const answer = <T>(r: T[] | Error | undefined) => async () => {
    if (r instanceof Error) throw r;
    return r ?? [];
  };
  return {
    workflows: W,
    listAccounts: vi.fn(async () => ACCOUNTS),
    readClientSettings: vi.fn(() => readClientSettings()),
    linearToken: vi.fn(async (a: string) => linearTokens[a] ?? null),
    createLinear: vi.fn(({ token }: { token: string }) => ({ myTodo: vi.fn(answer(o.linear?.[token])), viewer: vi.fn(), notifications: vi.fn(), resolveUrl: vi.fn() })),
    shortcutToken: vi.fn(async (a: string) => shortcutTokens[a] ?? null),
    createShortcut: vi.fn(({ token }: { token: string }) => ({ myTodo: vi.fn(answer(o.shortcut?.[token])), member: vi.fn(), resolveUrl: vi.fn() })),
    readStates: vi.fn(() => readStates()),
    planWorkOrder: vi.fn(async (i: { ticket: string }) => {
      state(i.ticket);
      return { ok: true, id: i.ticket, address: "t50" };
    }),
  };
}
type D = ReturnType<typeof deps>;
const planned = (d: D) => d.planWorkOrder.mock.calls.map((c) => c[0] as Record<string, unknown>);

beforeEach(() => {
  root = realTmp("jidoka-intake-sc-");
  W = join(root, "workflows");
  mkdirSync(W, { recursive: true });
  vi.stubEnv("HOME", "/Users/dev");
  vi.stubEnv("JIDOKA_WORKFLOWS", W);
  settings({
    "claude-acme": { autoIntake: true, repos: ["~/www/app-alfa", "/Users/dev/www/app-alfa-api"] },
    claude: { autoIntake: false, repos: ["/Users/dev/www/app-gama"] },
  });
});
afterEach(() => {
  vi.unstubAllEnvs();
  rmSync(root, { recursive: true, force: true });
});

describe("watchIntake with a Shortcut-only account", () => {
  it("plans each unstarted story as sc-<id>, with autoIntake, the account, its FIRST repo, title, url and a request with both", async () => {
    const d = deps({ shortcutTokens: { "claude-acme": SC_ACME }, shortcut: { [SC_ACME]: [story(101, "Fix the login")] } });
    const out = await watch(d);

    expect(out).toEqual({ planned: ["sc-101"], joined: [], errors: [] });
    const p = planned(d)[0];
    expect(p).toMatchObject({ ticket: "sc-101", title: "Fix the login", url: "https://app.shortcut.com/acme/story/101/story-101", account: "claude-acme", autoIntake: true });
    expect(normRepo(String(p.repo))).toBe("/Users/dev/www/app-alfa");
    expect(String(p.request)).toContain("Fix the login");
    expect(String(p.request)).toContain("https://app.shortcut.com/acme/story/101/story-101");
    expect(d.createShortcut.mock.calls.map((c) => c[0].token)).toEqual([SC_ACME]);
    expect(d.createLinear).not.toHaveBeenCalled();
  });

  it("no 'no usable token' line for an account that has a Shortcut token", async () => {
    const d = deps({ shortcutTokens: { "claude-acme": SC_ACME }, shortcut: { [SC_ACME]: [] } });
    expect(await watch(d)).toEqual({ planned: [], joined: [], errors: [] });
  });

  it("at most 3 new plans per call; the rest wait; never twice; a story with a state folder is skipped", async () => {
    state("sc-100");
    const d = deps({ shortcutTokens: { "claude-acme": SC_ACME }, shortcut: { [SC_ACME]: [100, 101, 102, 103, 104].map((i) => story(i)) } });
    expect((await watch(d)).planned).toEqual(["sc-101", "sc-102", "sc-103"]);
    expect((await watch(d)).planned).toEqual(["sc-104"]);
    expect((await watch(d)).planned).toEqual([]);
    expect(planned(d).map((p) => p.ticket)).toEqual(["sc-101", "sc-102", "sc-103", "sc-104"]);
  });

  it("a ShortcutError is one error line naming the account and Shortcut, without the token", async () => {
    const E = await ShortcutError();
    const d = deps({ shortcutTokens: { "claude-acme": SC_ACME }, shortcut: { [SC_ACME]: new E("auth", `Shortcut: HTTP 401 ${SC_ACME}`) } });
    const out = await watch(d);
    expect(out.planned).toEqual([]);
    expect(out.errors).toHaveLength(1);
    expect(out.errors[0]).toContain("claude-acme");
    expect(out.errors[0]).toContain("Shortcut");
    expect(out.errors[0]).not.toContain(SC_ACME.slice(-8));
  });
});

describe("watchIntake with both trackers", () => {
  const both = (linear: TodoIssue[] | Error, shortcut: Story[] | Error) =>
    deps({ linearTokens: { "claude-acme": LIN_ACME }, shortcutTokens: { "claude-acme": SC_ACME }, linear: { [LIN_ACME]: linear }, shortcut: { [SC_ACME]: shortcut } });

  it("plans from Linear and from Shortcut on the same account", async () => {
    const d = both([issue("ACM-1")], [story(101)]);
    const out = await watch(d);
    expect(out.planned.toSorted()).toEqual(["ACM-1", "sc-101"]);
    expect(out.errors).toEqual([]);
    expect(planned(d).every((p) => p.account === "claude-acme" && p.autoIntake === true)).toBe(true);
  });

  it("the cap of 3 covers both trackers: 4 + 4 items plan 3, then 3, then 2, each once", async () => {
    const d = both(["ACM-1", "ACM-2", "ACM-3", "ACM-4"].map(issue), [101, 102, 103, 104].map((i) => story(i)));
    const counts = [];
    for (let i = 0; i < 4; i++) counts.push((await watch(d)).planned.length);
    expect(counts).toEqual([3, 3, 2, 0]);
    const all = planned(d).map((p) => p.ticket);
    expect(all.toSorted()).toEqual(["ACM-1", "ACM-2", "ACM-3", "ACM-4", "sc-101", "sc-102", "sc-103", "sc-104"]);
  });

  it("the cap is per account: another account with Shortcut can still start 3", async () => {
    settings({
      "claude-acme": { autoIntake: true, repos: ["/Users/dev/www/app-alfa"] },
      claude: { autoIntake: true, repos: ["/Users/dev/www/app-gama"] },
    });
    const d = deps({
      linearTokens: { "claude-acme": LIN_ACME },
      shortcutTokens: { "claude-acme": SC_ACME, claude: SC_MAIN },
      linear: { [LIN_ACME]: ["ACM-1", "ACM-2"].map(issue) },
      shortcut: { [SC_ACME]: [101, 102].map((i) => story(i)), [SC_MAIN]: [201, 202, 203, 204].map((i) => story(i)) },
    });
    const out = await watch(d);
    expect(planned(d).filter((p) => p.account === "claude-acme")).toHaveLength(3);
    expect(planned(d).filter((p) => p.account === "claude").map((p) => p.ticket)).toEqual(["sc-201", "sc-202", "sc-203"]);
    expect(out.planned).toHaveLength(6);
  });

  it("a Shortcut error does not stop Linear: one line naming Shortcut, the Linear issue is planned", async () => {
    const E = await ShortcutError();
    const out = await watch(both([issue("ACM-1")], new E("rate_limited", "Shortcut: HTTP 429")));
    expect(out.planned).toEqual(["ACM-1"]);
    expect(out.errors).toHaveLength(1);
    expect(out.errors[0]).toContain("claude-acme");
    expect(out.errors[0]).toContain("Shortcut");
    expect(out.errors[0]).not.toMatch(/no usable/);
  });

  it("a Linear error does not stop Shortcut: one line naming Linear, the story is planned", async () => {
    const out = await watch(both(new LinearError("auth", `Linear: bad key ${LIN_ACME}`), [story(101)]));
    expect(out.planned).toEqual(["sc-101"]);
    expect(out.errors).toHaveLength(1);
    expect(out.errors[0]).toContain("claude-acme");
    expect(out.errors[0]).toContain("Linear");
    for (const t of [LIN_ACME, SC_ACME]) expect(out.errors[0]).not.toContain(t.slice(-8));
  });

  it("both trackers fail: two lines, one per tracker, no token in either", async () => {
    const E = await ShortcutError();
    const out = await watch(both(new LinearError("network", "Linear request failed"), new E("network", "Shortcut request failed")));
    expect(out.planned).toEqual([]);
    expect(out.errors).toHaveLength(2);
    expect(out.errors.some((e) => e.includes("Linear"))).toBe(true);
    expect(out.errors.some((e) => e.includes("Shortcut"))).toBe(true);
    for (const e of out.errors) for (const t of [LIN_ACME, SC_ACME]) expect(e).not.toContain(t.slice(-8));
  });
});

describe("watchIntake with neither token", () => {
  it("one 'no usable token' line, and no request to either tracker", async () => {
    const d = deps();
    const out = await watch(d);
    expect(out.planned).toEqual([]);
    expect(out.errors).toHaveLength(1);
    expect(out.errors[0]).toContain("claude-acme");
    expect(out.errors[0]).toMatch(/no usable .*token/);
    expect(d.shortcutToken).toHaveBeenCalledWith("claude-acme");
    expect(d.createLinear).not.toHaveBeenCalled();
    expect(d.createShortcut).not.toHaveBeenCalled();
  });

  it("an account with auto intake off is never asked for a Shortcut token", async () => {
    const d = deps({ shortcutTokens: { claude: SC_MAIN }, shortcut: { [SC_MAIN]: [story(201)] } });
    await watch(d);
    expect(d.shortcutToken).not.toHaveBeenCalledWith("claude");
    expect(d.createShortcut.mock.calls.map((c) => c[0].token)).not.toContain(SC_MAIN);
  });
});

describe("the scheduler wires Shortcut into the watch (runner/main.ts)", () => {
  it("watchIntake gets shortcutToken and createShortcut", () => {
    const src = readFileSync(fileURLToPath(new URL("../runner/main.ts", import.meta.url)), "utf8");
    const call = src.slice(src.indexOf("watchIntake({"), src.indexOf("})", src.indexOf("watchIntake({")));
    expect(call).toMatch(/\bshortcutToken\b/);
    expect(call).toMatch(/\bcreateShortcut\b/);
  });
});

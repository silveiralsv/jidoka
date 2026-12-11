// JIDOKA-ENXUTO UI-PLAN (P11) · runner/intake.ts `watchIntake(deps)`: the auto-intake watch the scheduler calls (AC21).
// deps `{ workflows, listAccounts, readClientSettings, linearToken, createLinear, readStates, planWorkOrder }`.
// For each account with `clients.<account>.autoIntake: true` and a usable Linear token: myTodo(); each issue with no
// state folder (and no state whose ticket equals it) gets planWorkOrder({ autoIntake: true, account, repo: the
// account's FIRST repo, title, url, request: title + url }). At most 3 new plans per account per call.
// runner/main.ts `dueIntake(lastMs, nowMs)`: at most one watch every 15 minutes.
// settings.json and the state folders live in a temp workflows root; Linear and planWorkOrder are fakes.
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { normRepo, readClientSettings } from "../lib/client-settings";
import { LinearError, type TodoIssue } from "../lib/linear";
import { readStates } from "../lib/sources/states";
import { realTmp } from "./runner-fixtures";

const watch = async (d: unknown) => (await import("../runner/intake")).watchIntake(d as never);

const TOKEN_ACME = "test-token-aaaaaaaaWXYZ";
const TOKEN_BETA = "test-token-bbbbbbbbQRST";
const TOKEN_MAIN = "test-token-ccccccccMNOP";
const ACCOUNTS = [
  { name: "claude", configDir: "/Users/dev/.claude" },
  { name: "claude-acme", configDir: "/Users/dev/.claude-acme" },
  { name: "claude-beta", configDir: "/Users/dev/.claude-beta" },
];

let root: string;
let W: string;

const issue = (identifier: string, title = `Work on ${identifier}`): TodoIssue => ({
  id: `id-${identifier}`,
  identifier,
  title,
  url: `https://linear.app/acme/issue/${identifier}/${title.toLowerCase().replace(/\W+/g, "-")}`,
  team: identifier.split("-")[0],
  project: null,
  parent: null,
  updatedAt: new Date("2026-12-07T12:00:00Z"),
  priority: null,
});

function settings(clients: Record<string, unknown>) {
  writeFileSync(join(W, "settings.json"), JSON.stringify({ clients, repos: {} }, null, 2));
}
function state(folder: string, ticket = folder) {
  mkdirSync(join(W, folder), { recursive: true });
  writeFileSync(join(W, folder, "state.md"), `---\nticket: ${ticket}\nkind: work_order\nstatus: planning\n---\n`);
}

type Todo = Record<string, TodoIssue[] | Error>;
function deps(todo: Todo, o: Record<string, unknown> = {}) {
  const myTodo: Record<string, ReturnType<typeof vi.fn>> = {};
  const tokens: Record<string, string | null> = { "claude-acme": TOKEN_ACME, "claude-beta": TOKEN_BETA, claude: TOKEN_MAIN };
  const d = {
    workflows: W,
    listAccounts: vi.fn(async () => ACCOUNTS),
    readClientSettings: vi.fn(() => readClientSettings()),
    linearToken: vi.fn(async (a: string) => tokens[a] ?? null),
    createLinear: vi.fn(({ token }: { token: string }) => {
      myTodo[token] ??= vi.fn(async () => {
        const r = todo[token] ?? [];
        if (r instanceof Error) throw r;
        return r;
      });
      return { myTodo: myTodo[token], viewer: vi.fn(), notifications: vi.fn(), resolveUrl: vi.fn() };
    }),
    // SHORTCUT: no account has a Shortcut token in these tests; the Linear path alone is under test.
    shortcutToken: vi.fn(async (a: string) => (void a, null as string | null)),
    createShortcut: vi.fn((o: { token: string }) => (void o, { myTodo: vi.fn(async () => []), member: vi.fn(), resolveUrl: vi.fn() })),
    readStates: vi.fn(() => readStates()),
    // as the real one: the state folder exists after a plan
    planWorkOrder: vi.fn(async (i: { ticket: string }) => {
      state(i.ticket);
      return { ok: true, id: i.ticket, address: "t50" };
    }),
    myTodo,
    tokens,
    ...o,
  };
  return d;
}
type D = ReturnType<typeof deps>;
const planned = (d: D) => d.planWorkOrder.mock.calls.map((c) => c[0] as Record<string, unknown>);
const tokensUsed = (d: D) => d.createLinear.mock.calls.map((c) => c[0].token);

beforeEach(() => {
  root = realTmp("jidoka-intake-watch-");
  W = join(root, "workflows");
  mkdirSync(W, { recursive: true });
  vi.stubEnv("HOME", "/Users/dev");
  vi.stubEnv("JIDOKA_WORKFLOWS", W);
  settings({
    "claude-acme": { autoIntake: true, repos: ["~/www/app-alfa", "/Users/dev/www/app-alfa-api"] },
    "claude-beta": { autoIntake: false, repos: ["/Users/dev/www/app-beta"] },
    claude: { repos: ["/Users/dev/www/app-gama"] },
  });
});
afterEach(() => {
  vi.unstubAllEnvs();
  rmSync(root, { recursive: true, force: true });
});

describe("watchIntake", () => {
  it("AC21: auto intake on for claude-acme, off for claude-beta: only claude-acme's Todo gets plans, claude-beta is never queried", async () => {
    const d = deps({ [TOKEN_ACME]: [issue("ACM-7120")], [TOKEN_BETA]: [issue("BET-42")] });

    const out = await watch(d);

    expect(out).toEqual({ planned: ["ACM-7120"], joined: [], errors: [] });
    expect(planned(d).map((p) => p.account)).toEqual(["claude-acme"]);
    expect(tokensUsed(d)).toEqual([TOKEN_ACME]); // zero Linear requests for claude-beta (and claude)
    expect(tokensUsed(d)).not.toContain(TOKEN_BETA);
  });

  it("each plan: autoIntake true, the account, its FIRST repo, the issue's title and url, a request with both", async () => {
    const i = issue("ACM-7120", "Export contracts as PDF");
    const d = deps({ [TOKEN_ACME]: [i] });
    await watch(d);

    const p = planned(d)[0];
    expect(p).toMatchObject({ ticket: "ACM-7120", title: "Export contracts as PDF", url: i.url, account: "claude-acme", autoIntake: true });
    expect(normRepo(String(p.repo))).toBe("/Users/dev/www/app-alfa");
    expect(String(p.request)).toContain("Export contracts as PDF");
    expect(String(p.request)).toContain(i.url);
  });

  it("skips an issue that has a state folder, or a state (in any folder) whose ticket is the identifier", async () => {
    state("ACM-7121");
    state("ACM-7122-v1", "ACM-7122");
    const d = deps({ [TOKEN_ACME]: [issue("ACM-7121"), issue("ACM-7122"), issue("ACM-7123")] });

    expect(await watch(d)).toEqual({ planned: ["ACM-7123"], joined: [], errors: [] });
    expect(planned(d).map((p) => p.ticket)).toEqual(["ACM-7123"]);
  });

  it("at most 3 new plans per account per call, in myTodo's order; the rest wait for the next call; never twice", async () => {
    const todo = { [TOKEN_ACME]: ["ACM-7201", "ACM-7202", "ACM-7203", "ACM-7204", "ACM-7205"].map((t) => issue(t)) };
    const d = deps(todo);

    expect((await watch(d)).planned).toEqual(["ACM-7201", "ACM-7202", "ACM-7203"]);
    expect((await watch(d)).planned).toEqual(["ACM-7204", "ACM-7205"]);
    expect((await watch(d)).planned).toEqual([]);
    const all = planned(d).map((p) => p.ticket);
    expect(all).toEqual(["ACM-7201", "ACM-7202", "ACM-7203", "ACM-7204", "ACM-7205"]);
  });

  it("the highest priority gets the 3 plans first; a ticket with no priority comes last; ties keep myTodo's order", async () => {
    const pri: Record<string, number | null> = { "ACM-7301": null, "ACM-7302": 3, "ACM-7303": 1, "ACM-7304": 3, "ACM-7305": 2 };
    const d = deps({ [TOKEN_ACME]: Object.keys(pri).map((t) => ({ ...issue(t), priority: pri[t] })) });

    expect((await watch(d)).planned).toEqual(["ACM-7303", "ACM-7305", "ACM-7302"]);
    expect((await watch(d)).planned).toEqual(["ACM-7304", "ACM-7301"]);
  });

  it("the cap of 3 is per account: two accounts with auto intake can each start 3", async () => {
    settings({
      "claude-acme": { autoIntake: true, repos: ["/Users/dev/www/app-alfa"] },
      claude: { autoIntake: true, repos: ["/Users/dev/www/app-gama"] },
    });
    const d = deps({
      [TOKEN_ACME]: ["ACM-1", "ACM-2", "ACM-3", "ACM-4"].map((t) => issue(t)),
      [TOKEN_MAIN]: ["GAM-1", "GAM-2", "GAM-3", "GAM-4"].map((t) => issue(t)),
    });
    const out = await watch(d);
    expect(out.planned.toSorted()).toEqual(["ACM-1", "ACM-2", "ACM-3", "GAM-1", "GAM-2", "GAM-3"]);
    expect(planned(d).filter((p) => p.account === "claude").every((p) => normRepo(String(p.repo)) === "/Users/dev/www/app-gama")).toBe(true);
  });

  it("an account with auto intake on and no repo is skipped with one error line and no Linear request; the others still run", async () => {
    settings({
      "claude-acme": { autoIntake: true, repos: ["/Users/dev/www/app-alfa"] },
      claude: { autoIntake: true, repos: [] },
    });
    const d = deps({ [TOKEN_ACME]: [issue("ACM-7120")], [TOKEN_MAIN]: [issue("GAM-7")] });
    const out = await watch(d);

    expect(out.planned).toEqual(["ACM-7120"]);
    expect(out.errors).toHaveLength(1);
    expect(out.errors[0]).toContain("claude");
    expect(tokensUsed(d)).not.toContain(TOKEN_MAIN);
  });

  it("an account with auto intake on and no usable token makes no Linear request and plans nothing", async () => {
    const d = deps({ [TOKEN_ACME]: [issue("ACM-7120")] });
    d.tokens["claude-acme"] = null;
    const out = await watch(d);
    expect(out.planned).toEqual([]);
    expect(d.createLinear).not.toHaveBeenCalled();
    expect(d.planWorkOrder).not.toHaveBeenCalled();
  });

  it("a LinearError for one account is one error line (without the token); the other accounts still run", async () => {
    settings({
      "claude-acme": { autoIntake: true, repos: ["/Users/dev/www/app-alfa"] },
      claude: { autoIntake: true, repos: ["/Users/dev/www/app-gama"] },
    });
    const d = deps({ [TOKEN_ACME]: new LinearError("auth", "Linear: Authentication required"), [TOKEN_MAIN]: [issue("GAM-7")] });
    const out = await watch(d);

    expect(out.planned).toEqual(["GAM-7"]);
    expect(out.errors).toHaveLength(1);
    expect(out.errors[0]).toContain("claude-acme");
    for (const t of [TOKEN_ACME, TOKEN_MAIN]) expect(out.errors[0]).not.toContain(t.slice(-8));
  });

  it("a plan that fails is an error line with its ticket, and is not in planned", async () => {
    const d = deps({ [TOKEN_ACME]: [issue("ACM-7120"), issue("ACM-7121")] }, {
      planWorkOrder: vi.fn(async (i: { ticket: string }) => {
        state(i.ticket);
        return i.ticket === "ACM-7120" ? { error: "hc_failed" } : { ok: true, id: i.ticket, address: "t50" };
      }),
    });
    const out = await watch(d);
    expect(out.planned).toEqual(["ACM-7121"]);
    expect(out.errors).toHaveLength(1);
    expect(out.errors[0]).toMatch(/ACM-7120.*hc_failed/);
  });

  it("no account with auto intake: no Linear request at all", async () => {
    settings({ "claude-acme": { autoIntake: false, repos: ["/Users/dev/www/app-alfa"] } });
    const d = deps({ [TOKEN_ACME]: [issue("ACM-7120")] });
    expect(await watch(d)).toEqual({ planned: [], joined: [], errors: [] });
    expect(d.createLinear).not.toHaveBeenCalled();
    expect(d.linearToken).not.toHaveBeenCalled();
    expect(d.shortcutToken).not.toHaveBeenCalled();
    expect(d.createShortcut).not.toHaveBeenCalled();
  });

  // ---------- SHORTCUT safety net: the Linear-only path keeps its behavior ----------

  it("SHORTCUT safety net: an account with neither token is one error line that names it and says it has no usable token", async () => {
    const d = deps({ [TOKEN_ACME]: [issue("ACM-7120")] });
    d.tokens["claude-acme"] = null;
    const out = await watch(d);
    expect(out.errors).toHaveLength(1);
    expect(out.errors[0]).toContain("claude-acme");
    expect(out.errors[0]).toMatch(/no usable .*token/);
    expect(d.createShortcut).not.toHaveBeenCalled();
  });

  it("SHORTCUT safety net: a Linear error line names the tracker Linear", async () => {
    const d = deps({ [TOKEN_ACME]: new LinearError("rate_limited", "Linear: Rate limit exceeded", 30) });
    const out = await watch(d);
    expect(out.errors).toHaveLength(1);
    expect(out.errors[0]).toContain("claude-acme");
    expect(out.errors[0]).toContain("Linear");
    expect(out.errors[0]).not.toContain(TOKEN_ACME.slice(-8));
  });

  it("SHORTCUT safety net: a Linear-only account never makes a Shortcut client, and keeps the cap of 3", async () => {
    const d = deps({ [TOKEN_ACME]: ["ACM-1", "ACM-2", "ACM-3", "ACM-4"].map((t) => issue(t)) });
    expect(await watch(d)).toEqual({ planned: ["ACM-1", "ACM-2", "ACM-3"], joined: [], errors: [] });
    expect(d.createShortcut).not.toHaveBeenCalled();
  });
});

describe("dueIntake (runner/main.ts)", () => {
  const due = async (last: number | null, now: number) => (await import("../runner/main")).dueIntake(last, now);
  const MIN = 60_000;
  const T0 = Date.parse("2026-12-07T12:00:00Z");

  it("AC21: never run yet: due", async () => {
    expect(await due(null, T0)).toBe(true);
  });
  it("AC21: less than 15 minutes since the last watch: not due", async () => {
    expect(await due(T0, T0)).toBe(false);
    expect(await due(T0, T0 + 60 * 1000)).toBe(false);
    expect(await due(T0, T0 + 15 * MIN - 1)).toBe(false);
  });
  it("AC21: 15 minutes or more: due", async () => {
    expect(await due(T0, T0 + 15 * MIN)).toBe(true);
    expect(await due(T0, T0 + 3 * 60 * MIN)).toBe(true);
  });
  it("the scheduler's loop calls watchIntake from runner/intake.ts, gated by dueIntake and the dry run", () => {
    const src = readFileSync(fileURLToPath(new URL("../runner/main.ts", import.meta.url)), "utf8");
    expect(src).toMatch(/from\s+["']\.\/intake["']/);
    expect(src).toMatch(/watchIntake\(/);
    expect(src).toMatch(/dueIntake\(/);
  });
});

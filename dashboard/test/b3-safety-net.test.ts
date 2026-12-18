// PLANO-SEM-PAI P1: joinPlan is now joinPlan(input, plan id); a parent work order is now a plan record (kind: plan).
// JIDOKA-TASKS B3 · safety net (RNF6, AC13): a machine with NO `boards` behaves exactly as today. These tests pass on
// the code before B3 and must keep passing after it. They pin the per-client limits of decide when no grouping is
// given, the per-account auto-intake watch when the board list is empty, and the per-account notification groups when
// the board list is empty. Every tracker is a fake; every token is fake.
import { describe, expect, it, vi } from "vitest";
import { clientSettingsFrom } from "../lib/client-settings";
import type { TodoIssue } from "../lib/linear";
import type { State } from "../lib/sources/states";
import { decide } from "../runner/decide";
import { planRecord, ticketWo, wo } from "./runner-fixtures";

const ALFA = "/Users/dev/www/app-alfa";
const BETA = "/Users/dev/www/app-beta";
const TOKEN_ACME = "test-token-aaaa0001";
const TOKEN_BETA = "test-token-aaaa0002";

type Input = Parameters<typeof decide>[0];
const CLIENT: Record<string, string> = { [ALFA]: "claude-acme", [BETA]: "claude-acme2" };
const input = (states: State[], o: Partial<Input> & Record<string, unknown> = {}): Input =>
  ({
    states,
    sessions: [],
    prs: {},
    clientOf: (repo: string | null) => (repo ? (CLIENT[repo] ?? null) : null),
    maxParallel: () => 1,
    weekUsed: () => 10,
    ...o,
  }) as Input;
const starts = (out: ReturnType<typeof decide>) => out.actions.flatMap((a) => (a.type === "start_lead" ? [a.ticket] : [])).sort();

describe("RNF6: decide with no grouping keeps the limit per client", () => {
  const states = [wo("ACM-601"), wo("ACM-602"), wo("ACM-603", { repo: BETA }), wo("ACM-604", { repo: BETA })];

  it("RNF6: no groupOf: each client has its own maxParallel, asked with the client's name", () => {
    const asked: string[] = [];
    const out = decide(input(states, { maxParallel: (c: string) => (asked.push(c), 1) }));
    expect(starts(out)).toEqual(["ACM-601", "ACM-603"]);
    expect(out.waiting.map((w) => [w.ticket, w.reason]).sort()).toEqual([
      ["ACM-602", "limit"],
      ["ACM-604", "limit"],
    ]);
    expect([...new Set(asked)].sort()).toEqual(["claude-acme", "claude-acme2"]);
  });

  it("RNF6: an identity groupOf decides exactly as no groupOf", () => {
    const sessions = [{ address: "t1", role: "lead" as const, ticket: "ACM-600" }];
    const withRunning = [...states, wo("ACM-600", { status: "implementing" })];
    const plain = decide(input(withRunning, { sessions, maxParallel: () => 2 }));
    const identity = decide(input(withRunning, { sessions, maxParallel: () => 2, groupOf: (c: string) => c }));
    expect(identity).toEqual(plain);
  });
});

// ---------- watchIntake with an empty board list ----------

const issue = (identifier: string): TodoIssue => ({
  id: `id-${identifier}`,
  identifier,
  title: `Work on ${identifier}`,
  url: `https://linear.app/acme/issue/${identifier}/work`,
  team: identifier.split("-")[0],
  project: null,
  parent: null,
  updatedAt: new Date("2026-12-08T12:00:00Z"),
  priority: null,
});

function watchDeps(extra: Record<string, unknown> = {}) {
  const states: State[] = [];
  const settings = clientSettingsFrom({
    clients: { "claude-acme": { autoIntake: true, repos: [ALFA] }, "claude-beta": { autoIntake: false, repos: [BETA] } },
  });
  return {
    workflows: "/Users/dev/claude-workflows",
    listAccounts: vi.fn(async () => [
      { name: "claude-acme", configDir: "/Users/dev/.claude-acme", default: false },
      { name: "claude-beta", configDir: "/Users/dev/.claude-beta", default: false },
    ]),
    readClientSettings: vi.fn(async () => settings),
    linearToken: vi.fn(async (a: string) => ({ "claude-acme": TOKEN_ACME, "claude-beta": TOKEN_BETA })[a] ?? null),
    createLinear: vi.fn(({ token }: { token: string }) => ({ myTodo: vi.fn(async () => (token === TOKEN_ACME ? [issue("ACM-610"), issue("ACM-611")] : [issue("BET-610")])) })),
    shortcutToken: vi.fn(async () => null),
    createShortcut: vi.fn(),
    readStates: vi.fn(async () => states),
    planWorkOrder: vi.fn(async (i: { ticket: string }) => {
      states.push(wo(i.ticket, { status: "planning" }));
      return { ok: true, id: i.ticket, address: "t50" };
    }),
    joinPlan: vi.fn(),
    ...extra,
  };
}

describe("RNF6: watchIntake with no boards keeps the per-account path", () => {
  it("RNF6: listBoards gives []: the account with auto intake plans its Todo on its first repo; no board token is read", async () => {
    const { watchIntake } = await import("../runner/intake");
    const boardToken = vi.fn(async () => TOKEN_BETA);
    const d = watchDeps({ listBoards: vi.fn(async () => []), boardToken, weekUsed: () => 10 });
    const out = await watchIntake(d as never);
    expect(out).toEqual({ planned: ["ACM-610", "ACM-611"], joined: [], errors: [] });
    expect(d.planWorkOrder.mock.calls.map((c) => c[0])).toEqual(
      ["ACM-610", "ACM-611"].map((t) => ({
        ticket: t,
        title: `Work on ${t}`,
        url: `https://linear.app/acme/issue/${t}/work`,
        account: "claude-acme",
        repo: ALFA,
        request: `Work on ${t} https://linear.app/acme/issue/${t}/work`,
        autoIntake: true,
      })),
    );
    expect(boardToken).not.toHaveBeenCalled();
    expect(d.createLinear.mock.calls.map((c) => c[0].token)).toEqual([TOKEN_ACME]);
  });
});

// ---------- getNotifications with an empty board list ----------

describe("RNF6: getNotifications with no boards keeps one group per account", () => {
  it("RNF6: listBoards gives []: the groups are today's, exactly, and no board token is read", async () => {
    vi.resetModules();
    const { getNotifications } = await import("../lib/notifications");
    const boardToken = vi.fn(async () => TOKEN_BETA);
    const boardWorkspace = vi.fn(async () => ({ name: "Beta", urlKey: "beta" }));
    const d = {
      listAccounts: vi.fn(async () => [
        { name: "claude", configDir: "/Users/dev/.claude", default: true },
        { name: "claude-acme", configDir: "/Users/dev/.claude-acme", default: false },
      ]),
      linearToken: vi.fn(async (a: string) => (a === "claude-acme" ? TOKEN_ACME : null)),
      linearWorkspace: vi.fn(async (a: string) => (a === "claude-acme" ? { name: "Acme", urlKey: "acme" } : null)),
      shortcutToken: vi.fn(async () => null),
      createLinear: vi.fn(() => ({ notifications: vi.fn(async () => []) })),
      readStates: vi.fn(async () => []),
      now: () => Date.parse("2026-12-08T12:00:00Z"),
      listBoards: vi.fn(async () => []),
      boardToken,
      boardWorkspace,
    };
    expect(await getNotifications(d as never)).toEqual([
      { account: "claude", workspace: null, state: "no_token", items: [] },
      { account: "claude-acme", workspace: "Acme", state: "ok", items: [] },
    ]);
    expect(boardToken).not.toHaveBeenCalled();
    expect(boardWorkspace).not.toHaveBeenCalled();
  });
});

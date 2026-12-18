// PLANO-SEM-PAI P1: joinPlan is now joinPlan(input, plan id); a parent work order is now a plan record (kind: plan).
// board-org-alarms · safety net (phase 1): today's behaviour that the plan keeps for a board WITHOUT `home` (AC4) and
// for what the org board does not change. Each test passes on the code before the change. The rest of AC4 is covered
// by the existing tests: repoFor (boards.test.ts), "needs a repo" (runner-intake-boards.test.ts), planTask's repo
// question (plan-task.test.ts), boardClientOf (board-client-of.test.ts), decide's start rules (runner-decide*.test.ts),
// the Notificações list and its unread count (notifications*.test.ts, client-filter-lists.test.ts).
import { mkdirSync, readdirSync, rmSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Board } from "../lib/boards";
import { clientSettingsFrom } from "../lib/client-settings";
import { planWorkOrder } from "../lib/intake";
import { readStates, type State } from "../lib/sources/states";
import { watchIntake } from "../runner/intake";
import { plannerPrompt } from "../runner/prompts";
import { planRecord, realTmp, ticketWo, wo } from "./runner-fixtures";

const ALFA = "/Users/dev/www/app-alfa";
const OLD = { id: "acme", name: "Acme", accounts: ["claude-acme", "claude-acme2"], autoIntake: true, accountFailover: true, maxParallel: 3, onPrOpen: null, repos: {}, defaultRepos: [] } as unknown as Board;

describe("AC4: planWorkOrder for an account of a board without home", () => {
  let root: string;
  let W: string;
  beforeEach(() => {
    root = realTmp("jidoka-board-org-safety-");
    W = join(root, "workflows");
    mkdirSync(W, { recursive: true });
    vi.stubEnv("HOME", "/Users/dev");
    vi.stubEnv("JIDOKA_WORKFLOWS", W);
    vi.stubEnv("JIDOKA_HC", "");
  });
  afterEach(() => {
    vi.unstubAllEnvs();
    rmSync(root, { recursive: true, force: true });
  });
  const herdr = () => ({
    listSpaces: vi.fn(async () => []),
    openSpace: vi.fn(async () => ({ space: "sp-head", tab: "tb0001", terminal: "t1" })),
    moveSpace: vi.fn(async () => {}),
    openSession: vi.fn(async (session: unknown) => (void session, { address: "t7", tab: "tb0002" })),
    closeTab: vi.fn(async () => {}),
  });
  const deps = (h: ReturnType<typeof herdr>) => ({
    workflows: W,
    now: new Date("2026-12-07T22:30:00Z"),
    readStates: async () => readStates(),
    listAccounts: async () => [{ name: "claude-acme", configDir: "/Users/dev/.claude-acme", default: false }],
    knownRepos: async () => [ALFA],
    sessionEnvFrom: async () => ({}),
    listBoards: async () => [OLD],
    ...h,
  });
  const input = (repo: string) => ({ ticket: "ACM-2", title: "Export contracts as PDF", url: null, account: "claude-acme", repo, request: "Export contracts as PDF", autoIntake: false });

  it("AC4: no repo (`repo: \"\"`) is unknown_repo: nothing written, no Herdr call", async () => {
    const h = herdr();
    expect(await planWorkOrder(input(""), deps(h) as never)).toEqual({ error: "unknown_repo" });
    expect(readdirSync(W)).toEqual([]);
    for (const f of Object.values(h)) expect(f).not.toHaveBeenCalled();
  });

  it("AC4: a known repo: the Planner's cwd is the repo and its brief says `Repo: <repo>`, with no `Repos:` block", async () => {
    const h = herdr();
    expect(await planWorkOrder(input(ALFA), deps(h) as never)).toEqual({ ok: true, id: "ACM-2", address: "t7" });
    const s = h.openSession.mock.calls[0][0] as unknown as Record<string, string>;
    expect(s.cwd).toBe(ALFA);
    expect(s.prompt).toMatch(new RegExp(`^Repo: ${ALFA}$`, "m"));
    expect(s.prompt).not.toMatch(/^Repos:/m);
    expect(h.openSpace).toHaveBeenCalledWith({ name: "Acme", folder: ALFA, tab: "board" });
  });
});

describe("AC4: plannerPrompt without repos", () => {
  it("AC4: no `Repos:` line", () => {
    const p = plannerPrompt({ ticket: "ACM-1", stateFile: "/Users/dev/claude-workflows/ACM-1/state.md", title: "T", url: null, type: "feature", repo: ALFA, worktree: null, request: "T", autoIntake: false });
    expect(p).not.toMatch(/^Repos:/m);
    expect(p).toMatch(new RegExp(`^Repo: ${ALFA}$`, "m"));
  });
});

describe("AC3 / AC4: a ticket whose parent has a plan joins it on any board, with no repo", () => {
  it("joins; a ticket that already has a work order is skipped", async () => {
    const states: State[] = [wo("ACM-801", { status: "planning" }), planRecord("ACM-700")];
    const lin = (identifier: string, parent: string | null = null) => ({ identifier, title: `Issue ${identifier}`, url: `https://linear.app/acme/issue/${identifier}/issue`, team: "ACM", parent });
    const d = {
      workflows: "/Users/dev/claude-workflows",
      listAccounts: async () => [{ name: "claude-acme", configDir: "/Users/dev/.claude-acme", default: false }],
      readClientSettings: async () => clientSettingsFrom({ clients: {} }),
      linearToken: async () => null,
      createLinear: () => ({ myTodo: async () => [lin("ACM-801"), lin("ACM-802", "ACM-700")] }),
      shortcutToken: async () => null,
      createShortcut: () => ({ myTodo: async () => [] }),
      readStates: async () => states,
      planWorkOrder: vi.fn(async () => ({ ok: true, id: "x", address: "t1" })),
      joinPlan: vi.fn(async (i: { ticket: string }, plan: string) => ({ ok: true, id: i.ticket, joined: plan })),
      listBoards: async () => [OLD],
      boardToken: async (_b: string, t: string) => (t === "linear" ? "test-token-aaaa1111" : null),
      weekUsed: () => 0,
    };
    expect(await watchIntake(d as never)).toEqual({ planned: [], joined: ["ACM-802"], errors: [] });
    expect(d.planWorkOrder).not.toHaveBeenCalled();
  });
});

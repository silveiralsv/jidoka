// JIDOKA-TASKS B3 · the scheduler reads boards (RF6, RF8, RNF6; AC13; plan T2, T3).
// Contracts fixed here (the manifest tdd-b3.md has the full text):
// - runner/decide.ts `Input` gains `groupOf?: (client: string) => string` (default: identity). The places taken and
//   `maxParallel` are counted per group: `maxParallel` is called with the GROUP key, and a live Lead or a start of any
//   client of a group takes one place of that group. The weekly-limit hold (`account_limit`) stays per account:
//   `weekUsed` is still called with the account (client) name. decide stays pure.
// - runner/main.ts `RunCtx` gains `groupOf?: (client: string) => string`; runOnce passes it to decide.
// - runner/main.ts exports `boardRules(boards: Board[], settings: ClientSettings): { groupOf: (client: string) =>
//   string; maxParallel: (group: string) => number; postPrSkill: (account: string, repo: string) => string | null }`
//   (pure). An account in a board: its group is the board's (one key shared by every account of the board, never equal
//   to the name of an account that is in no board), maxParallel of that group is the board's `maxParallel`, and
//   postPrSkill is the board's `onPrOpen` (null included). An account in no board: groupOf is the identity, maxParallel
//   is `settings.client(account).maxParallel`, postPrSkill is `settings.postPrSkill(account, repo)`. With no boards at
//   all, the three are exactly the per-client rules of today (RNF6). realCtx builds the scheduler's context with it
//   from listBoards().
// - sessionEnvFrom stays as B1 left it. The session's account (clientOf) is the board's account with the most weekly limit
//   left since boardClientOf (lib/boards.ts, test/board-client-of.test.ts).
import { readFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Board } from "../lib/boards";
import { clientSettingsFrom } from "../lib/client-settings";
import type { State } from "../lib/sources/states";
import { decide } from "../runner/decide";
import { realTmp, wo } from "./runner-fixtures";

const ALFA = "/Users/dev/www/app-alfa";
const ALFA2 = "/Users/dev/www/app-alfa-api";
const BETA = "/Users/dev/www/app-beta";
// claude-acme and claude-acme2 are the board acme; claude-beta is in no board.
const CLIENT: Record<string, string> = { [ALFA]: "claude-acme", [ALFA2]: "claude-acme2", [BETA]: "claude-beta" };
const GROUP: Record<string, string> = { "claude-acme": "acme", "claude-acme2": "acme" };

type Input = Parameters<typeof decide>[0];
// The board acme allows 2; claude-beta (in no board) allows 1; any other key 5. The code before B3 asks with the
// account name, so it sees 5 for claude-acme and claude-acme2.
const LIMIT = (group: string) => (group === "acme" ? 2 : group === "claude-beta" ? 1 : 5);
const input = (states: State[], o: Record<string, unknown> = {}): Input =>
  ({
    states,
    sessions: [],
    prs: {},
    clientOf: (repo: string | null) => (repo ? (CLIENT[repo] ?? null) : null),
    groupOf: (client: string) => GROUP[client] ?? client,
    maxParallel: LIMIT,
    weekUsed: () => 10,
    ...o,
  }) as Input;
const lead = (ticket: string) => ({ address: `t-${ticket}`, role: "lead" as const, ticket });
const starts = (out: ReturnType<typeof decide>) => out.actions.flatMap((a) => (a.type === "start_lead" ? [a.ticket] : [])).sort();
const waits = (out: ReturnType<typeof decide>) => out.waiting.map((w) => [w.ticket, w.reason]).sort();
// Oldest first: the ticket number is the age order.
const at = (n: number) => ({ updatedAt: new Date(Date.parse("2026-12-01T10:00:00-03:00") + n * 60_000) });

describe("decide: the limit per board (groupOf)", () => {
  it("two accounts of one board share one maxParallel: 2 places for 4 ready work orders on both accounts", () => {
    const states = [wo("ACM-701", at(1)), wo("ACM-702", { repo: ALFA2, ...at(2) }), wo("ACM-703", at(3)), wo("ACM-704", { repo: ALFA2, ...at(4) })];
    const out = decide(input(states));
    expect(starts(out)).toEqual(["ACM-701", "ACM-702"]);
    expect(waits(out)).toEqual([
      ["ACM-703", "limit"],
      ["ACM-704", "limit"],
    ]);
  });

  it("live Leads of both accounts fill their board: the next work order of either account waits with `limit`", () => {
    const states = [wo("ACM-710", { status: "implementing" }), wo("ACM-711", { status: "testing", repo: ALFA2 }), wo("ACM-712", { repo: ALFA2 })];
    const out = decide(input(states, { sessions: [lead("ACM-710"), lead("ACM-711")] }));
    expect(starts(out)).toEqual([]);
    expect(waits(out)).toEqual([["ACM-712", "limit"]]);
  });

  it("maxParallel is asked with the group key, never with the name of an account of a board", () => {
    const asked: string[] = [];
    decide(input([wo("ACM-720"), wo("ACM-721", { repo: ALFA2 }), wo("BET-722", { repo: BETA })], { maxParallel: (g: string) => (asked.push(g), 5) }));
    expect([...new Set(asked)].sort()).toEqual(["acme", "claude-beta"]);
  });

  it("an account in no board keeps its own limit next to a board", () => {
    const states = [
      wo("BET-730", { repo: BETA, ...at(1) }),
      wo("BET-731", { repo: BETA, ...at(2) }),
      wo("ACM-732", at(3)),
      wo("ACM-733", { repo: ALFA2, ...at(4) }),
      wo("ACM-734", at(5)),
    ];
    const out = decide(input(states));
    expect(starts(out)).toEqual(["ACM-732", "ACM-733", "BET-730"]);
    expect(waits(out)).toEqual([
      ["ACM-734", "limit"],
      ["BET-731", "limit"],
    ]);
  });

  // Kept behavior under the grouping: passes before B3 too; fails if the weekly hold is read per group.
  it("the weekly hold stays per account: claude-acme at 100% waits with `account_limit`, claude-acme2 of the same board starts", () => {
    const used: string[] = [];
    const states = [wo("ACM-740"), wo("ACM-741", { repo: ALFA2 })];
    const out = decide(input(states, { weekUsed: (a: string) => (used.push(a), a === "claude-acme" ? 100 : 20) }));
    expect(starts(out)).toEqual(["ACM-741"]);
    expect(waits(out)).toEqual([["ACM-740", "account_limit"]]);
    expect([...new Set(used)].sort()).toEqual(["claude-acme", "claude-acme2"]);
  });

  it("a work order held on `account_limit` takes no place of its board", () => {
    const states = [wo("ACM-750", at(0)), wo("ACM-751", { repo: ALFA2, ...at(1) }), wo("ACM-752", { repo: ALFA2, ...at(2) }), wo("ACM-753", { repo: ALFA2, ...at(3) })];
    const out = decide(input(states, { weekUsed: (a: string) => (a === "claude-acme" ? 100 : 0) }));
    expect(starts(out)).toEqual(["ACM-751", "ACM-752"]);
    expect(waits(out)).toEqual([
      ["ACM-750", "account_limit"],
      ["ACM-753", "limit"],
    ]);
  });

  it("a live Lead whose work order is pr_open takes a place of its board", () => {
    const states = [
      wo("ACM-760", { status: "pr_open" }),
      wo("ACM-761", { status: "pr_open", repo: ALFA2 }),
      wo("ACM-762", at(2)),
      wo("ACM-763", at(3)),
      wo("ACM-764", { repo: ALFA2, ...at(4) }),
    ];
    const out = decide(input(states, { sessions: [lead("ACM-760"), lead("ACM-761")] }));
    expect(starts(out)).toEqual([]);
    expect(waits(out)).toEqual([["ACM-762", "limit"], ["ACM-763", "limit"], ["ACM-764", "limit"]]);
  });

  // Kept behavior: passes before B3 too.
  it("decide stays pure with groupOf: the same input gives the same output", () => {
    const states = [wo("ACM-770"), wo("ACM-771", { repo: ALFA2 }), wo("ACM-772")];
    const i = input(states);
    expect(decide(i)).toEqual(decide(i));
  });
});

// ---------- runOnce passes groupOf ----------

describe("runOnce passes the context's groupOf to decide", () => {
  let root: string;
  beforeEach(() => {
    root = realTmp("jidoka-b3-main-");
    vi.stubEnv("JIDOKA_HC", "");
  });
  afterEach(() => {
    vi.unstubAllEnvs();
    rmSync(root, { recursive: true, force: true });
  });

  it("two accounts of one board with maxParallel 1: one Lead starts in a dry run, the other waits on `limit`", async () => {
    const { runOnce } = await import("../runner/main");
    const run = vi.fn(async (cmd: string, args: string[]) => (cmd === "hc" && args[0] === "ls" ? JSON.stringify({ terminals: [] }) : ""));
    const ctx = {
      workflows: join(root, "workflows"),
      now: new Date("2026-12-08T12:00:00Z"),
      readStates: async () => [wo("ACM-780"), wo("ACM-781", { repo: ALFA2 })],
      updateState: vi.fn(),
      clientOf: (repo: string | null) => (repo ? (CLIENT[repo] ?? null) : null),
      groupOf: (client: string) => GROUP[client] ?? client,
      maxParallel: (group: string) => (group === "acme" ? 1 : 9),
      weekUsed: () => 10,
      run,
      dryRun: true,
    };
    const out = await runOnce(ctx as never);
    expect(out.actions.filter((a) => a.type === "start_lead")).toHaveLength(1);
    expect(out.waiting).toEqual([expect.objectContaining({ reason: "limit" })]);
  });
});

// ---------- boardRules ----------

const board = (id: string, o: Partial<Board> = {}): Board => ({
  id,
  accountFailover: true,
  name: id[0].toUpperCase() + id.slice(1),
  accounts: [],
  autoIntake: false,
  maxParallel: 3,
  onPrOpen: null,
  repos: {},
  defaultRepos: [],
  orgs: [],
  home: null,
  ...o,
});
const SETTINGS = clientSettingsFrom({
  clients: {
    "claude-acme": { maxParallel: 1, onPrOpen: { skill: "acme-account-skill" } },
    "claude-acme2": { maxParallel: 4 },
    "claude-beta": { maxParallel: 2, onPrOpen: { skill: "beta-skill" } },
    claude: { maxParallel: 5 },
  },
  repos: { "app-alfa": { onPrOpen: { skill: "legacy-repo-skill" } }, "app-gama": { onPrOpen: { skill: "gama-legacy-skill" } } },
});
type Rules = { groupOf: (c: string) => string; maxParallel: (g: string) => number; postPrSkill: (a: string, r: string) => string | null };
const rulesOf = async (boards: Board[], settings = SETTINGS): Promise<Rules> => {
  const main = (await import("../runner/main")) as unknown as { boardRules: (b: Board[], s: typeof settings) => Rules };
  expect(typeof main.boardRules).toBe("function");
  return main.boardRules(boards, settings);
};
const GAMA = "/Users/dev/www/app-gama";

describe("boardRules (runner/main.ts): the scheduler's limits and post-PR skill from the boards", () => {
  it("RNF6: no boards: groupOf is the identity, maxParallel and postPrSkill are the per-client rules of today", async () => {
    const r = await rulesOf([]);
    for (const a of ["claude", "claude-acme", "claude-acme2", "claude-beta", "claude-gama"]) {
      expect(r.groupOf(a)).toBe(a);
      expect(r.maxParallel(r.groupOf(a))).toBe(SETTINGS.client(a).maxParallel);
      for (const repo of [ALFA, BETA, GAMA]) expect(r.postPrSkill(a, repo)).toBe(SETTINGS.postPrSkill(a, repo));
    }
  });

  it("two accounts of one board share one group, whose maxParallel is the board's", async () => {
    const r = await rulesOf([board("acme", { accounts: ["claude-acme", "claude-acme2"], maxParallel: 2 })]);
    expect(r.groupOf("claude-acme")).toBe(r.groupOf("claude-acme2"));
    expect(r.maxParallel(r.groupOf("claude-acme"))).toBe(2);
  });

  it("an account in no board keeps its own group and its client limit next to boards", async () => {
    const r = await rulesOf([board("acme", { accounts: ["claude-acme", "claude-acme2"], maxParallel: 2 })]);
    expect(r.groupOf("claude-beta")).toBe("claude-beta");
    expect(r.maxParallel(r.groupOf("claude-beta"))).toBe(2);
    expect(r.groupOf("claude-beta")).not.toBe(r.groupOf("claude-acme"));
  });

  it("a board whose id is the name of an account in no board never shares that account's group or limit", async () => {
    const r = await rulesOf([board("claude", { name: "Claude board", accounts: ["claude-acme"], maxParallel: 7 })]);
    expect(r.groupOf("claude")).not.toBe(r.groupOf("claude-acme"));
    expect(r.maxParallel(r.groupOf("claude"))).toBe(5);
    expect(r.maxParallel(r.groupOf("claude-acme"))).toBe(7);
  });

  it("two boards are two groups, each with its own maxParallel", async () => {
    const r = await rulesOf([board("acme", { accounts: ["claude-acme"], maxParallel: 2 }), board("beta", { accounts: ["claude-beta"], maxParallel: 6 })]);
    expect(r.groupOf("claude-acme")).not.toBe(r.groupOf("claude-beta"));
    expect(r.maxParallel(r.groupOf("claude-acme"))).toBe(2);
    expect(r.maxParallel(r.groupOf("claude-beta"))).toBe(6);
  });

  it("post-PR skill: an account of a board gets the board's onPrOpen, not its account skill or the repo's legacy value", async () => {
    const r = await rulesOf([board("acme", { accounts: ["claude-acme", "claude-acme2"], onPrOpen: "acme-board-skill" })]);
    expect(r.postPrSkill("claude-acme", ALFA)).toBe("acme-board-skill");
    expect(r.postPrSkill("claude-acme2", ALFA2)).toBe("acme-board-skill");
  });

  it("post-PR skill: a board with no onPrOpen gives none, though the account and the repo have one", async () => {
    const r = await rulesOf([board("acme", { accounts: ["claude-acme"], onPrOpen: null })]);
    expect(r.postPrSkill("claude-acme", ALFA)).toBeNull();
  });

  it("post-PR skill: an account in no board keeps postPrSkill(account, repo)", async () => {
    const r = await rulesOf([board("acme", { accounts: ["claude-acme"], onPrOpen: "acme-board-skill" })]);
    expect(r.postPrSkill("claude-beta", BETA)).toBe("beta-skill");
    expect(r.postPrSkill("claude", GAMA)).toBe("gama-legacy-skill");
  });

  it("decide with boardRules: the board's limit holds the second account's work order; the free account starts", async () => {
    const r = await rulesOf([board("acme", { accounts: ["claude-acme", "claude-acme2"], maxParallel: 1 })]);
    const out = decide({
      states: [wo("ACM-790"), wo("ACM-791", { repo: ALFA2 }), wo("BET-792", { repo: BETA })],
      sessions: [],
      prs: {},
      clientOf: (repo) => (repo ? (CLIENT[repo] ?? null) : null),
      weekUsed: () => 0,
      ...r,
    } as Input);
    expect(starts(out)).toEqual(["ACM-790", "BET-792"]);
    expect(waits(out)).toEqual([["ACM-791", "limit"]]);
  });
});

describe("runner/main.ts wires the boards into the scheduler's context", () => {
  const src = readFileSync(fileURLToPath(new URL("../runner/main.ts", import.meta.url)), "utf8");
  const realCtx = src.slice(src.indexOf("async function realCtx"), src.indexOf("async function main"));

  it("realCtx reads the boards and builds groupOf, maxParallel and postPrSkill with boardRules", () => {
    expect(realCtx).toMatch(/listBoards\(/);
    expect(realCtx).toMatch(/boardRules\(/);
  });
});

// board-org-alarms · a board knows GitHub organizations, not repos (AC1, AC2, AC5, AC8 data).
// Contracts fixed here (the manifest ~/claude-workflows/board-org-alarms/tdd.md has the full text):
// - `Board` gains `orgs: string[]` and `home: string | null`, read from settings.json `boards.<id>.orgs` / `.home` with
//   the read rules of the other fields: a value of the wrong type gives [] / null, entries of the wrong type inside
//   `orgs` are dropped.
// - `saveBoard({ id, orgs?, home?, headers })` writes them: `orgs` an array of names matching
//   `^[A-Za-z0-9][A-Za-z0-9-]*$` ([] allowed); `home` an absolute existing folder that is not the user's home, or null
//   (the board is no org board any more). Anything else: bad_input, nothing written. Every other key stays.
// - `reposOf(board, deps: { run: Run }): Promise<{ name: string; path: string; org: string }[]>` in lib/boards.ts: the
//   direct subfolders of `board.home` with a `.git` FOLDER (a main checkout; a `.git` file is a linked worktree, left
//   out) whose `git -C <dir> remote get-url origin` (through deps.run) is a GitHub URL, https
//   (`https://github.com/<owner>/<repo>[.git]`) or ssh (`git@github.com:<owner>/<repo>[.git]`), whose owner equals one
//   of `board.orgs` case-insensitively. `org` is the board's spelling. Sorted by name. A folder whose git call fails is
//   skipped; nothing throws; no home or no orgs gives [].
// - `boardClientOf(clientOf, boards, weekUsed, found?: Record<string, { path: string }[]>)`: `found` is reposOf's answer
//   per board id. The existing mapping (the repo's own account on a board) stays first; a repo it does not map to a board
//   but that `found` lists for a board goes to that board's pickAccount. Without `found`: exactly today's rule.
// - `getBoardSettings(deps)` gains `deps.run?: Run`, and each BoardView gains `orgs`, `home` and `found` (reposOf of the
//   board; [] when the board has no home).
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Board } from "../lib/boards";
import { snapshot } from "./helpers";
import { realTmp } from "./runner-fixtures";

type Repo = { name: string; path: string; org: string };
type Run = (cmd: string, args: string[]) => Promise<string>;
type Mod = {
  listBoards: () => Promise<(Board & { orgs?: unknown; home?: unknown })[]>;
  saveBoard: (input: Record<string, unknown>) => Promise<unknown>;
  reposOf: (board: Board, deps: { run: Run }) => Promise<Repo[]>;
  boardClientOf: (
    clientOf: (repo: string | null) => string | null,
    boards: Board[],
    weekUsed: (a: string) => number | null,
    found?: Record<string, { path: string }[]>,
  ) => (repo: string | null) => string | null;
};
const boards = async () => (await import("../lib/boards")) as unknown as Mod;

const LOCAL = { host: "127.0.0.1:4400" };
const NON_OWNER = { "tailscale-user-login": "someone@example.com", host: "dashboard-host.tail00000.ts.net" };

let root: string;
let home: string;
let W: string;
let WWW: string;
let file: string;

const saved = () => JSON.parse(readFileSync(file, "utf8"));
const writeSettings = (v: unknown) => writeFileSync(file, `${JSON.stringify(v, null, 2)}\n`);
const unchanged = () => {
  const before = snapshot(W);
  return () => expect(snapshot(W)).toEqual(before);
};

const ACME_ENTRY = { name: "Acme", accounts: ["claude-acme", "claude-acme2"], autoIntake: true, maxParallel: 4, onPrOpen: { skill: null }, repos: {}, defaultRepos: [] };
const BETA_ENTRY = { name: "Beta", accounts: ["claude-beta"], autoIntake: false, maxParallel: 3, onPrOpen: { skill: null }, repos: { "linear:BET": "/Users/dev/www/app-beta" }, defaultRepos: [] };

// A board as the pure rules take it.
const board = (o: Partial<Board> & Record<string, unknown> = {}) =>
  ({ id: "acme", name: "Acme", accounts: ["claude-acme", "claude-acme2"], autoIntake: false, accountFailover: true, maxParallel: 3, onPrOpen: null, repos: {}, defaultRepos: [], orgs: [], home: null, ...o }) as unknown as Board;

// The origin of each folder under WWW, as `git remote get-url origin` prints it; an Error: the git call fails.
let origins: Record<string, string | Error>;
const run = vi.fn<Run>(async (cmd, args) => {
  const dir = args[args.indexOf("-C") + 1];
  if (cmd !== "git" || !args.includes("-C") || args.slice(-3).join(" ") !== "remote get-url origin") throw new Error(`unexpected ${cmd} ${args.join(" ")}`);
  const name = dir.replace(/\/+$/, "").split("/").pop()!;
  const o = origins[name];
  if (o === undefined || o instanceof Error) throw o ?? new Error(`fatal: not a git repository: ${dir}`);
  return `${o}\n`;
});
// A main checkout (a .git folder), a linked worktree (a .git file) or a plain folder under WWW.
const checkout = (name: string, origin: string | Error) => {
  mkdirSync(join(WWW, name, ".git"), { recursive: true });
  origins[name] = origin;
};
const worktree = (name: string, origin: string) => {
  mkdirSync(join(WWW, name), { recursive: true });
  writeFileSync(join(WWW, name, ".git"), `gitdir: ${join(WWW, "app-alfa", ".git", "worktrees", name)}\n`);
  origins[name] = origin;
};

beforeEach(() => {
  vi.resetModules();
  run.mockClear();
  root = realTmp("jidoka-board-org-");
  home = join(root, "home");
  W = join(root, "workflows");
  WWW = join(home, "www");
  file = join(W, "settings.json");
  mkdirSync(W, { recursive: true });
  mkdirSync(WWW, { recursive: true });
  writeFileSync(join(WWW, "notes.txt"), "not a folder\n");
  const homes = ["claude", "claude-acme", "claude-acme2", "claude-beta"].map((n) => join(home, `.${n}`));
  for (const h of homes) mkdirSync(join(h, "projects"), { recursive: true });
  writeSettings({ schema: 2, clients: { "claude-acme": { repos: [], note: "keep" } }, boards: { acme: ACME_ENTRY, beta: BETA_ENTRY } });
  origins = {};
  vi.stubEnv("HOME", home);
  vi.stubEnv("JIDOKA_WORKFLOWS", W);
  vi.stubEnv("JIDOKA_CLAUDE_HOMES", homes.join(","));
  vi.stubEnv("JIDOKA_SKILLS_DIR", join(root, "skills"));
  vi.stubEnv("JIDOKA_SECRETS", join(root, "secrets", "secrets.json"));
  vi.stubEnv("JIDOKA_DASHBOARD_OWNER", "dev@example.com");
});
afterEach(() => {
  vi.unstubAllEnvs();
  rmSync(root, { recursive: true, force: true });
});

// ---------- AC1: read ----------

describe("AC1: listBoards reads orgs and home", () => {
  it("AC1: a board with orgs and home gives them as written", async () => {
    writeSettings({ boards: { acme: { ...ACME_ENTRY, orgs: ["acme-io", "example-org"], home: WWW } } });
    const [acme] = await (await boards()).listBoards();
    expect(acme.orgs).toEqual(["acme-io", "example-org"]);
    expect(acme.home).toBe(WWW);
  });

  it("AC1: a board without them (old settings) has orgs [] and home null", async () => {
    const list = await (await boards()).listBoards();
    expect(list.map((b) => [b.id, b.orgs, b.home])).toEqual([
      ["acme", [], null],
      ["beta", [], null],
    ]);
  });

  it("AC1: values of the wrong type give [] / null; entries of the wrong type inside orgs are dropped", async () => {
    writeSettings({
      boards: {
        acme: { ...ACME_ENTRY, orgs: "acme-io", home: 42 },
        beta: { ...BETA_ENTRY, orgs: ["acme-io", 7, null, { name: "x" }], home: ["/Users/dev/www"] },
        gama: { name: "Gama", orgs: null, home: { path: "/Users/dev/www" } },
      },
    });
    const list = await (await boards()).listBoards();
    expect(list.map((b) => [b.id, b.orgs, b.home])).toEqual([
      ["acme", [], null],
      ["beta", ["acme-io"], null],
      ["gama", [], null],
    ]);
  });
});

// ---------- AC1: write ----------

describe("AC1: saveBoard writes orgs and home", () => {
  const save = async (i: Record<string, unknown>) => (await boards()).saveBoard({ id: "acme", headers: LOCAL, ...i });

  it("AC1: saves both; the board's other fields and every other key of the file stay", async () => {
    expect(await save({ orgs: ["acme-io", "example-org"], home: WWW })).toEqual({ ok: true });
    const after = saved();
    expect(after.boards.acme).toEqual({ ...ACME_ENTRY, orgs: ["acme-io", "example-org"], home: WWW });
    expect(after.boards.beta).toEqual(BETA_ENTRY);
    expect({ schema: after.schema, clients: after.clients }).toEqual({ schema: 2, clients: { "claude-acme": { repos: [], note: "keep" } } });
    const acme = (await (await boards()).listBoards()).find((b) => b.id === "acme")!;
    expect([acme.orgs, acme.home]).toEqual([["acme-io", "example-org"], WWW]);
  });

  it("AC1: orgs alone, home alone; an empty orgs list is fine", async () => {
    expect(await save({ orgs: ["Acme-IO"] })).toEqual({ ok: true });
    expect(saved().boards.acme.orgs).toEqual(["Acme-IO"]);
    expect(await save({ home: WWW })).toEqual({ ok: true });
    expect(saved().boards.acme).toMatchObject({ orgs: ["Acme-IO"], home: WWW });
    expect(await save({ orgs: [] })).toEqual({ ok: true });
    expect(saved().boards.acme.orgs).toEqual([]);
  });

  it("AC1: home null turns the org board back into an old board", async () => {
    await save({ orgs: ["acme-io"], home: WWW });
    expect(await save({ home: null })).toEqual({ ok: true });
    expect(saved().boards.acme.home).toBeNull();
    expect((await (await boards()).listBoards()).find((b) => b.id === "acme")!.home).toBeNull();
  });

  it("AC1: forbidden for a visitor who is not the owner, nothing written", async () => {
    const same = unchanged();
    expect(await save({ orgs: ["acme-io"], home: WWW, headers: NON_OWNER })).toEqual({ error: "forbidden" });
    same();
  });

  for (const [why, input] of [
    ["orgs that are not an array", { orgs: "acme-io" }],
    ["an org with a space", { orgs: ["acme io"] }],
    ["an org that starts with a dash", { orgs: ["-acme"] }],
    ["an org with a slash", { orgs: ["acme-io/app-alfa"] }],
    ["an empty org", { orgs: [""] }],
    ["an org that is not a string", { orgs: [42] }],
    ["a relative home", { home: "www" }],
    ["a home that does not exist", { home: "/Users/dev/no-such-folder" }],
    ["a home that is a file", { home: "NOTES" }],
    ["the user's home itself", { home: "HOME" }],
    ["a home that is not a string", { home: 42 }],
  ] as const)
    it(`AC1: bad_input for ${why}, nothing written`, async () => {
      const same = unchanged();
      const i = { ...input } as Record<string, unknown>;
      if (i.home === "NOTES") i.home = join(WWW, "notes.txt");
      if (i.home === "HOME") i.home = home;
      expect(await save(i)).toEqual({ error: "bad_input" });
      same();
    });
});

// ---------- AC2: reposOf ----------

describe("AC2: reposOf(board, { run })", () => {
  const ORG_BOARD = () => board({ orgs: ["acme-io", "example-org"], home: WWW });

  it("AC2: the main checkouts of home whose GitHub origin owner is one of the orgs, https and ssh, sorted by name", async () => {
    checkout("app-gama", "https://github.com/example-org/app-gama");
    checkout("app-beta", "git@github.com:acme-io/app-beta.git");
    checkout("app-alfa", "https://github.com/acme-io/app-alfa.git");
    expect(await (await boards()).reposOf(ORG_BOARD(), { run })).toEqual([
      { name: "app-alfa", path: join(WWW, "app-alfa"), org: "acme-io" },
      { name: "app-beta", path: join(WWW, "app-beta"), org: "acme-io" },
      { name: "app-gama", path: join(WWW, "app-gama"), org: "example-org" },
    ]);
  });

  it("AC2: the org matches in any case; `org` is the board's spelling", async () => {
    checkout("app-alfa", "https://github.com/ACME-IO/app-alfa.git");
    checkout("app-beta", "git@github.com:Acme-Io/app-beta.git");
    const out = await (await boards()).reposOf(board({ orgs: ["acme-io"], home: WWW }), { run });
    expect(out.map((r) => [r.name, r.org])).toEqual([
      ["app-alfa", "acme-io"],
      ["app-beta", "acme-io"],
    ]);
  });

  it("AC2: a linked worktree (a .git file), a folder with no .git, a file, another owner and a host that is not GitHub are left out", async () => {
    checkout("app-alfa", "https://github.com/acme-io/app-alfa.git");
    worktree("app-alfa-acm-1", "https://github.com/acme-io/app-alfa.git");
    mkdirSync(join(WWW, "notes"), { recursive: true });
    checkout("mail-service", "https://github.com/other-org/mail-service.git");
    checkout("app-zeta", "https://gitlab.com/acme-io/app-zeta.git");
    expect((await (await boards()).reposOf(ORG_BOARD(), { run })).map((r) => r.name)).toEqual(["app-alfa"]);
  });

  it("AC2: a folder whose git call fails is skipped, never thrown", async () => {
    checkout("app-alfa", "https://github.com/acme-io/app-alfa.git");
    checkout("billing-service", new Error("fatal: No such remote 'origin'"));
    checkout("app-beta", "git@github.com:acme-io/app-beta.git");
    expect((await (await boards()).reposOf(ORG_BOARD(), { run })).map((r) => r.name)).toEqual(["app-alfa", "app-beta"]);
  });

  it("AC2: no home, no orgs, or a home that does not exist: [], never thrown", async () => {
    checkout("app-alfa", "https://github.com/acme-io/app-alfa.git");
    const b = await boards();
    expect(await b.reposOf(board({ orgs: ["acme-io"], home: null }), { run })).toEqual([]);
    expect(await b.reposOf(board({ orgs: [], home: WWW }), { run })).toEqual([]);
    expect(await b.reposOf(board({ orgs: ["acme-io"], home: join(root, "no-such-folder") }), { run })).toEqual([]);
  });

  it("AC2: model-free and read-only: only `git ... remote get-url origin` through run, no file written", async () => {
    checkout("app-alfa", "https://github.com/acme-io/app-alfa.git");
    const before = snapshot(WWW);
    await (await boards()).reposOf(ORG_BOARD(), { run });
    expect(run).toHaveBeenCalled();
    for (const [cmd, args] of run.mock.calls) expect([cmd, args.slice(-3)]).toEqual(["git", ["remote", "get-url", "origin"]]);
    expect(snapshot(WWW)).toEqual(before);
  });
});

// ---------- AC5: boardClientOf ----------

describe("AC5: boardClientOf with the repos reposOf found", () => {
  const ALFA = "/Users/dev/www/app-alfa";
  const GAMA = "/Users/dev/www/app-gama";
  const ACME = board({ orgs: ["acme-io"], home: "/Users/dev/www" });
  const BETA = board({ id: "beta", name: "Beta", accounts: ["claude-beta"] });
  const used = (m: Record<string, number | null>) => (a: string) => m[a] ?? null;
  const found = { acme: [{ name: "app-gama", path: GAMA, org: "acme-io" }, { name: "app-alfa", path: ALFA, org: "acme-io" }] };

  it("AC5: a repo no account ran, found for a board: that board's account with the most weekly limit left", async () => {
    const clientOf = (await boards()).boardClientOf(() => null, [ACME, BETA], used({ "claude-acme": 70, "claude-acme2": 20 }), found);
    expect(clientOf(GAMA)).toBe("claude-acme2");
  });

  it("AC5: the existing mapping stays first: a repo whose own account is on another board stays on that board", async () => {
    const clientOf = (await boards()).boardClientOf((r) => (r === ALFA ? "claude-beta" : null), [ACME, BETA], used({}), found);
    expect(clientOf(ALFA)).toBe("claude-beta");
  });

  it("AC5: a repo found for no board and with no account, and no repo: null", async () => {
    const clientOf = (await boards()).boardClientOf(() => null, [ACME, BETA], used({}), found);
    expect(clientOf("/Users/dev/www/mail-service")).toBeNull();
    expect(clientOf(null)).toBeNull();
  });

  it("AC5: without found: today's rule exactly", async () => {
    const b = await boards();
    expect(b.boardClientOf(() => null, [ACME, BETA], used({}))(GAMA)).toBeNull();
    expect(b.boardClientOf((r) => (r === ALFA ? "claude-acme" : null), [ACME, BETA], used({ "claude-acme": 90, "claude-acme2": 10 }))(ALFA)).toBe("claude-acme2");
  });
});

// ---------- AC8 data: getBoardSettings ----------

describe("AC8: getBoardSettings shows orgs, home and the repositories found", () => {
  const settingsMod = async () =>
    (await import("../lib/board-settings")) as unknown as { getBoardSettings: (deps?: unknown) => Promise<{ boards: Record<string, unknown>[] }> };
  const deps = () => ({
    listTasks: vi.fn(async () => ({ sources: [] })),
    readLimits: vi.fn(async () => []),
    run,
  });

  it("AC8: an org board: its orgs, its home and reposOf's list; an old board: [], null, []", async () => {
    writeSettings({ boards: { acme: { ...ACME_ENTRY, orgs: ["acme-io"], home: WWW }, beta: BETA_ENTRY } });
    checkout("app-alfa", "https://github.com/acme-io/app-alfa.git");
    checkout("app-beta", "git@github.com:other-org/app-beta.git");
    const out = await (await settingsMod()).getBoardSettings(deps());
    const [acme, beta] = out.boards;
    expect([acme.orgs, acme.home, acme.found]).toEqual([["acme-io"], WWW, [{ name: "app-alfa", path: join(WWW, "app-alfa"), org: "acme-io" }]]);
    expect([beta.orgs, beta.home, beta.found]).toEqual([[], null, []]);
  });

  it("AC8: reads only: no file changes", async () => {
    writeSettings({ boards: { acme: { ...ACME_ENTRY, orgs: ["acme-io"], home: WWW } } });
    checkout("app-alfa", "https://github.com/acme-io/app-alfa.git");
    const before = snapshot(root);
    await (await settingsMod()).getBoardSettings(deps());
    expect(snapshot(root)).toEqual(before);
  });
});

// JIDOKA-TASKS B1 · lib/boards.ts, the settings side of a board (RF6, RF7, AC8, AC9 rules). New module.
// settings.json gains `boards: { <id>: { name, accounts: string[], autoIntake, maxParallel, onPrOpen: { skill },
// repos: { "<source>:<scope>": "<path>" }, defaultRepos: string[] } }`.
// - `listBoards(): Promise<Board[]>`, `Board = { id, name, accounts, autoIntake, maxParallel, onPrOpen: string | null,
//   repos, defaultRepos }`, ordered by name. A read never throws: a missing or broken file gives []; a value of the wrong
//   type gives its default (accounts [], autoIntake false, maxParallel 3, onPrOpen null, repos {}, defaultRepos []); an
//   entry that is not an object, has no non-empty string name, or whose id is not `^[a-z0-9][a-z0-9-]*$` is skipped.
//   Own keys only: `__proto__` is never a board.
// - `boardOf(account, boards): Board | null`, pure.
// - Writes, owner only (canSend), every other key of the file kept, atomic, refused on a broken file which stays as it
//   is: `createBoard({ name, accounts, headers })` -> `{ ok: true, id } | { error }` (id = slug of the name, a taken id
//   gets -2, -3...), `saveBoard({ id, name?, accounts?, autoIntake?, maxParallel?, onPrOpen?, headers })` ->
//   `{ ok: true } | { error }`, `deleteBoard({ id, headers })` -> `{ ok: true } | { error }`,
//   `rememberRepo({ id, key, repo, headers })` -> `{ ok: true } | { error }`.
//   Errors: "forbidden" | "bad_input" | "unknown_account" | "unknown_skill" | "unknown_board" | "account_taken" |
//   "invalid_settings". An account may be in one board only (account_taken).
// - Pure: `pickAccount(board, weekUsed)`, `repoKey(source, scope)`, `repoFor(board, key)`.
// Everything lives in a temp folder: HOME, the workflows root, the Claude homes, the skills. The module is loaded per
// test, so each test fails on its own until it exists.
import { mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { snapshot } from "./helpers";
import { realTmp } from "./runner-fixtures";

const boards = () => import("../lib/boards");

const LOCAL = { host: "127.0.0.1:4400" };
const OWNER = { "tailscale-user-login": "dev@example.com", host: "dashboard-host.tail00000.ts.net" };
const NON_OWNERS: [string, Record<string, string>][] = [
  ["a Tailscale login that is not the owner", { "tailscale-user-login": "someone@example.com", host: "dashboard-host.tail00000.ts.net" }],
  ["another tailscale-* header without a login", { "tailscale-user-name": "Alex", host: "127.0.0.1:4400" }],
  ["a non-local host without Tailscale headers", { host: "dashboard-host.tail00000.ts.net" }],
];

let root: string;
let home: string;
let W: string;
let file: string;
let ALFA: string;
let BETA: string;
let GAMA: string;

const saved = () => JSON.parse(readFileSync(file, "utf8"));
const writeSettings = (v: unknown) => {
  mkdirSync(W, { recursive: true });
  writeFileSync(file, typeof v === "string" ? v : `${JSON.stringify(v, null, 2)}\n`);
};
const unchanged = () => {
  const before = snapshot(W);
  return () => expect(snapshot(W)).toEqual(before);
};

const ACME_ENTRY = () => ({
  name: "Acme",
  accounts: ["claude-acme", "claude-acme2"],
  autoIntake: true,
  maxParallel: 4,
  onPrOpen: { skill: "pr-babysit" },
  repos: { "linear:ENG": ALFA },
  defaultRepos: [ALFA],
});
const BETA_ENTRY = () => ({ name: "Beta", accounts: ["claude-beta"], autoIntake: false, maxParallel: 3, onPrOpen: { skill: null }, repos: {}, defaultRepos: [BETA] });
const INITIAL = () => ({
  schema: 2,
  clients: { "claude-acme": { repos: [ALFA], maxParallel: 2, autoIntake: true, note: "keep" } },
  repos: { "app-alfa": { onPrOpen: { skill: "pr-babysit" } } },
  // beta before acme: listBoards orders by name, not by file order.
  boards: { beta: BETA_ENTRY(), acme: ACME_ENTRY() },
});
const ACME_BOARD = () => ({ id: "acme", ...ACME_ENTRY(), accountFailover: true, onPrOpen: "pr-babysit", orgs: [], home: null });
const BETA_BOARD = () => ({ id: "beta", ...BETA_ENTRY(), accountFailover: true, onPrOpen: null, orgs: [], home: null });
// A board as the pure rules take it.
const board = (over: Record<string, unknown> = {}) =>
  ({ id: "acme", name: "Acme", accounts: [], autoIntake: false, maxParallel: 3, onPrOpen: null, repos: {}, defaultRepos: [], ...over }) as never;

beforeEach(() => {
  root = realTmp("jidoka-boards-");
  home = join(root, "home");
  W = join(root, "workflows");
  file = join(W, "settings.json");
  ALFA = join(home, "www", "app-alfa");
  BETA = join(home, "www", "app-beta");
  GAMA = join(home, "www", "app-gama");
  for (const d of [ALFA, BETA, GAMA, W]) mkdirSync(d, { recursive: true });
  writeFileSync(join(home, "www", "notes.txt"), "not a folder\n");
  const homes = ["claude", "claude-acme", "claude-acme2", "claude-beta", "claude-gama"].map((n) => join(home, `.${n}`));
  for (const h of homes) mkdirSync(join(h, "projects"), { recursive: true });
  for (const skill of ["pr-babysit", "acme-release-notes"]) {
    mkdirSync(join(root, "skills", skill), { recursive: true });
    writeFileSync(join(root, "skills", skill, "SKILL.md"), `---\nname: ${skill}\ndescription: A skill.\n---\n`);
  }
  writeSettings(INITIAL());

  vi.stubEnv("HOME", home);
  vi.stubEnv("JIDOKA_WORKFLOWS", W);
  vi.stubEnv("JIDOKA_CLAUDE_HOMES", homes.join(","));
  vi.stubEnv("JIDOKA_SKILLS_DIR", join(root, "skills"));
  vi.stubEnv("JIDOKA_SECRETS", join(root, "secrets", "secrets.json"));
  vi.stubEnv("JIDOKA_DASHBOARD_OWNER", "dev@example.com");
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
  rmSync(root, { recursive: true, force: true });
});

// ---------- listBoards ----------

describe("listBoards", () => {
  it("AC1: every board of settings.json with its full shape, ordered by name", async () => {
    expect(await (await boards()).listBoards()).toEqual([ACME_BOARD(), BETA_BOARD()]);
  });

  it("no settings.json, or no workflows folder: [] and no file is made", async () => {
    rmSync(file);
    expect(await (await boards()).listBoards()).toEqual([]);
    expect(readdirSync(W)).toEqual([]);
    vi.stubEnv("JIDOKA_WORKFLOWS", join(root, "no-such-root"));
    expect(await (await boards()).listBoards()).toEqual([]);
  });

  for (const [name, text] of [
    ["not JSON", "{ boards: "],
    ["an empty file", ""],
    ["a JSON array", "[]"],
    ["JSON null", "null"],
    ["boards is an array", JSON.stringify({ boards: [{ name: "Acme" }] })],
    ["boards is a string", JSON.stringify({ boards: "acme" })],
    ["boards is null", JSON.stringify({ boards: null })],
    ["no boards key", JSON.stringify({ clients: { "claude-acme": {} } })],
  ])
    it(`${name}: [], never throws, the file stays as it is`, async () => {
      writeSettings(text);
      expect(await (await boards()).listBoards()).toEqual([]);
      expect(readFileSync(file, "utf8")).toBe(text);
    });

  it("a folder where settings.json should be: []", async () => {
    rmSync(file);
    mkdirSync(file);
    expect(await (await boards()).listBoards()).toEqual([]);
  });

  it("values of the wrong type give the defaults", async () => {
    writeSettings({
      boards: {
        gama: { name: "Gama", accounts: "claude-gama", autoIntake: "yes", maxParallel: 0, onPrOpen: { skill: "Bad Skill!" }, repos: [ALFA], defaultRepos: ALFA },
        lab: { name: "Lab", autoIntake: 1, maxParallel: 2.5, onPrOpen: "pr-babysit", repos: "x", defaultRepos: null },
        zeta: { name: "Zeta", maxParallel: "4", onPrOpen: null, repos: null },
      },
    });
    const defaults = { accounts: [], autoIntake: false, accountFailover: true, maxParallel: 3, onPrOpen: null, repos: {}, defaultRepos: [], orgs: [], home: null };
    expect(await (await boards()).listBoards()).toEqual([
      { id: "gama", name: "Gama", ...defaults },
      { id: "lab", name: "Lab", ...defaults },
      { id: "zeta", name: "Zeta", ...defaults },
    ]);
  });

  it("the entries of the wrong type inside accounts, repos and defaultRepos are dropped; the others stay", async () => {
    writeSettings({
      boards: {
        gama: {
          name: "Gama",
          accounts: ["claude-gama", 7, null, { name: "claude" }],
          maxParallel: -1,
          repos: { "linear:ENG": 5, "shortcut:12": GAMA, "linear:OPS": null },
          defaultRepos: [GAMA, 3, null],
        },
      },
    });
    expect(await (await boards()).listBoards()).toEqual([
      { id: "gama", name: "Gama", accounts: ["claude-gama"], autoIntake: false, accountFailover: true, maxParallel: 3, onPrOpen: null, repos: { "shortcut:12": GAMA }, defaultRepos: [GAMA], orgs: [], home: null },
    ]);
  });

  it("an entry that is not an object, or has no non-empty string name, is skipped", async () => {
    writeSettings({
      boards: {
        a: "Acme",
        b: null,
        c: ["claude-acme"],
        d: { accounts: ["claude-acme"] },
        e: { name: "", accounts: ["claude-acme"] },
        f: { name: 42, accounts: ["claude-acme"] },
        beta: BETA_ENTRY(),
      },
    });
    expect(await (await boards()).listBoards()).toEqual([BETA_BOARD()]);
  });

  it("an id outside ^[a-z0-9][a-z0-9-]*$ is skipped", async () => {
    const entry = { name: "X", accounts: [] };
    writeSettings({ boards: { Acme: entry, "-acme": entry, acme_2: entry, "acme 2": entry, "../acme": entry, "": entry, beta: BETA_ENTRY() } });
    expect(await (await boards()).listBoards()).toEqual([BETA_BOARD()]);
  });

  it("own keys only: `__proto__` is never a board", async () => {
    writeSettings(`{ "boards": { "__proto__": { "name": "Proto", "accounts": ["claude"] }, "beta": ${JSON.stringify(BETA_ENTRY())} } }`);
    const list = await (await boards()).listBoards();
    expect(list).toEqual([BETA_BOARD()]);
    expect(({} as Record<string, unknown>).name).toBeUndefined();
  });

  it("reads only: never writes", async () => {
    const same = unchanged();
    await (await boards()).listBoards();
    same();
  });
});

// ---------- boardOf ----------

describe("boardOf", () => {
  it("the board that lists the account; null for an account in no board or an empty list", async () => {
    const b = await boards();
    const list = [ACME_BOARD(), BETA_BOARD()] as never[];
    expect(b.boardOf("claude-acme2", list)).toEqual(ACME_BOARD());
    expect(b.boardOf("claude-beta", list)).toEqual(BETA_BOARD());
    expect(b.boardOf("claude", list)).toBeNull();
    expect(b.boardOf("claude-acme", [])).toBeNull();
  });
});

// ---------- createBoard ----------

describe("createBoard", () => {
  const NEW = (name: string, accounts: string[]) => ({ name, accounts, autoIntake: false, maxParallel: 3, onPrOpen: { skill: null }, repos: {}, defaultRepos: [] });

  for (const [name, headers] of NON_OWNERS)
    it(`AC10: forbidden for ${name}, nothing written`, async () => {
      const same = unchanged();
      expect(await (await boards()).createBoard({ name: "Gama", accounts: ["claude-gama"], headers })).toEqual({ error: "forbidden" });
      same();
    });

  it("AC10: writes boards.<slug> with the defaults and keeps every other key of the file", async () => {
    const b = await boards();
    expect(await b.createBoard({ name: "Gama", accounts: ["claude-gama"], headers: LOCAL })).toEqual({ ok: true, id: "gama" });

    const after = saved();
    const before = INITIAL();
    expect(after.boards.gama).toEqual(NEW("Gama", ["claude-gama"]));
    expect(after.boards.acme).toEqual(before.boards.acme);
    expect(after.boards.beta).toEqual(before.boards.beta);
    expect({ schema: after.schema, clients: after.clients, repos: after.repos }).toEqual({ schema: before.schema, clients: before.clients, repos: before.repos });
    expect((await b.listBoards()).map((x) => x.id)).toEqual(["acme", "beta", "gama"]);
  });

  it("the owner's Tailscale login may create", async () => {
    expect(await (await boards()).createBoard({ name: "Gama", accounts: ["claude-gama"], headers: OWNER })).toEqual({ ok: true, id: "gama" });
  });

  it("writes atomically: only settings.json is left in the folder", async () => {
    const b = await boards();
    await b.createBoard({ name: "Gama", accounts: ["claude-gama"], headers: LOCAL });
    await b.createBoard({ name: "Lab", accounts: ["claude"], headers: LOCAL });
    expect(readdirSync(W)).toEqual(["settings.json"]);
  });

  it("no settings.json yet: creates it with only the board", async () => {
    rmSync(file);
    expect(await (await boards()).createBoard({ name: "Gama", accounts: ["claude-gama"], headers: LOCAL })).toEqual({ ok: true, id: "gama" });
    expect(saved()).toEqual({ boards: { gama: NEW("Gama", ["claude-gama"]) } });
  });

  for (const [name, id, kept] of [
    ["Ação Gama!", "acao-gama", "Ação Gama!"],
    ["  Gama   Labs  ", "gama-labs", "Gama   Labs"],
    ["Gama/Labs_2", "gama-labs-2", "Gama/Labs_2"],
    ["--Gama--", "gama", "--Gama--"],
  ])
    it(`the id is the slug of the name: ${JSON.stringify(name)} -> ${id} (the name is kept, trimmed)`, async () => {
      expect(await (await boards()).createBoard({ name, accounts: ["claude-gama"], headers: LOCAL })).toEqual({ ok: true, id });
      expect(saved().boards[id].name).toBe(kept);
    });

  it("a taken id gets -2, then -3", async () => {
    const b = await boards();
    expect(await b.createBoard({ name: "Acme", accounts: ["claude-gama"], headers: LOCAL })).toEqual({ ok: true, id: "acme-2" });
    expect(await b.createBoard({ name: "ACME", accounts: ["claude"], headers: LOCAL })).toEqual({ ok: true, id: "acme-3" });
    expect(saved().boards.acme).toEqual(INITIAL().boards.acme);
    expect(saved().boards["acme-2"].accounts).toEqual(["claude-gama"]);
  });

  for (const [why, input] of [
    ["an empty name", { name: "", accounts: ["claude-gama"] }],
    ["a blank name", { name: "   ", accounts: ["claude-gama"] }],
    ["a name that is not a string", { name: 42, accounts: ["claude-gama"] }],
    ["a name with no letter or digit", { name: "!!!", accounts: ["claude-gama"] }],
    ["accounts that are not an array", { name: "Gama", accounts: "claude-gama" }],
    ["no account", { name: "Gama", accounts: [] }],
  ] as const)
    it(`bad_input for ${why}, nothing written`, async () => {
      const same = unchanged();
      expect(await (await boards()).createBoard({ ...input, headers: LOCAL } as never)).toEqual({ error: "bad_input" });
      same();
    });

  it("unknown_account for an account that is not on this machine, nothing written", async () => {
    const same = unchanged();
    expect(await (await boards()).createBoard({ name: "Gama", accounts: ["claude-gama", "claude-zeta"], headers: LOCAL })).toEqual({ error: "unknown_account" });
    same();
  });

  it("account_taken for an account that is already in another board, nothing written", async () => {
    const same = unchanged();
    expect(await (await boards()).createBoard({ name: "Gama", accounts: ["claude-gama", "claude-acme2"], headers: LOCAL })).toEqual({ error: "account_taken" });
    same();
  });

  for (const [name, text] of [
    ["not JSON", "{ boards: "],
    ["a JSON array", "[]"],
    ["boards is a string", JSON.stringify({ boards: "acme" })],
    ["boards is an array", JSON.stringify({ boards: [] })],
    ["clients is a string", JSON.stringify({ clients: "claude-acme" })],
  ])
    it(`invalid_settings on a broken file (${name}), which stays as it is`, async () => {
      writeSettings(text);
      const same = unchanged();
      expect(await (await boards()).createBoard({ name: "Gama", accounts: ["claude-gama"], headers: LOCAL })).toEqual({ error: "invalid_settings" });
      same();
    });
});

// ---------- board lifecycle: moveBoard and columns ----------

describe("board lifecycle: boardsFrom reads moveBoard and columns", () => {
  const from = async (entry: Record<string, unknown>) => (await boards()).boardsFrom({ boards: { acme: { name: "Acme", ...entry } } })[0] as Record<string, unknown>;

  it("moveBoard: an ISO time is the time jidoka started to move the board", async () => {
    expect((await from({ moveBoard: "2026-12-05T09:00:00.000Z" })).moveBoard).toEqual(new Date("2026-12-05T09:00:00.000Z"));
  });

  for (const bad of [false, true, null, 0, 1765000000000, "", "yes", "not a date", {}])
    it(`moveBoard ${JSON.stringify(bad)} is off: the board has no moveBoard`, async () => {
      expect("moveBoard" in (await from({ moveBoard: bad }))).toBe(false);
    });

  it("a board without moveBoard and columns has neither key", async () => {
    const b = await from({});
    expect("moveBoard" in b).toBe(false);
    expect("columns" in b).toBe(false);
  });

  it("columns: per team, the names of start, review and merged", async () => {
    const columns = { ACM: { start: "Doing", review: "Code Review", merged: "Ready to Deploy" }, "500000000": { merged: "Completed" } };
    expect((await from({ columns })).columns).toEqual(columns);
  });

  it("columns: a step that is not a string, another key and a team that is not an object are ignored", async () => {
    const columns = { ACM: { start: "Doing", review: 3, merged: null, done: "Done" }, OPS: "In Progress", BET: ["Doing"], GAM: {} };
    expect((await from({ columns })).columns).toEqual({ ACM: { start: "Doing" }, GAM: {} });
  });

  for (const bad of ["In Progress", 3, null])
    it(`columns ${JSON.stringify(bad)} is ignored`, async () => {
      expect("columns" in (await from({ columns: bad }))).toBe(false);
    });
});

describe("board lifecycle: saveBoard moveBoard", () => {
  const save = async (i: Record<string, unknown>) => (await boards()).saveBoard({ id: "beta", headers: LOCAL, ...i } as never);
  const T1 = new Date("2026-12-10T12:00:00.000Z");

  it("on: writes the current time as an ISO string, and listBoards reads it back", async () => {
    vi.useFakeTimers({ toFake: ["Date"], now: T1 });
    try {
      expect(await save({ moveBoard: true })).toEqual({ ok: true });
      expect(saved().boards.beta).toEqual({ ...BETA_ENTRY(), moveBoard: "2026-12-10T12:00:00.000Z" });
      expect(saved().boards.acme).toEqual(INITIAL().boards.acme);
      expect((await (await boards()).listBoards()).find((b) => b.id === "beta")?.moveBoard).toEqual(T1);
    } finally {
      vi.useRealTimers();
    }
  });

  it("on when it is already on: the time it was turned on stays", async () => {
    writeSettings({ ...INITIAL(), boards: { ...INITIAL().boards, beta: { ...BETA_ENTRY(), moveBoard: "2026-12-05T09:00:00.000Z" } } });
    vi.useFakeTimers({ toFake: ["Date"], now: T1 });
    try {
      expect(await save({ moveBoard: true })).toEqual({ ok: true });
      expect(saved().boards.beta.moveBoard).toBe("2026-12-05T09:00:00.000Z");
    } finally {
      vi.useRealTimers();
    }
  });

  it("off: writes false, and the board has no moveBoard; on again starts from the new time", async () => {
    writeSettings({ ...INITIAL(), boards: { ...INITIAL().boards, beta: { ...BETA_ENTRY(), moveBoard: "2026-12-05T09:00:00.000Z" } } });
    expect(await save({ moveBoard: false })).toEqual({ ok: true });
    expect(saved().boards.beta.moveBoard).toBe(false);
    expect("moveBoard" in (await (await boards()).listBoards()).find((b) => b.id === "beta")!).toBe(false);

    vi.useFakeTimers({ toFake: ["Date"], now: T1 });
    try {
      expect(await save({ moveBoard: true })).toEqual({ ok: true });
      expect(saved().boards.beta.moveBoard).toBe("2026-12-10T12:00:00.000Z");
    } finally {
      vi.useRealTimers();
    }
  });

  it("another field saved leaves moveBoard as it is", async () => {
    writeSettings({ ...INITIAL(), boards: { ...INITIAL().boards, beta: { ...BETA_ENTRY(), moveBoard: "2026-12-05T09:00:00.000Z", columns: { BET: { merged: "Done" } } } } });
    expect(await save({ maxParallel: 5 })).toEqual({ ok: true });
    expect(saved().boards.beta).toMatchObject({ maxParallel: 5, moveBoard: "2026-12-05T09:00:00.000Z", columns: { BET: { merged: "Done" } } });
  });

  for (const bad of ["yes", 1, null, "2026-12-05T09:00:00.000Z"])
    it(`moveBoard ${JSON.stringify(bad)}: bad_input, nothing written`, async () => {
      const same = unchanged();
      expect(await save({ moveBoard: bad })).toEqual({ error: "bad_input" });
      same();
    });

  it("forbidden for someone who is not the owner, nothing written", async () => {
    const same = unchanged();
    expect(await save({ moveBoard: true, headers: NON_OWNERS[0][1] })).toEqual({ error: "forbidden" });
    same();
  });
});

// ---------- saveBoard ----------

describe("saveBoard", () => {
  const save = async (i: Record<string, unknown>) => (await boards()).saveBoard({ id: "beta", headers: LOCAL, ...i } as never);

  for (const [name, headers] of NON_OWNERS)
    it(`AC10: forbidden for ${name}, nothing written`, async () => {
      const same = unchanged();
      expect(await save({ autoIntake: true, headers })).toEqual({ error: "forbidden" });
      same();
    });

  for (const id of ["zeta", "__proto__", "constructor", "Beta"])
    it(`unknown_board for ${JSON.stringify(id)}, nothing written`, async () => {
      const same = unchanged();
      expect(await save({ id, autoIntake: true })).toEqual({ error: "unknown_board" });
      same();
    });

  it("changes only the given fields; the board's other fields and every other key of the file stay", async () => {
    writeSettings({ ...INITIAL(), boards: { ...INITIAL().boards, beta: { ...BETA_ENTRY(), repos: { "linear:BET": BETA }, note: "keep" } } });
    expect(await save({ autoIntake: true, maxParallel: 5, onPrOpen: "acme-release-notes" })).toEqual({ ok: true });

    const after = saved();
    expect(after.boards.beta).toEqual({
      ...BETA_ENTRY(),
      repos: { "linear:BET": BETA },
      note: "keep",
      autoIntake: true,
      maxParallel: 5,
      onPrOpen: { skill: "acme-release-notes" },
    });
    expect(after.boards.acme).toEqual(INITIAL().boards.acme);
    expect({ schema: after.schema, clients: after.clients, repos: after.repos }).toEqual({ schema: 2, clients: INITIAL().clients, repos: INITIAL().repos });
  });

  it("a rename keeps the id", async () => {
    expect(await save({ name: "Beta Labs" })).toEqual({ ok: true });
    expect(Object.keys(saved().boards).sort()).toEqual(["acme", "beta"]);
    expect(saved().boards.beta.name).toBe("Beta Labs");
  });

  it("onPrOpen null saves { skill: null }", async () => {
    expect(await (await boards()).saveBoard({ id: "acme", onPrOpen: null, headers: LOCAL })).toEqual({ ok: true });
    expect(saved().boards.acme.onPrOpen).toEqual({ skill: null });
  });

  it("unknown_skill for a skill that is not installed, nothing written", async () => {
    const same = unchanged();
    expect(await save({ onPrOpen: "not-installed" })).toEqual({ error: "unknown_skill" });
    same();
  });

  it("maxParallel 1 and 10 are fine", async () => {
    expect(await save({ maxParallel: 1 })).toEqual({ ok: true });
    expect(saved().boards.beta.maxParallel).toBe(1);
    expect(await save({ maxParallel: 10 })).toEqual({ ok: true });
    expect(saved().boards.beta.maxParallel).toBe(10);
  });

  for (const [why, input] of [
    ["maxParallel 0", { maxParallel: 0 }],
    ["maxParallel 11", { maxParallel: 11 }],
    ["maxParallel 2.5", { maxParallel: 2.5 }],
    ["maxParallel as a string", { maxParallel: "3" }],
    ["autoIntake as a string", { autoIntake: "yes" }],
    ["an empty name", { name: "  " }],
    ["accounts that are not an array", { accounts: "claude-beta" }],
    ["no account", { accounts: [] }],
    ["no field at all", {}],
  ] as const)
    it(`bad_input for ${why}, nothing written`, async () => {
      const same = unchanged();
      expect(await save(input)).toEqual({ error: "bad_input" });
      same();
    });

  it("accounts: adds a free account", async () => {
    expect(await save({ accounts: ["claude-beta", "claude-gama"] })).toEqual({ ok: true });
    expect(saved().boards.beta.accounts).toEqual(["claude-beta", "claude-gama"]);
  });

  it("accounts: the board's own accounts in another order are fine", async () => {
    expect(await (await boards()).saveBoard({ id: "acme", accounts: ["claude-acme2", "claude-acme"], headers: LOCAL })).toEqual({ ok: true });
    expect(saved().boards.acme.accounts).toEqual(["claude-acme2", "claude-acme"]);
  });

  it("account_taken for an account of another board, nothing written", async () => {
    const same = unchanged();
    expect(await save({ accounts: ["claude-beta", "claude-acme"] })).toEqual({ error: "account_taken" });
    same();
  });

  it("unknown_account for an account that is not on this machine, nothing written", async () => {
    const same = unchanged();
    expect(await save({ accounts: ["claude-beta", "claude-zeta"] })).toEqual({ error: "unknown_account" });
    same();
  });

  it("invalid_settings on a broken file, which stays as it is", async () => {
    writeSettings("{ boards: ");
    const same = unchanged();
    expect(await save({ autoIntake: true })).toEqual({ error: "invalid_settings" });
    same();
  });
});

// ---------- deleteBoard ----------

describe("deleteBoard", () => {
  for (const [name, headers] of NON_OWNERS)
    it(`AC10: forbidden for ${name}, nothing written`, async () => {
      const same = unchanged();
      expect(await (await boards()).deleteBoard({ id: "beta", headers })).toEqual({ error: "forbidden" });
      same();
    });

  it("removes only boards.<id>; every other key stays; its accounts are free again", async () => {
    const b = await boards();
    expect(await b.deleteBoard({ id: "beta", headers: LOCAL })).toEqual({ ok: true });

    const after = saved();
    expect(after.boards).toEqual({ acme: INITIAL().boards.acme });
    expect({ schema: after.schema, clients: after.clients, repos: after.repos }).toEqual({ schema: 2, clients: INITIAL().clients, repos: INITIAL().repos });
    expect(await b.createBoard({ name: "Beta Labs", accounts: ["claude-beta"], headers: LOCAL })).toEqual({ ok: true, id: "beta-labs" });
  });

  for (const id of ["zeta", "__proto__", "constructor"])
    it(`unknown_board for ${JSON.stringify(id)}, nothing written`, async () => {
      const same = unchanged();
      expect(await (await boards()).deleteBoard({ id, headers: LOCAL })).toEqual({ error: "unknown_board" });
      same();
    });

  it("invalid_settings on a broken file, which stays as it is", async () => {
    writeSettings("[]");
    const same = unchanged();
    expect(await (await boards()).deleteBoard({ id: "beta", headers: LOCAL })).toEqual({ error: "invalid_settings" });
    same();
  });
});

// ---------- pickAccount ----------

describe("AC8: pickAccount(board, weekUsed)", () => {
  const pick = async (accounts: string[], used: Record<string, number | null>) =>
    (await boards()).pickAccount(board({ accounts }), (a: string) => (a in used ? used[a] : null));

  it("the account with the most weekly limit left (the least used)", async () => {
    expect(await pick(["claude-acme", "claude-acme2"], { "claude-acme": 50, "claude-acme2": 20 })).toBe("claude-acme2");
    expect(await pick(["claude-acme", "claude-acme2"], { "claude-acme": 10, "claude-acme2": 20 })).toBe("claude-acme");
  });

  it("unknown use counts as 0% used", async () => {
    expect(await pick(["claude-acme", "claude-acme2"], { "claude-acme": 10, "claude-acme2": null })).toBe("claude-acme2");
  });

  it("a tie goes to the board's order", async () => {
    expect(await pick(["claude-acme", "claude-acme2"], { "claude-acme": 30, "claude-acme2": 30 })).toBe("claude-acme");
    expect(await pick(["claude-acme2", "claude-acme"], { "claude-acme": 30, "claude-acme2": 30 })).toBe("claude-acme2");
    expect(await pick(["claude-acme2", "claude-acme"], {})).toBe("claude-acme2");
  });

  it("an account at 100% or more is never picked", async () => {
    expect(await pick(["claude-acme", "claude-acme2"], { "claude-acme": 100, "claude-acme2": 99.5 })).toBe("claude-acme2");
    expect(await pick(["claude-acme", "claude-acme2"], { "claude-acme": 100, "claude-acme2": 120 })).toBeNull();
  });

  it("null for a board with no account", async () => {
    expect(await pick([], {})).toBeNull();
  });
});

// ---------- repoKey, repoFor ----------

describe("AC9: repoKey and repoFor", () => {
  it("repoKey is `<source>:<scope>`", async () => {
    const b = await boards();
    expect(b.repoKey("linear", "ENG")).toBe("linear:ENG");
    expect(b.repoKey("shortcut", "123")).toBe("shortcut:123");
  });

  it("the remembered repo of the key", async () => {
    const b = await boards();
    expect(b.repoFor(board({ repos: { "linear:ENG": ALFA }, defaultRepos: [BETA] }), "linear:ENG")).toBe(ALFA);
  });

  it("no remembered repo: the board's only defaultRepos entry", async () => {
    const b = await boards();
    expect(b.repoFor(board({ repos: { "linear:ENG": ALFA }, defaultRepos: [BETA] }), "linear:OPS")).toBe(BETA);
  });

  it("no remembered repo and several or no defaultRepos: null", async () => {
    const b = await boards();
    expect(b.repoFor(board({ defaultRepos: [ALFA, BETA] }), "linear:OPS")).toBeNull();
    expect(b.repoFor(board({ defaultRepos: [] }), "linear:OPS")).toBeNull();
  });

  it("own keys only: an Object.prototype name is never a remembered repo", async () => {
    const b = await boards();
    for (const key of ["toString", "constructor", "__proto__", "hasOwnProperty"]) expect(b.repoFor(board(), key)).toBeNull();
  });
});

// ---------- rememberRepo ----------

describe("AC9: rememberRepo", () => {
  const remember = async (i: Record<string, unknown>) => (await boards()).rememberRepo({ id: "beta", key: "linear:BET", repo: BETA, headers: LOCAL, ...i } as never);

  for (const [name, headers] of NON_OWNERS)
    it(`forbidden for ${name}, nothing written`, async () => {
      const same = unchanged();
      expect(await remember({ headers })).toEqual({ error: "forbidden" });
      same();
    });

  it("writes boards.<id>.repos[key], normalized; repoFor gives it; everything else stays", async () => {
    const b = await boards();
    expect(await remember({ repo: `${BETA}/` })).toEqual({ ok: true });

    const after = saved();
    expect(after.boards.beta).toEqual({ ...BETA_ENTRY(), repos: { "linear:BET": BETA } });
    expect(after.boards.acme).toEqual(INITIAL().boards.acme);
    expect({ clients: after.clients, repos: after.repos }).toEqual({ clients: INITIAL().clients, repos: INITIAL().repos });
    const beta = (await b.listBoards()).find((x) => x.id === "beta")!;
    expect(b.repoFor(beta, "linear:BET")).toBe(BETA);
  });

  it("a ~/ path is expanded; a second call for the key replaces the repo; other keys stay", async () => {
    expect(await (await boards()).rememberRepo({ id: "acme", key: "linear:OPS", repo: "~/www/app-gama", headers: LOCAL })).toEqual({ ok: true });
    expect(saved().boards.acme.repos).toEqual({ "linear:ENG": ALFA, "linear:OPS": GAMA });
    expect(await (await boards()).rememberRepo({ id: "acme", key: "linear:ENG", repo: BETA, headers: LOCAL })).toEqual({ ok: true });
    expect(saved().boards.acme.repos).toEqual({ "linear:ENG": BETA, "linear:OPS": GAMA });
  });

  it("unknown_board, nothing written", async () => {
    const same = unchanged();
    expect(await remember({ id: "zeta" })).toEqual({ error: "unknown_board" });
    same();
  });

  for (const [why, input] of [
    ["a key of another source", { key: "jira:BET" }],
    ["a key with no scope", { key: "linear:" }],
    ["a key with no source", { key: "BET" }],
    ["a relative repo", { repo: "www/app-beta" }],
    ["a repo that does not exist", { repo: "/Users/dev/www/no-such-repo" }],
    ["a repo that is a file", { repo: "~/www/notes.txt" }],
    ["the root folder", { repo: "/" }],
    ["the home folder", { repo: "~/" }],
    ["a repo that is not a string", { repo: 42 }],
  ] as const)
    it(`bad_input for ${why}, nothing written`, async () => {
      const same = unchanged();
      expect(await remember(input)).toEqual({ error: "bad_input" });
      same();
    });
});

describe("pickAccount weighs the 5-hour window too", () => {
  const pick = async (week: Record<string, number>, five: Record<string, number>) =>
    (await boards()).pickAccount(board({ accounts: ["claude-acme", "claude-acme2"] }), (a: string) => week[a] ?? null, (a: string) => five[a] ?? null);

  it("the account with the most room in its tightest limit", async () => {
    expect(await pick({ "claude-acme": 24, "claude-acme2": 40 }, { "claude-acme": 100, "claude-acme2": 10 })).toBe("claude-acme2");
    expect(await pick({ "claude-acme": 24, "claude-acme2": 5 }, { "claude-acme": 0, "claude-acme2": 60 })).toBe("claude-acme");
  });
  it("an account with only its 5 hours full is picked when every other is at its week limit, never one at its week limit", async () => {
    expect(await pick({ "claude-acme": 24, "claude-acme2": 100 }, { "claude-acme": 100, "claude-acme2": 0 })).toBe("claude-acme");
    expect(await pick({ "claude-acme": 100, "claude-acme2": 100 }, {})).toBeNull();
  });
});

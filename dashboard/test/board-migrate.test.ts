// JIDOKA-TASKS B1 · lib/board-migrate.ts: today's per-account configuration becomes boards (RF8, AC1, AC2, AC12). New
// module.
// - `planMigration(input): MigrationPlan`, pure. Input `{ accounts: string[] (listAccounts order), settings: unknown
//   (the parsed settings.json), workspaces: Record<account, { linear?: Workspace; shortcut?: Workspace }> (the
//   workspace of each usable token of the account), knownRepos: Record<account, string[]> (the repos of its state
//   files) }`. Output `{ boards: Board[] (the new boards only), tokens: { board, tracker, account }[] (copy that
//   account's token to that board), report }`.
// - `migrateBoards({ headers?, now }): Promise<MigrationReport | { error: "forbidden" | "invalid_settings" |
//   "secrets_file" }>` reads the machine, applies the plan (settings.json `boards`, secrets `boards`), and returns
//   `{ created: { id, name, accounts, sources: { tracker, workspace }[] }[], skipped: string[] }`, with no token text.
// Rules: accounts whose token of one tracker has the same workspace urlKey form one board named after the workspace
// (id = slug of its name, a taken id gets -2...), accounts in accounts order, the token of the first account; an
// account with tokens of two trackers gives one board with both sources (its name from the Linear workspace); an
// account with no token but with a clients entry or known repos gets a board named after the account with no source;
// an account with nothing, or already in a board, is skipped. Boards in the order of their first account. Carried over:
// autoIntake (any), maxParallel (highest, default 3), onPrOpen (the first account's saved skill, else the legacy
// per-repo skill when every legacy value of the board's repos is the same, else null), defaultRepos (saved repos of
// its accounts, then known repos, normalized, unique, in order), repos {}.
// The fixture mirrors plan A6 with fictional names. Everything lives in a temp folder; every token is fake. The module
// is loaded per test.
import { chmodSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { projectSlug } from "../lib/sources/transcript";
import { snapshot } from "./helpers";
import { realTmp } from "./runner-fixtures";

const migrate = () => import("../lib/board-migrate");

const TOKEN_A = "test-token-aaaaaaaaWXYZ"; // claude-acme, Linear Acme
const TOKEN_B = "test-token-bbbbbbbbQRST"; // claude-acme2, Linear Acme
const TOKEN_C = "test-token-ccccccccMNOP"; // claude-beta, Linear Beta
const TOKEN_D = "test-token-ddddddddJKLM"; // claude-gama, Shortcut Gama
const TOKENS = [TOKEN_A, TOKEN_B, TOKEN_C, TOKEN_D];
const ACME = { name: "Acme", urlKey: "acme" };
const BETA = { name: "Beta", urlKey: "beta" };
const GAMA = { name: "Gama", urlKey: "gama" };
const ACCOUNTS = ["claude", "claude-acme", "claude-acme2", "claude-beta", "claude-gama", "claude-zeta"];
const LOCAL = { host: "127.0.0.1:4400" };
const NOW = new Date("2026-12-08T15:00:00.000Z");

const holds5 = (s: string, token: string) => Array.from({ length: token.length - 4 }, (_, i) => token.slice(i, i + 5)).some((w) => s.includes(w));

// ---------- pure: planMigration ----------

// Paths of the pure tests (HOME is /Users/dev).
const P = { alfa: "/Users/dev/www/app-alfa", beta: "/Users/dev/www/app-beta", gama: "/Users/dev/www/app-gama", mail: "/Users/dev/www/mail-service" };
const settingsOf = (over: Record<string, unknown> = {}) => ({
  schema: 2,
  clients: {
    "claude-acme": { repos: [P.alfa], maxParallel: 2, autoIntake: false, onPrOpen: { skill: "pr-babysit" } },
    "claude-acme2": { maxParallel: 4, autoIntake: true, onPrOpen: { skill: "pr-babysit" } },
    "claude-beta": { repos: [P.beta] },
  },
  repos: { "app-alfa": { onPrOpen: { skill: null } }, "app-beta": { onPrOpen: { skill: "acme-release-notes" } } },
  ...over,
});
const INPUT = (over: Record<string, unknown> = {}) => ({
  accounts: ACCOUNTS,
  settings: settingsOf(),
  workspaces: { "claude-acme": { linear: ACME }, "claude-acme2": { linear: ACME }, "claude-beta": { linear: BETA }, "claude-gama": { shortcut: GAMA } },
  knownRepos: { claude: [P.mail], "claude-gama": [P.gama] },
  ...over,
});
const B = (id: string, name: string, accounts: string[], over: Record<string, unknown> = {}) => ({
  id,
  name,
  accounts,
  autoIntake: false,
  maxParallel: 3,
  onPrOpen: null,
  repos: {},
  defaultRepos: [],
  ...over,
});
const EXPECTED_BOARDS = (p: typeof P) => [
  B("claude", "claude", ["claude"], { defaultRepos: [p.mail] }),
  B("acme", "Acme", ["claude-acme", "claude-acme2"], { autoIntake: true, maxParallel: 4, onPrOpen: "pr-babysit", defaultRepos: [p.alfa] }),
  B("beta", "Beta", ["claude-beta"], { onPrOpen: "acme-release-notes", defaultRepos: [p.beta] }),
  B("gama", "Gama", ["claude-gama"], { defaultRepos: [p.gama] }),
];
const EXPECTED_REPORT = () => ({
  created: [
    { id: "claude", name: "claude", accounts: ["claude"], sources: [] },
    { id: "acme", name: "Acme", accounts: ["claude-acme", "claude-acme2"], sources: [{ tracker: "linear", workspace: "Acme" }] },
    { id: "beta", name: "Beta", accounts: ["claude-beta"], sources: [{ tracker: "linear", workspace: "Beta" }] },
    { id: "gama", name: "Gama", accounts: ["claude-gama"], sources: [{ tracker: "shortcut", workspace: "Gama" }] },
  ],
  skipped: ["claude-zeta"],
});
// The settings.json entry of a Board.
const entryOf = (b: ReturnType<typeof B>) => {
  const entry: Record<string, unknown> = { ...b, onPrOpen: { skill: b.onPrOpen } };
  delete entry.id;
  return entry;
};
const plan = async (input: unknown) => (await migrate()).planMigration(input as never);

describe("planMigration (pure)", () => {
  beforeEach(() => vi.stubEnv("HOME", "/Users/dev"));
  afterEach(() => vi.unstubAllEnvs());

  it("AC1 AC2: the plan A6 fixture: boards acme (2 accounts), beta, gama and claude (no source); claude-zeta skipped", async () => {
    expect(await plan(INPUT())).toEqual({
      boards: EXPECTED_BOARDS(P),
      tokens: [
        { board: "acme", tracker: "linear", account: "claude-acme" },
        { board: "beta", tracker: "linear", account: "claude-beta" },
        { board: "gama", tracker: "shortcut", account: "claude-gama" },
      ],
      report: EXPECTED_REPORT(),
    });
  });

  it("AC1: pure: the same input gives the same plan, and the input is not changed", async () => {
    const input = INPUT();
    const copy = JSON.parse(JSON.stringify(input));
    expect(await plan(input)).toEqual(await plan(INPUT()));
    expect(input).toEqual(copy);
  });

  it("AC1: run again on the result: nothing to create, every account skipped", async () => {
    const boards = Object.fromEntries(EXPECTED_BOARDS(P).map((b) => [b.id, entryOf(b)]));
    expect(await plan(INPUT({ settings: settingsOf({ boards }) }))).toEqual({ boards: [], tokens: [], report: { created: [], skipped: ACCOUNTS } });
  });

  it("an account already in a board (made by hand) is skipped; the plan holds only new boards", async () => {
    const lab = { name: "Lab", accounts: ["claude-gama"], autoIntake: true, maxParallel: 1, onPrOpen: { skill: null }, repos: {}, defaultRepos: [] };
    const out = await plan(INPUT({ settings: settingsOf({ boards: { lab } }) }));
    expect(out.boards.map((b: { id: string }) => b.id)).toEqual(["claude", "acme", "beta"]);
    expect(out.tokens.some((t: { account: string }) => t.account === "claude-gama")).toBe(false);
    expect(out.report.skipped).toEqual(["claude-gama", "claude-zeta"]);
  });

  it("a new board never takes the id of an existing board: -2", async () => {
    const hand = { name: "Beta", accounts: ["claude-zeta"], autoIntake: false, maxParallel: 3, onPrOpen: { skill: null }, repos: {}, defaultRepos: [] };
    const out = await plan(INPUT({ settings: settingsOf({ boards: { beta: hand } }) }));
    expect(out.boards.find((b: { accounts: string[] }) => b.accounts.includes("claude-beta"))).toMatchObject({ id: "beta-2", name: "Beta" });
    expect(out.tokens).toContainEqual({ board: "beta-2", tracker: "linear", account: "claude-beta" });
  });

  it("AC2: two accounts with tokens of one workspace: one board, the token of the first account in accounts order", async () => {
    const out = await plan({ accounts: ["claude-acme", "claude-acme2"], settings: {}, workspaces: { "claude-acme2": { linear: ACME }, "claude-acme": { linear: ACME } }, knownRepos: {} });
    expect(out.boards).toEqual([B("acme", "Acme", ["claude-acme", "claude-acme2"])]);
    expect(out.tokens).toEqual([{ board: "acme", tracker: "linear", account: "claude-acme" }]);
  });

  it("one account with tokens of both trackers: one board with both sources, named after the Linear workspace", async () => {
    const shop = { name: "Gama Shop", urlKey: "gama-shop" };
    const out = await plan({ accounts: ["claude-gama"], settings: {}, workspaces: { "claude-gama": { shortcut: shop, linear: GAMA } }, knownRepos: {} });
    expect(out.boards).toEqual([B("gama", "Gama", ["claude-gama"])]);
    expect(out.tokens).toEqual([
      { board: "gama", tracker: "linear", account: "claude-gama" },
      { board: "gama", tracker: "shortcut", account: "claude-gama" },
    ]);
    expect(out.report.created[0].sources).toEqual([
      { tracker: "linear", workspace: "Gama" },
      { tracker: "shortcut", workspace: "Gama Shop" },
    ]);
  });

  it("Linear X on one account and Shortcut Y on another are two boards, even with the same urlKey", async () => {
    const out = await plan({
      accounts: ["claude-acme", "claude-gama"],
      settings: {},
      workspaces: { "claude-acme": { linear: ACME }, "claude-gama": { shortcut: ACME } },
      knownRepos: {},
    });
    expect(out.boards).toEqual([B("acme", "Acme", ["claude-acme"]), B("acme-2", "Acme", ["claude-gama"])]);
    expect(out.tokens).toEqual([
      { board: "acme", tracker: "linear", account: "claude-acme" },
      { board: "acme-2", tracker: "shortcut", account: "claude-gama" },
    ]);
  });

  it("a shared workspace of one tracker joins the accounts even when one of them has another tracker too", async () => {
    const out = await plan({
      accounts: ["claude-acme", "claude-acme2"],
      settings: {},
      workspaces: { "claude-acme": { linear: ACME, shortcut: GAMA }, "claude-acme2": { shortcut: GAMA } },
      knownRepos: {},
    });
    expect(out.boards).toEqual([B("acme", "Acme", ["claude-acme", "claude-acme2"])]);
    expect(out.tokens).toEqual([
      { board: "acme", tracker: "linear", account: "claude-acme" },
      { board: "acme", tracker: "shortcut", account: "claude-acme" },
    ]);
  });

  it("an account with no token but a clients entry gets a board named after it, with no source", async () => {
    const out = await plan({ accounts: ["claude-zeta"], settings: { clients: { "claude-zeta": { autoIntake: true, maxParallel: 5 } } }, workspaces: {}, knownRepos: {} });
    expect(out).toEqual({
      boards: [B("claude-zeta", "claude-zeta", ["claude-zeta"], { autoIntake: true, maxParallel: 5 })],
      tokens: [],
      report: { created: [{ id: "claude-zeta", name: "claude-zeta", accounts: ["claude-zeta"], sources: [] }], skipped: [] },
    });
  });

  it("an account with nothing (no token, no clients entry, no known repo) is not migrated", async () => {
    expect(await plan({ accounts: ["claude-zeta"], settings: {}, workspaces: {}, knownRepos: { "claude-zeta": [] } })).toEqual({
      boards: [],
      tokens: [],
      report: { created: [], skipped: ["claude-zeta"] },
    });
  });

  it("autoIntake: true when any account had it; maxParallel: the highest", async () => {
    const out = await plan({
      accounts: ["claude-acme", "claude-acme2"],
      settings: { clients: { "claude-acme": { autoIntake: true, maxParallel: 2 }, "claude-acme2": { autoIntake: false, maxParallel: 6 } } },
      workspaces: { "claude-acme": { linear: ACME }, "claude-acme2": { linear: ACME } },
      knownRepos: {},
    });
    expect(out.boards[0]).toMatchObject({ autoIntake: true, maxParallel: 6 });
  });

  it("defaultRepos: saved repos of its accounts, then known repos, normalized and unique, in order", async () => {
    const out = await plan({
      accounts: ["claude-acme", "claude-acme2"],
      settings: { clients: { "claude-acme": { repos: [P.alfa] }, "claude-acme2": { repos: ["~/www/app-gama", `${P.alfa}/`] } } },
      workspaces: { "claude-acme": { linear: ACME }, "claude-acme2": { linear: ACME } },
      knownRepos: { "claude-acme": [P.beta, P.alfa], "claude-acme2": [P.mail] },
    });
    expect(out.boards[0].defaultRepos).toEqual([P.alfa, P.gama, P.beta, P.mail]);
  });

  describe("onPrOpen", () => {
    const two = (clients: Record<string, unknown>, repos: Record<string, unknown> = {}, known: Record<string, string[]> = {}) =>
      plan({
        accounts: ["claude-acme", "claude-acme2"],
        settings: { clients, repos },
        workspaces: { "claude-acme": { linear: ACME }, "claude-acme2": { linear: ACME } },
        knownRepos: known,
      }).then((o) => o.boards[0].onPrOpen);

    it("the first account's saved skill wins over the second's", async () => {
      expect(await two({ "claude-acme": { onPrOpen: { skill: "pr-babysit" } }, "claude-acme2": { onPrOpen: { skill: "acme-release-notes" } } })).toBe("pr-babysit");
    });

    it("a saved skill wins over the legacy per-repo skill", async () => {
      expect(await two({ "claude-acme": { repos: [P.alfa], onPrOpen: { skill: "pr-babysit" } } }, { "app-alfa": { onPrOpen: { skill: "acme-release-notes" } } })).toBe("pr-babysit");
    });

    it("no saved skill: the legacy skill when every legacy value of the board's repos is the same", async () => {
      expect(
        await two(
          { "claude-acme": { repos: [P.alfa] } },
          { "app-alfa": { onPrOpen: { skill: "acme-release-notes" } }, "app-beta": { onPrOpen: { skill: "acme-release-notes" } }, "app-gama": { onPrOpen: { skill: "pr-babysit" } } },
          { "claude-acme2": [P.beta] },
        ),
      ).toBe("acme-release-notes");
    });

    it("no saved skill and legacy values that differ: null", async () => {
      expect(
        await two(
          { "claude-acme": { repos: [P.alfa] } },
          { "app-alfa": { onPrOpen: { skill: "acme-release-notes" } }, "app-beta": { onPrOpen: { skill: "pr-babysit" } } },
          { "claude-acme2": [P.beta] },
        ),
      ).toBeNull();
    });

    it("no saved skill and no legacy value: null", async () => {
      expect(await two({ "claude-acme": { repos: [P.alfa] } })).toBeNull();
    });
  });
});

// ---------- migrateBoards ----------

let root: string;
let home: string;
let W: string;
let settingsPath: string;
let secretsPath: string;
let R: typeof P;

const SECRETS = () => ({
  linear: { "claude-acme": TOKEN_A, "claude-acme2": TOKEN_B, "claude-beta": TOKEN_C },
  linearWorkspace: { "claude-acme": ACME, "claude-acme2": ACME, "claude-beta": BETA },
  shortcut: { "claude-gama": TOKEN_D },
  shortcutWorkspace: { "claude-gama": GAMA },
});
const SETTINGS = () => ({
  schema: 2,
  clients: {
    "claude-acme": { repos: [R.alfa], maxParallel: 2, autoIntake: false, onPrOpen: { skill: "pr-babysit" } },
    "claude-acme2": { maxParallel: 4, autoIntake: true, onPrOpen: { skill: "pr-babysit" } },
    "claude-beta": { repos: [R.beta] },
  },
  repos: { "app-alfa": { onPrOpen: { skill: null } }, "app-beta": { onPrOpen: { skill: "acme-release-notes" } } },
});
function writeSettings(v: unknown) {
  writeFileSync(settingsPath, typeof v === "string" ? v : `${JSON.stringify(v, null, 2)}\n`);
}
function writeSecrets(v: unknown, m = 0o600) {
  mkdirSync(join(secretsPath, ".."), { recursive: true, mode: 0o700 });
  writeFileSync(secretsPath, typeof v === "string" ? v : `${JSON.stringify(v, null, 2)}\n`);
  chmodSync(secretsPath, m);
}
const text = (p: string) => readFileSync(p, "utf8");
const json = (p: string) => JSON.parse(text(p));
const secretsDir = () => join(secretsPath, "..");
const unchanged = () => {
  const before = { wf: snapshot(W), secrets: existsSync(secretsDir()) ? snapshot(secretsDir()) : {} };
  return () => {
    expect(snapshot(W)).toEqual(before.wf);
    expect(existsSync(secretsDir()) ? snapshot(secretsDir()) : {}).toEqual(before.secrets);
  };
};
const backups = (dir: string, base: string) => readdirSync(dir).filter((f) => f.startsWith(`${base}.bak-`));

describe("migrateBoards", () => {
  beforeEach(() => {
    root = realTmp("jidoka-board-migrate-");
    home = join(root, "home");
    W = join(root, "workflows");
    settingsPath = join(W, "settings.json");
    secretsPath = join(root, "secrets", "secrets.json");
    R = { alfa: join(home, "www", "app-alfa"), beta: join(home, "www", "app-beta"), gama: join(home, "www", "app-gama"), mail: join(home, "www", "mail-service") };
    for (const d of [...Object.values(R), W]) mkdirSync(d, { recursive: true });
    const homes = ACCOUNTS.map((n) => join(home, `.${n}`));
    for (const h of homes) mkdirSync(join(h, "projects"), { recursive: true });
    // Known repos: the transcripts give mail-service to claude and app-gama to claude-gama.
    for (const [account, repo] of [
      ["claude", R.mail],
      ["claude-gama", R.gama],
    ]) {
      mkdirSync(join(home, `.${account}`, "projects", projectSlug(repo)), { recursive: true });
      writeFileSync(join(home, `.${account}`, "projects", projectSlug(repo), "s1.jsonl"), "{}\n");
    }
    for (const [ticket, repo] of [
      ["ACM-9001", R.gama],
      ["ACM-9002", R.mail],
    ]) {
      mkdirSync(join(W, ticket), { recursive: true });
      writeFileSync(join(W, ticket, "state.md"), `---\nticket: ${ticket}\nkind: work_order\nshape: single\nrepo: ${repo}\nstatus: running\n---\n\n## Log\n`);
    }
    for (const skill of ["pr-babysit", "acme-release-notes"]) {
      mkdirSync(join(root, "skills", skill), { recursive: true });
      writeFileSync(join(root, "skills", skill, "SKILL.md"), `---\nname: ${skill}\ndescription: A skill.\n---\n`);
    }
    writeSettings(SETTINGS());
    writeSecrets(SECRETS());

    vi.stubEnv("HOME", home);
    vi.stubEnv("JIDOKA_WORKFLOWS", W);
    vi.stubEnv("JIDOKA_CLAUDE_HOMES", homes.join(","));
    vi.stubEnv("JIDOKA_SKILLS_DIR", join(root, "skills"));
    vi.stubEnv("JIDOKA_SECRETS", secretsPath);
    vi.stubEnv("JIDOKA_DASHBOARD_OWNER", "dev@example.com");
  });
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
    rmSync(root, { recursive: true, force: true });
  });

  it("AC1 AC2: writes one board per workspace plus the no-source board, and returns the report", async () => {
    const report = await (await migrate()).migrateBoards({ now: NOW });
    expect(report).toEqual(EXPECTED_REPORT());

    const s = json(settingsPath);
    expect(s.boards).toEqual(Object.fromEntries(EXPECTED_BOARDS(R).map((b) => [b.id, entryOf(b)])));
  });

  it("AC1: the board tokens are the first account's, with their workspace, in the 0600 secrets file", async () => {
    await (await migrate()).migrateBoards({ now: NOW });

    expect(json(secretsPath).boards).toEqual({
      acme: { linear: { token: TOKEN_A, workspace: ACME } },
      beta: { linear: { token: TOKEN_C, workspace: BETA } },
      gama: { shortcut: { token: TOKEN_D, workspace: GAMA } },
    });
    expect(statSync(secretsPath).mode & 0o777).toBe(0o600);
  });

  it("AC1: nothing is deleted: clients, repos, schema and every per-account token map stay as they were", async () => {
    await (await migrate()).migrateBoards({ now: NOW });

    const s = json(settingsPath);
    const before = SETTINGS();
    expect({ schema: s.schema, clients: s.clients, repos: s.repos }).toEqual(before);
    const perAccount = json(secretsPath);
    delete perAccount.boards;
    expect(perAccount).toEqual(SECRETS());
  });

  it("AC1: backs up settings.json and the secrets file next to them before the first write, the secrets copy 0600", async () => {
    const settingsBefore = text(settingsPath);
    const secretsBefore = text(secretsPath);
    await (await migrate()).migrateBoards({ now: NOW });

    const [sb] = backups(W, "settings.json");
    expect(backups(W, "settings.json")).toHaveLength(1);
    expect(sb).toMatch(/^settings\.json\.bak-2026-12-08/);
    expect(text(join(W, sb))).toBe(settingsBefore);

    const [kb] = backups(secretsDir(), "secrets.json");
    expect(backups(secretsDir(), "secrets.json")).toHaveLength(1);
    expect(kb).toMatch(/^secrets\.json\.bak-2026-12-08/);
    expect(text(join(secretsDir(), kb))).toBe(secretsBefore);
    expect(statSync(join(secretsDir(), kb)).mode & 0o777).toBe(0o600);
  });

  it("AC1: a second run changes nothing: the same bytes, no new backup, every account skipped", async () => {
    const m = await migrate();
    await m.migrateBoards({ now: NOW });
    const same = unchanged();

    expect(await m.migrateBoards({ now: new Date("2026-12-09T15:00:00.000Z") })).toEqual({ created: [], skipped: ACCOUNTS });
    same();
  });

  it("boards made by hand are kept, and their accounts are skipped", async () => {
    const lab = { name: "Lab", accounts: ["claude-gama"], autoIntake: true, maxParallel: 1, onPrOpen: { skill: null }, repos: { "shortcut:12": R.gama }, defaultRepos: [], note: "keep" };
    writeSettings({ ...SETTINGS(), boards: { lab } });
    writeSecrets({ ...SECRETS(), boards: { lab: { shortcut: { token: TOKEN_D, workspace: GAMA } } } });

    const report = await (await migrate()).migrateBoards({ now: NOW });
    expect((report as { skipped: string[] }).skipped).toEqual(["claude-gama", "claude-zeta"]);
    expect(json(settingsPath).boards.lab).toEqual(lab);
    expect(Object.keys(json(settingsPath).boards).sort()).toEqual(["acme", "beta", "claude", "lab"]);
    expect(json(secretsPath).boards.lab).toEqual({ shortcut: { token: TOKEN_D, workspace: GAMA } });
  });

  it("nothing to migrate: no write and no backup", async () => {
    rmSync(join(W, "ACM-9001"), { recursive: true });
    rmSync(join(W, "ACM-9002"), { recursive: true });
    writeSettings({ schema: 2 });
    rmSync(secretsPath);
    const same = unchanged();

    expect(await (await migrate()).migrateBoards({ now: NOW })).toEqual({ created: [], skipped: ACCOUNTS });
    same();
  });

  it("with request headers, only the owner may run it", async () => {
    const m = await migrate();
    const same = unchanged();
    expect(await m.migrateBoards({ now: NOW, headers: { host: "dashboard-host.tail00000.ts.net" } })).toEqual({ error: "forbidden" });
    expect(await m.migrateBoards({ now: NOW, headers: { "tailscale-user-login": "someone@example.com", host: "dashboard-host.tail00000.ts.net" } })).toEqual({ error: "forbidden" });
    same();
    expect(await m.migrateBoards({ now: NOW, headers: LOCAL })).toEqual(EXPECTED_REPORT());
  });

  for (const [why, content] of [
    ["not JSON", "{ clients: "],
    ["a JSON array", "[]"],
    ["boards is a string", JSON.stringify({ boards: "acme" })],
    ["clients is a string", JSON.stringify({ clients: "claude-acme" })],
  ])
    it(`a broken settings.json (${why}): invalid_settings, no file changed, no backup`, async () => {
      writeSettings(content);
      const same = unchanged();
      expect(await (await migrate()).migrateBoards({ now: NOW })).toEqual({ error: "invalid_settings" });
      same();
    });

  for (const [why, setup] of [
    ["not JSON", () => writeSecrets(`{ "linear": { "claude-acme": "${TOKEN_A}" `)],
    ["linear is a string", () => writeSecrets({ linear: TOKEN_A })],
    ["readable by others (0644)", () => writeSecrets(SECRETS(), 0o644)],
  ] as const)
    it(`AC12: a secrets file that is ${why}: secrets_file, no file changed, no backup, no token in the answer`, async () => {
      setup();
      const same = unchanged();
      const out = await (await migrate()).migrateBoards({ now: NOW });
      expect(out).toEqual({ error: "secrets_file" });
      for (const t of TOKENS) expect(holds5(JSON.stringify(out), t)).toBe(false);
      same();
    });

  it("AC12: no token in settings.json, its backup or the report, and nothing on the console", async () => {
    const spies = (["log", "info", "warn", "error", "debug", "trace"] as const).map((k) => vi.spyOn(console, k).mockImplementation(() => {}));
    const report = await (await migrate()).migrateBoards({ now: NOW });

    const [sb] = backups(W, "settings.json");
    for (const t of TOKENS) {
      expect(holds5(JSON.stringify(report), t)).toBe(false);
      expect(holds5(text(settingsPath), t)).toBe(false);
      expect(holds5(text(join(W, sb)), t)).toBe(false);
    }
    for (const spy of spies) expect(spy).not.toHaveBeenCalled();
  });
});

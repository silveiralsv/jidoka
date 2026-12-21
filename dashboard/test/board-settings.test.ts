// JIDOKA-TASKS B5 · lib/board-settings.ts (new, server): the Settings page per board and its token flow (RF6, RF7,
// AC10, AC12). Contracts (tdd-ui.md has the full text):
// - `getBoardSettings(deps?: { listTasks?: () => Promise<{ sources: Source[] }>; readLimits?: () => Promise<AccountLimits[]> })
//   -> Promise<{ boards: BoardView[]; freeAccounts: string[]; skills: Skill[] }>`, reads only.
//   BoardView = { id, name, accounts: { name, weekFree: number | null }[], autoIntake, maxParallel, onPrOpen: string |
//   null, sources: SourceView[], defaultRepos: string[], repos: Record<string, string> }, in listBoards order.
//   weekFree = 100 - the week's used percent (null when unknown). SourceView = { tracker, workspace: string | null,
//   last4: string | null, tasks: number | null, problem: "broken" | "permissions" | null }: always two, linear then
//   shortcut; tasks = the count of the listTasks source of that board and tracker, null without one. freeAccounts: the
//   accounts of this machine in no board, in listAccounts order. skills: readSkills(). Never a token: only its last 4.
// - `saveBoardSource({ board, tracker, token, headers }, deps?: { createLinear?, createShortcut? })`: the owner, the
//   board, the tracker and the token's shape first (no tracker call before them); then the tracker says the token's
//   workspace (Linear viewer(), Shortcut member()); a workspace of that tracker another board already holds is
//   `workspace_taken`; else the token is stored with setBoardToken and the result is `{ ok: true, workspace: <name>,
//   last4, tasks }` (tasks = how many myTasks() gives; null when that call fails, which does not fail the save).
//   Errors: forbidden, unknown_board, bad_input, linear_auth, linear_unavailable, shortcut_auth, shortcut_v4_token
//   (a 401 for an `sct_` token), shortcut_unavailable, workspace_taken, secrets_file. Nothing is stored on an error.
// - `removeBoardSource({ board, tracker, headers })` -> `{ ok: true } | { error: forbidden | unknown_board | bad_input
//   | secrets_file }`: that tracker of that board only.
// - `createBoardWithSource({ name, tracker?, token?, accounts, headers }, deps?)` -> `{ ok: true, id, workspace,
//   last4, tasks } | { error }` (AC10): the owner, the name and the accounts first (createBoard's errors, before any
//   tracker call); a tracker without a token or a token without a tracker is bad_input; the token is checked with the
//   tracker BEFORE anything is written; then the board is created (createBoard) and the token stored. A failure after
//   the create removes the board again: nothing is left half made. No token: a board with no source (workspace, last4
//   and tasks null), no tracker call.
// Everything lives in a temp folder; the trackers are fakes; every token is fake.
import { chmodSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { LinearError } from "../lib/linear";
import { ShortcutError } from "../lib/shortcut";
import { snapshot } from "./helpers";
import { realTmp } from "./runner-fixtures";

type Deps = { createLinear?: unknown; createShortcut?: unknown };
type Mod = {
  getBoardSettings: (deps?: unknown) => Promise<{ boards: Record<string, unknown>[]; freeAccounts: string[]; skills: { name: string; description: string }[] }>;
  saveBoardSource: (input: Record<string, unknown>, deps?: Deps) => Promise<Record<string, unknown>>;
  removeBoardSource: (input: Record<string, unknown>) => Promise<Record<string, unknown>>;
  createBoardWithSource: (input: Record<string, unknown>, deps?: Deps) => Promise<Record<string, unknown>>;
};
const mod = async () => (await import("../lib/board-settings")) as unknown as Mod;
const secrets = () => import("../lib/secrets");

const LOCAL = { host: "127.0.0.1:4400" };
const NON_OWNERS: [string, Record<string, string>][] = [
  ["a Tailscale login that is not the owner", { "tailscale-user-login": "someone@example.com", host: "dashboard-host.tail00000.ts.net" }],
  ["another tailscale-* header without a login", { "tailscale-user-name": "Alex", host: "127.0.0.1:4400" }],
  ["a non-local host without Tailscale headers", { host: "dashboard-host.tail00000.ts.net" }],
];
const ACME_TOKEN = "test-token-aaaa1234";
const TOKEN = "test-token-aaaaWXYZ";
const SC_TOKEN = "test-token-aaaaSC77";
const ACCOUNT_TOKEN = "test-token-aaaaACCT";

let root: string;
let home: string;
let W: string;
let settingsFile: string;
let secretsFile: string;

const ACME = { name: "Acme", accounts: ["claude-acme", "claude-acme2"], autoIntake: true, maxParallel: 4, onPrOpen: { skill: "pr-babysit" }, repos: { "linear:ACM": "/Users/dev/www/app-alfa" }, defaultRepos: [] };
const BETA = { name: "Beta", accounts: ["claude-beta"], autoIntake: false, maxParallel: 3, onPrOpen: { skill: null }, repos: {}, defaultRepos: [] };

function writeSecrets(v: unknown) {
  mkdirSync(join(root, "secrets"), { recursive: true, mode: 0o700 });
  writeFileSync(secretsFile, typeof v === "string" ? v : JSON.stringify(v), { mode: 0o600 });
  chmodSync(secretsFile, 0o600);
}
const settings = () => JSON.parse(readFileSync(settingsFile, "utf8"));

beforeEach(() => {
  vi.resetModules();
  root = realTmp("board-settings-");
  home = join(root, "home");
  W = join(root, "workflows");
  settingsFile = join(W, "settings.json");
  secretsFile = join(root, "secrets", "secrets.json");
  const homes = ["claude", "claude-acme", "claude-acme2", "claude-beta", "claude-gama"].map((n) => join(home, `.${n}`));
  for (const h of homes) mkdirSync(join(h, "projects"), { recursive: true });
  for (const skill of ["pr-babysit", "acme-release-notes"]) {
    mkdirSync(join(root, "skills", skill), { recursive: true });
    writeFileSync(join(root, "skills", skill, "SKILL.md"), `---\nname: ${skill}\ndescription: A skill named ${skill}.\n---\n`);
  }
  mkdirSync(W, { recursive: true });
  writeFileSync(settingsFile, `${JSON.stringify({ clients: { "claude-acme": { repos: [] } }, boards: { beta: BETA, acme: ACME } }, null, 2)}\n`);
  writeSecrets({
    linear: { "claude-acme": ACCOUNT_TOKEN },
    linearWorkspace: { "claude-acme": { name: "Acme", urlKey: "acme" } },
    boards: { acme: { linear: { token: ACME_TOKEN, workspace: { name: "Acme", urlKey: "acme" } } } },
  });
  vi.stubEnv("HOME", home);
  vi.stubEnv("JIDOKA_WORKFLOWS", W);
  vi.stubEnv("JIDOKA_CLAUDE_HOMES", homes.join(","));
  vi.stubEnv("JIDOKA_SKILLS_DIR", join(root, "skills"));
  vi.stubEnv("JIDOKA_SECRETS", secretsFile);
  vi.stubEnv("JIDOKA_DASHBOARD_OWNER", "dev@example.com");
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
  if (existsSync(join(root, "ro"))) chmodSync(join(root, "ro"), 0o700);
  rmSync(root, { recursive: true, force: true });
});

// A fake tracker: viewer() / member() give `workspace` (or throw it), myTasks() gives `tasks` items (or throws).
function trackers(o: { workspace?: { name: string; urlKey: string } | Error; tasks?: number | Error } = {}) {
  const workspace = o.workspace ?? { name: "Beta", urlKey: "beta" };
  const tasks = o.tasks ?? 3;
  const order: string[] = [];
  const who = vi.fn(async () => {
    order.push(`check ${JSON.stringify(settings().boards ? Object.keys(settings().boards).sort() : [])}`);
    if (workspace instanceof Error) throw workspace;
    return { id: "u1", name: "Alex", email: "dev@example.com", workspace };
  });
  const myTasks = vi.fn(async () => {
    if (tasks instanceof Error) throw tasks;
    return Array.from({ length: tasks }, (_, i) => ({ identifier: `BET-${i + 1}` }));
  });
  const createLinear = vi.fn((x: { token: string }) => (void x, { viewer: who, myTasks }));
  const createShortcut = vi.fn((x: { token: string }) => (void x, { member: who, myTasks }));
  return { deps: { createLinear, createShortcut }, who, myTasks, order, createLinear, createShortcut };
}
// Whether any 5-character piece of `token` is in `v`.
const holds = (v: unknown, token: string) => {
  const s = typeof v === "string" ? v : JSON.stringify(v);
  for (let i = 0; i + 5 <= token.length; i++) if (s.includes(token.slice(i, i + 5))) return true;
  return false;
};

// ---------- getBoardSettings ----------

describe("RF6 / RF7: getBoardSettings", () => {
  const deps = () => ({
    listTasks: vi.fn(async () => ({ sources: [{ id: "linear:acme", tracker: "linear", workspace: "Acme", board: "acme", count: 7 }] })),
    readLimits: vi.fn(async () => [{ account: "claude-acme", week: { used: 61, resetsAt: null }, fiveHour: null, at: null, stale: false }]),
  });

  it("each board as the Settings page shows it, in listBoards order, with its accounts' weekly limit left and both sources", async () => {
    const out = await (await mod()).getBoardSettings(deps());
    expect(out.boards).toEqual([
      {
        id: "acme",
        name: "Acme",
        accounts: [
          { name: "claude-acme", weekFree: 39 },
          { name: "claude-acme2", weekFree: null },
        ],
        autoIntake: true,
        accountFailover: true,
        moveBoard: false, // board lifecycle: off until settings.json has `moveBoard`
        maxParallel: 4,
        onPrOpen: "pr-babysit",
        sources: [
          { tracker: "linear", workspace: "Acme", last4: "1234", tasks: 7, problem: null },
          { tracker: "shortcut", workspace: null, last4: null, tasks: null, problem: null },
        ],
        defaultRepos: [],
        repos: { "linear:ACM": "/Users/dev/www/app-alfa" },
        orgs: [], // board-org-alarms AC8: an old board has no orgs, no home and no repos found
        home: null,
        found: [],
      },
      {
        id: "beta",
        name: "Beta",
        accounts: [{ name: "claude-beta", weekFree: null }],
        autoIntake: false,
        accountFailover: true,
        moveBoard: false,
        maxParallel: 3,
        onPrOpen: null,
        sources: [
          { tracker: "linear", workspace: null, last4: null, tasks: null, problem: null },
          { tracker: "shortcut", workspace: null, last4: null, tasks: null, problem: null },
        ],
        defaultRepos: [],
        repos: {},
        orgs: [],
        home: null,
        found: [],
      },
    ]);
  });

  it("freeAccounts: the accounts of this machine in no board, in listAccounts order; skills: the installed ones", async () => {
    const out = await (await mod()).getBoardSettings(deps());
    expect(out.freeAccounts).toEqual(["claude", "claude-gama"]);
    expect(out.skills.map((s) => s.name)).toEqual(["acme-release-notes", "pr-babysit"]);
  });

  it("AC12: no token text anywhere: only the last 4 characters", async () => {
    const out = await (await mod()).getBoardSettings(deps());
    expect(holds(out, ACME_TOKEN)).toBe(false);
    expect(holds(out, ACCOUNT_TOKEN)).toBe(false);
  });

  it("a secrets file others can read: the source's problem is permissions, no workspace or last 4", async () => {
    chmodSync(secretsFile, 0o644);
    const acme = (await (await mod()).getBoardSettings(deps())).boards[0] as { sources: unknown[] };
    expect(acme.sources[0]).toEqual({ tracker: "linear", workspace: null, last4: null, tasks: 7, problem: "permissions" });
  });

  it("reads only: no file changes", async () => {
    const before = snapshot(root);
    await (await mod()).getBoardSettings(deps());
    expect(snapshot(root)).toEqual(before);
  });
});

// ---------- saveBoardSource ----------

describe("RF7 / AC10: saveBoardSource", () => {
  const save = async (i: Record<string, unknown>, t = trackers()) => (await mod()).saveBoardSource({ board: "beta", tracker: "linear", token: TOKEN, headers: LOCAL, ...i }, t.deps);

  for (const [name, headers] of NON_OWNERS)
    it(`forbidden for ${name}, before the tracker call; nothing written`, async () => {
      const t = trackers();
      const before = snapshot(root);
      expect(await save({ headers }, t)).toEqual({ error: "forbidden" });
      expect(t.createLinear).not.toHaveBeenCalled();
      expect(snapshot(root)).toEqual(before);
    });

  it("unknown_board and bad_input (tracker, token shape) before the tracker call", async () => {
    const t = trackers();
    expect(await save({ board: "gama" }, t)).toEqual({ error: "unknown_board" });
    expect(await save({ tracker: "jira" }, t)).toEqual({ error: "bad_input" });
    for (const token of ["", "   ", "test token", "x".repeat(513), 42]) expect(await save({ token }, t), String(token).slice(0, 12)).toEqual({ error: "bad_input" });
    expect(t.createLinear).not.toHaveBeenCalled();
    expect(t.createShortcut).not.toHaveBeenCalled();
  });

  it("AC10: Linear: validates with viewer() first, stores the trimmed token with its workspace, returns the workspace, the last 4 and the task count", async () => {
    const t = trackers();
    const out = await save({ token: `  ${TOKEN}  ` }, t);
    expect(out).toEqual({ ok: true, workspace: "Beta", last4: "WXYZ", tasks: 3 });
    expect(t.createLinear.mock.calls.map((c) => c[0].token)).toEqual([TOKEN]);
    expect(t.who).toHaveBeenCalledTimes(1);
    const s = await secrets();
    expect(await s.boardToken("beta", "linear")).toBe(TOKEN);
    expect(await s.boardWorkspace("beta", "linear")).toEqual({ name: "Beta", urlKey: "beta" });
  });

  it("Shortcut: validates with member(), stores under the board's shortcut entry", async () => {
    const t = trackers({ workspace: { name: "Gama", urlKey: "gama" }, tasks: 2 });
    expect(await save({ tracker: "shortcut", token: SC_TOKEN }, t)).toEqual({ ok: true, workspace: "Gama", last4: "SC77", tasks: 2 });
    expect(t.createShortcut).toHaveBeenCalledTimes(1);
    const s = await secrets();
    expect(await s.boardToken("beta", "shortcut")).toBe(SC_TOKEN);
    expect(await s.boardToken("beta", "linear")).toBeNull();
  });

  it("the task count failing does not fail the save: tasks null, the token stored", async () => {
    const t = trackers({ tasks: new LinearError("network", "Linear request failed: fetch failed") });
    expect(await save({}, t)).toEqual({ ok: true, workspace: "Beta", last4: "WXYZ", tasks: null });
    expect(await (await secrets()).boardToken("beta", "linear")).toBe(TOKEN);
  });

  it("workspace_taken: another board holds that workspace of that tracker; nothing stored, the other board's token stays", async () => {
    const t = trackers({ workspace: { name: "Acme", urlKey: "acme" } });
    expect(await save({}, t)).toEqual({ error: "workspace_taken" });
    const s = await secrets();
    expect(await s.boardToken("beta", "linear")).toBeNull();
    expect(await s.boardToken("acme", "linear")).toBe(ACME_TOKEN);
  });

  it("the same board may take a new token of its own workspace: it replaces the old one", async () => {
    const t = trackers({ workspace: { name: "Acme", urlKey: "acme" } });
    expect(await save({ board: "acme" }, t)).toEqual({ ok: true, workspace: "Acme", last4: "WXYZ", tasks: 3 });
    expect(await (await secrets()).boardToken("acme", "linear")).toBe(TOKEN);
  });

  it("a Shortcut workspace with the urlKey of another board's Linear workspace is not taken (one workspace per tracker)", async () => {
    const t = trackers({ workspace: { name: "Acme", urlKey: "acme" } });
    expect(await save({ tracker: "shortcut", token: SC_TOKEN }, t)).toMatchObject({ ok: true, workspace: "Acme" });
  });

  it.each([
    ["linear", new LinearError("auth", "Linear: Authentication required"), "linear_auth", TOKEN],
    ["linear", new LinearError("network", "Linear request failed: fetch failed"), "linear_unavailable", TOKEN],
    ["linear", new LinearError("rate_limited", "Linear: Rate limit exceeded", 30), "linear_unavailable", TOKEN],
    ["shortcut", new ShortcutError("auth", "Shortcut: Unauthorized"), "shortcut_auth", SC_TOKEN],
    ["shortcut", new ShortcutError("auth", "Shortcut: Unauthorized"), "shortcut_v4_token", "sct_rw_fake-aaaa1111"],
    ["shortcut", new Error("socket hang up"), "shortcut_unavailable", SC_TOKEN],
  ])("%s refusing with %s gives %s; nothing stored, no part of the token in the result", async (tracker, error, code, token) => {
    const before = snapshot(root);
    const out = await save({ tracker, token }, trackers({ workspace: error as Error }));
    expect(out).toEqual({ error: code });
    expect(holds(out, token as string)).toBe(false);
    expect(snapshot(root)).toEqual(before);
  });

  it("secrets_file: a broken secrets file is never overwritten", async () => {
    writeSecrets("{ not json");
    expect(await save({})).toEqual({ error: "secrets_file" });
    expect(readFileSync(secretsFile, "utf8")).toBe("{ not json");
  });

  it("the per-account token maps stay exactly; nothing is logged", async () => {
    const log = vi.spyOn(console, "log").mockImplementation(() => {});
    await save({});
    const file = JSON.parse(readFileSync(secretsFile, "utf8"));
    expect(file.linear).toEqual({ "claude-acme": ACCOUNT_TOKEN });
    expect(file.linearWorkspace).toEqual({ "claude-acme": { name: "Acme", urlKey: "acme" } });
    expect(log).not.toHaveBeenCalled();
  });
});

// ---------- removeBoardSource ----------

describe("RF7: removeBoardSource", () => {
  const remove = async (i: Record<string, unknown> = {}) => (await mod()).removeBoardSource({ board: "acme", tracker: "linear", headers: LOCAL, ...i });

  for (const [name, headers] of NON_OWNERS)
    it(`forbidden for ${name}; the token stays`, async () => {
      expect(await remove({ headers })).toEqual({ error: "forbidden" });
      expect(await (await secrets()).boardToken("acme", "linear")).toBe(ACME_TOKEN);
    });

  it("unknown_board and bad_input", async () => {
    expect(await remove({ board: "gama" })).toEqual({ error: "unknown_board" });
    expect(await remove({ tracker: "jira" })).toEqual({ error: "bad_input" });
  });

  it("removes that tracker of that board only; the per-account maps stay", async () => {
    writeSecrets({
      linear: { "claude-acme": ACCOUNT_TOKEN },
      boards: {
        acme: { linear: { token: ACME_TOKEN, workspace: { name: "Acme", urlKey: "acme" } }, shortcut: { token: SC_TOKEN, workspace: { name: "Acme Stories", urlKey: "acme-stories" } } },
        beta: { linear: { token: TOKEN, workspace: { name: "Beta", urlKey: "beta" } } },
      },
    });
    expect(await remove()).toEqual({ ok: true });
    const s = await secrets();
    expect(await s.boardToken("acme", "linear")).toBeNull();
    expect(await s.boardToken("acme", "shortcut")).toBe(SC_TOKEN);
    expect(await s.boardToken("beta", "linear")).toBe(TOKEN);
    expect(JSON.parse(readFileSync(secretsFile, "utf8")).linear).toEqual({ "claude-acme": ACCOUNT_TOKEN });
  });

  it("secrets_file: a broken file is never overwritten", async () => {
    writeSecrets("{ not json");
    expect(await remove()).toEqual({ error: "secrets_file" });
    expect(readFileSync(secretsFile, "utf8")).toBe("{ not json");
  });
});

// ---------- createBoardWithSource ----------

describe("AC10: createBoardWithSource (Novo board)", () => {
  const create = async (i: Record<string, unknown>, t = trackers({ workspace: { name: "Pessoal", urlKey: "pessoal" }, tasks: 4 })) =>
    (await mod()).createBoardWithSource({ name: "Pessoal", tracker: "linear", token: TOKEN, accounts: ["claude"], headers: LOCAL, ...i }, t.deps);

  for (const [name, headers] of NON_OWNERS)
    it(`forbidden for ${name}, before the tracker call; nothing written`, async () => {
      const t = trackers();
      const before = snapshot(root);
      expect(await create({ headers }, t)).toEqual({ error: "forbidden" });
      expect(t.createLinear).not.toHaveBeenCalled();
      expect(snapshot(root)).toEqual(before);
    });

  it("AC10: validates the token BEFORE anything is written, then creates the board and stores the token", async () => {
    const t = trackers({ workspace: { name: "Pessoal", urlKey: "pessoal" }, tasks: 4 });
    const out = await create({}, t);
    expect(out).toEqual({ ok: true, id: "pessoal", workspace: "Pessoal", last4: "WXYZ", tasks: 4 });
    expect(t.order).toEqual(['check ["acme","beta"]']);
    expect(settings().boards.pessoal).toEqual({ name: "Pessoal", accounts: ["claude"], autoIntake: false, maxParallel: 3, onPrOpen: { skill: null }, repos: {}, defaultRepos: [] });
    const s = await secrets();
    expect(await s.boardToken("pessoal", "linear")).toBe(TOKEN);
    expect(await s.boardWorkspace("pessoal", "linear")).toEqual({ name: "Pessoal", urlKey: "pessoal" });
  });

  it("AC10: a Shortcut token goes the same way", async () => {
    const t = trackers({ workspace: { name: "Gama", urlKey: "gama" }, tasks: 1 });
    expect(await create({ name: "Gama", tracker: "shortcut", token: SC_TOKEN, accounts: ["claude-gama"] }, t)).toEqual({ ok: true, id: "gama", workspace: "Gama", last4: "SC77", tasks: 1 });
    expect(await (await secrets()).boardToken("gama", "shortcut")).toBe(SC_TOKEN);
  });

  it("AC10: a token the tracker refuses creates nothing: settings.json and the secrets file stay byte-identical", async () => {
    const before = snapshot(root);
    const out = await create({}, trackers({ workspace: new LinearError("auth", "Linear: Authentication required") }));
    expect(out).toEqual({ error: "linear_auth" });
    expect(snapshot(root)).toEqual(before);
  });

  it("AC10: workspace_taken: the workspace is another board's; nothing created", async () => {
    const before = snapshot(root);
    expect(await create({}, trackers({ workspace: { name: "Acme", urlKey: "acme" } }))).toEqual({ error: "workspace_taken" });
    expect(snapshot(root)).toEqual(before);
  });

  it("the name and the accounts are checked before the tracker call: bad_input, unknown_account, account_taken", async () => {
    const t = trackers();
    expect(await create({ name: "  " }, t)).toEqual({ error: "bad_input" });
    expect(await create({ accounts: [] }, t)).toEqual({ error: "bad_input" });
    expect(await create({ accounts: ["claude-zeta"] }, t)).toEqual({ error: "unknown_account" });
    expect(await create({ accounts: ["claude-beta"] }, t)).toEqual({ error: "account_taken" });
    expect(t.createLinear).not.toHaveBeenCalled();
  });

  it("a tracker without a token, a token without a tracker, or an unknown tracker: bad_input, no tracker call", async () => {
    const t = trackers();
    expect(await create({ token: undefined }, t)).toEqual({ error: "bad_input" });
    expect(await create({ tracker: undefined }, t)).toEqual({ error: "bad_input" });
    expect(await create({ tracker: "jira" }, t)).toEqual({ error: "bad_input" });
    expect(t.createLinear).not.toHaveBeenCalled();
    expect(settings().boards.pessoal).toBeUndefined();
  });

  it("no token at all: a board with no source, no tracker call", async () => {
    const t = trackers();
    expect(await create({ tracker: undefined, token: undefined }, t)).toEqual({ ok: true, id: "pessoal", workspace: null, last4: null, tasks: null });
    expect(t.createLinear).not.toHaveBeenCalled();
    expect(settings().boards.pessoal.accounts).toEqual(["claude"]);
  });

  it("AC10: the token cannot be stored after the create: the board is removed again (nothing half made), secrets_file", async () => {
    const ro = join(root, "ro");
    mkdirSync(ro, { recursive: true });
    chmodSync(ro, 0o500);
    vi.stubEnv("JIDOKA_SECRETS", join(ro, "secrets.json"));
    const before = readFileSync(settingsFile, "utf8");
    expect(await create({})).toEqual({ error: "secrets_file" });
    expect(settings().boards.pessoal).toBeUndefined();
    expect(Object.keys(settings().boards).sort()).toEqual(["acme", "beta"]);
    expect(JSON.parse(readFileSync(settingsFile, "utf8"))).toEqual(JSON.parse(before));
  });

  it("AC12: the token is never in the result or in settings.json", async () => {
    const out = await create({});
    expect(holds(out, TOKEN)).toBe(false);
    expect(holds(readFileSync(settingsFile, "utf8"), TOKEN)).toBe(false);
  });
});

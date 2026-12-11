// JIDOKA-TASKS B1 · safety net (passes before B1 and must keep passing after it): the per-account readers and writers
// of settings.json (lib/client-settings.ts) and of the secrets file (lib/secrets.ts, bin/jidoka-secret.mjs) still work
// when both files hold a `boards` key, and every per-account write keeps `boards` as it was, byte for byte.
// Everything lives in a temp folder: HOME, the workflows root, the Claude homes, the skills, the secrets file. Every
// token is fake.
import { spawnSync } from "node:child_process";
import { chmodSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { realTmp } from "./runner-fixtures";

const cs = () => import("../lib/client-settings");
const secrets = () => import("../lib/secrets");

const SCRIPT = fileURLToPath(new URL("../../bin/jidoka-secret.mjs", import.meta.url));
const TOKEN = "test-token-aaaaaaaaWXYZ";
const OTHER = "test-token-bbbbbbbbQRST";
const ACME = { name: "Acme", urlKey: "acme" };
const GAMA = { name: "Gama", urlKey: "gama" };
const LOCAL = { host: "127.0.0.1:4400" };

let root: string;
let home: string;
let W: string;
let settingsPath: string;
let secretsPath: string;
let ALFA: string;
let BETA: string;

// The `boards` value of a file, as text: the same text before and after = kept byte for byte.
const boardsText = (path: string) => JSON.stringify(JSON.parse(readFileSync(path, "utf8")).boards, null, 2);
const json = (path: string) => JSON.parse(readFileSync(path, "utf8"));

const SETTINGS_BOARDS = () => ({
  acme: {
    name: "Acme",
    accounts: ["claude-acme", "claude-acme2"],
    autoIntake: true,
    maxParallel: 4,
    onPrOpen: { skill: "pr-babysit" },
    repos: { "linear:ENG": ALFA },
    defaultRepos: [ALFA],
    note: "keep",
  },
  gama: { name: "Gama", accounts: ["claude-gama"], autoIntake: false, maxParallel: 3, onPrOpen: { skill: null }, repos: {}, defaultRepos: [] },
});
const SECRETS_BOARDS = {
  acme: { linear: { token: OTHER, workspace: ACME } },
  gama: { shortcut: { token: OTHER, workspace: GAMA } },
};

function writeSettings(v: unknown) {
  mkdirSync(W, { recursive: true });
  writeFileSync(settingsPath, `${JSON.stringify(v, null, 2)}\n`);
}
function writeSecrets(v: unknown, m = 0o600) {
  mkdirSync(join(secretsPath, ".."), { recursive: true, mode: 0o700 });
  writeFileSync(secretsPath, `${JSON.stringify(v, null, 2)}\n`);
  chmodSync(secretsPath, m);
}

beforeEach(() => {
  root = realTmp("jidoka-boards-safety-");
  home = join(root, "home");
  W = join(root, "workflows");
  settingsPath = join(W, "settings.json");
  secretsPath = join(root, "secrets", "secrets.json");
  ALFA = join(home, "www", "app-alfa");
  BETA = join(home, "www", "app-beta");
  for (const d of [ALFA, BETA, W]) mkdirSync(d, { recursive: true });
  const homes = ["claude", "claude-acme", "claude-acme2", "claude-gama"].map((n) => join(home, `.${n}`));
  for (const h of homes) mkdirSync(join(h, "projects"), { recursive: true });
  mkdirSync(join(root, "skills", "pr-babysit"), { recursive: true });
  writeFileSync(join(root, "skills", "pr-babysit", "SKILL.md"), "---\nname: pr-babysit\ndescription: Watch one pull request.\n---\n");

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

describe("settings.json with a `boards` key: the per-account reader", () => {
  it("readClientSettings reads clients, repo owners and legacy skills as before", async () => {
    writeSettings({
      clients: { "claude-acme": { repos: [ALFA], maxParallel: 2, autoIntake: true, onPrOpen: { skill: "pr-babysit" } } },
      repos: { "app-beta": { onPrOpen: { skill: "pr-babysit" } } },
      boards: SETTINGS_BOARDS(),
    });
    const s = await (await cs()).readClientSettings();

    expect(s.client("claude-acme")).toEqual({ repos: [ALFA], maxParallel: 2, autoIntake: true, onPrOpen: "pr-babysit" });
    expect(s.client("claude-gama")).toEqual({ repos: [], maxParallel: 3, autoIntake: false, onPrOpen: null });
    expect(s.repoClient.get(ALFA)).toBe("claude-acme");
    expect(s.repoClient.size).toBe(1);
    expect(s.onPrOpen(BETA)).toBe("pr-babysit");
    expect(s.postPrSkill("claude-gama", BETA)).toBe("pr-babysit");
  });

  it("a board id is never read as a client", async () => {
    writeSettings({ clients: {}, boards: SETTINGS_BOARDS() });
    const s = await (await cs()).readClientSettings();
    expect(s.client("acme")).toEqual({ repos: [], maxParallel: 3, autoIntake: false, onPrOpen: null });
  });
});

describe("settings.json with a `boards` key: saveClient keeps it", () => {
  it("changes only clients.<account> and keeps `boards` byte for byte", async () => {
    writeSettings({ schema: 2, boards: SETTINGS_BOARDS(), clients: { "claude-acme": { repos: [ALFA] } }, repos: { "app-alfa": { onPrOpen: { skill: null } } } });
    const before = boardsText(settingsPath);

    expect(await (await cs()).saveClient({ account: "claude-acme", maxParallel: 5, autoIntake: true, onPrOpen: "pr-babysit", headers: LOCAL })).toEqual({ ok: true });

    expect(boardsText(settingsPath)).toBe(before);
    const after = json(settingsPath);
    expect(Object.keys(after)).toEqual(["schema", "boards", "clients", "repos"]);
    expect(after.clients["claude-acme"]).toEqual({ repos: [ALFA], maxParallel: 5, autoIntake: true, onPrOpen: { skill: "pr-babysit" } });
    expect(after.repos).toEqual({ "app-alfa": { onPrOpen: { skill: null } } });
  });

  it("saving the repos of an account that is in a board keeps the board's repos and defaultRepos", async () => {
    writeSettings({ boards: SETTINGS_BOARDS(), clients: {} });
    const before = boardsText(settingsPath);

    expect(await (await cs()).saveClient({ account: "claude-acme", repos: [BETA], headers: LOCAL })).toEqual({ ok: true });

    expect(boardsText(settingsPath)).toBe(before);
    expect(json(settingsPath).clients["claude-acme"].repos).toEqual([BETA]);
  });
});

describe("secrets file with a `boards` key: the per-account functions", () => {
  it("linearToken, shortcutToken, the workspaces and the status read the per-account maps as before", async () => {
    writeSecrets({
      linear: { "claude-acme": TOKEN },
      linearWorkspace: { "claude-acme": ACME },
      shortcut: { "claude-gama": TOKEN },
      shortcutWorkspace: { "claude-gama": GAMA },
      boards: SECRETS_BOARDS,
    });
    const s = await secrets();

    expect(await s.linearToken("claude-acme")).toBe(TOKEN);
    expect(await s.linearWorkspace("claude-acme")).toEqual(ACME);
    expect(await s.shortcutToken("claude-gama")).toBe(TOKEN);
    expect(await s.shortcutWorkspace("claude-gama")).toEqual(GAMA);
    expect(await s.linearTokenStatus("claude-acme")).toEqual({ set: true, last4: "WXYZ", workspace: "Acme", problem: null });
  });

  it("a board id is never read as an account", async () => {
    writeSecrets({ linear: {}, boards: SECRETS_BOARDS });
    const s = await secrets();

    expect(await s.linearToken("acme")).toBeNull();
    expect(await s.shortcutToken("gama")).toBeNull();
    expect(await s.linearTokenStatus("acme")).toEqual({ set: false, last4: null, workspace: null, problem: null });
  });

  it("setLinearToken and setShortcutToken keep `boards` byte for byte", async () => {
    writeSecrets({ linear: { claude: OTHER }, boards: SECRETS_BOARDS });
    const before = boardsText(secretsPath);
    const s = await secrets();

    await s.setLinearToken("claude-acme", TOKEN, ACME);
    await s.setShortcutToken("claude-gama", TOKEN, GAMA);

    expect(boardsText(secretsPath)).toBe(before);
    const after = json(secretsPath);
    expect(after.linear).toEqual({ claude: OTHER, "claude-acme": TOKEN });
    expect(after.shortcut).toEqual({ "claude-gama": TOKEN });
  });

  it("removeLinearToken and removeShortcutToken keep `boards` byte for byte", async () => {
    writeSecrets({ linear: { "claude-acme": TOKEN }, shortcut: { "claude-gama": TOKEN }, boards: SECRETS_BOARDS });
    const before = boardsText(secretsPath);
    const s = await secrets();

    await s.removeLinearToken("claude-acme");
    await s.removeShortcutToken("claude-gama");

    expect(boardsText(secretsPath)).toBe(before);
    expect(json(secretsPath).linear).toEqual({});
    expect(json(secretsPath).shortcut).toEqual({});
  });
});

describe("bin/jidoka-secret.mjs with `boards` in both files: an account in no board keeps the per-account token", () => {
  const run = (args: string[]) => {
    const r = spawnSync(process.execPath, [SCRIPT, ...args], {
      env: { PATH: process.env.PATH ?? "", HOME: home, JIDOKA_SECRETS: secretsPath, JIDOKA_WORKFLOWS: W } as unknown as NodeJS.ProcessEnv,
      encoding: "utf8",
    });
    return { status: r.status, stdout: r.stdout, stderr: r.stderr };
  };

  it("prints the account's own Linear and Shortcut tokens", () => {
    writeSettings({ boards: SETTINGS_BOARDS() });
    writeSecrets({ linear: { claude: TOKEN }, shortcut: { claude: OTHER }, boards: SECRETS_BOARDS });

    expect(run(["linear", "claude"])).toEqual({ status: 0, stdout: TOKEN, stderr: "" });
    expect(run(["shortcut", "claude"])).toEqual({ status: 0, stdout: OTHER, stderr: "" });
  });

  it("an account in no board with no token of its own: nothing, exit 0", () => {
    writeSettings({ boards: SETTINGS_BOARDS() });
    writeSecrets({ linear: {}, boards: SECRETS_BOARDS });

    expect(run(["linear", "claude"])).toEqual({ status: 0, stdout: "", stderr: "" });
  });
});

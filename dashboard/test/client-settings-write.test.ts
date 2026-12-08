// JIDOKA-ENXUTO UI-PLAN (P11, P12) · lib/client-settings.ts writes and the Settings page's read.
// - `saveClient({ account, maxParallel?, autoIntake?, repos?, headers })` -> `{ ok: true } | { error: "forbidden" |
//   "unknown_account" | "bad_input" | "invalid_settings" }`: changes only the given fields of `clients.<account>`;
//   settings.json is written atomically, every unknown key kept, one write at a time in the process.
// - `saveRepoSkill({ repo, skill, headers })` -> writes `repos.<basename>.onPrOpen.skill` (AC22), refuses an
//   uninstalled skill (`unknown_skill`) and a repo no client and no state file names (`unknown_repo`, contract fixed);
//   tells no session (zero runner calls).
// - `saveLinearToken({ account, token, headers }, deps?)`: forbidden first, then `viewer()` of the injected
//   `createLinear` validates the token; stores token + workspace; returns `{ ok, workspace, last4 }`, never the token.
//   `clearLinearToken({ account, headers })`.
// - `getClientSettings()`: per account its repos (settings + state files via repoAccounts), maxParallel, autoIntake and
//   the token's status; the installed skills. Reads only. AC23: no 5 characters of a token in it.
// Everything lives in a temp folder: HOME, the workflows root, the Claude homes, the skills, the secrets file. Every
// hc / herdr-app call goes through a recording runner. The module is loaded per test.
import { chmodSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { LinearError } from "../lib/linear";
import { setRunner } from "../lib/sources/herdr";
import { projectSlug } from "../lib/sources/transcript";
import { missing, snapshot } from "./helpers";
import { realTmp } from "./runner-fixtures";

const cs = () => import("../lib/client-settings");

const TOKEN = "test-token-aaaaaaaaWXYZ";
const OTHER = "test-token-bbbbbbbbQRST";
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
let file: string; // settings.json
let secretsFile: string;
let ALFA: string;
let BETA: string;
let GAMA: string;
let runs: string[][];

const readSaved = () => JSON.parse(readFileSync(file, "utf8"));
const writeSettings = (v: unknown) => writeFileSync(file, typeof v === "string" ? v : JSON.stringify(v, null, 2));

const INITIAL = () => ({
  schema: 2,
  clients: {
    "claude-acme": { repos: [ALFA], maxParallel: 2, autoIntake: true, note: "keep" },
    "claude-beta": { repos: [BETA] },
  },
  repos: {
    "app-alfa": { onPrOpen: { skill: null }, note: "keep me" },
    "app-gama": { onPrOpen: { skill: "pr-babysit" } },
    "billing-service": { onPrOpen: { skill: "acme-release-notes" } },
  },
});

function writeState(folder: string, repo: string) {
  mkdirSync(join(W, folder), { recursive: true });
  writeFileSync(join(W, folder, "state.md"), `---\nticket: ${folder}\nkind: work_order\nshape: single\nrepo: ${repo}\nstatus: running\n---\n\n## Log\n`);
}
function writeSkill(dir: string, frontmatter: string) {
  mkdirSync(join(root, "skills", dir), { recursive: true });
  writeFileSync(join(root, "skills", dir, "SKILL.md"), `---\n${frontmatter}\n---\n\n# ${dir}\n`);
}
function writeSecrets(content: unknown) {
  mkdirSync(join(secretsFile, ".."), { recursive: true, mode: 0o700 });
  writeFileSync(secretsFile, JSON.stringify(content, null, 2));
  chmodSync(secretsFile, 0o600);
}
const unchanged = () => {
  const before = { wf: snapshot(W), secrets: existsSync(join(secretsFile, "..")) ? snapshot(join(secretsFile, "..")) : {} };
  return () => {
    expect(snapshot(W)).toEqual(before.wf);
    expect(existsSync(join(secretsFile, "..")) ? snapshot(join(secretsFile, "..")) : {}).toEqual(before.secrets);
  };
};

beforeEach(() => {
  root = realTmp("jidoka-client-settings-");
  home = join(root, "home");
  W = join(root, "workflows");
  file = join(W, "settings.json");
  secretsFile = join(root, "secrets", "secrets.json");
  ALFA = join(home, "www", "app-alfa");
  BETA = join(home, "www", "app-beta");
  GAMA = join(home, "www", "app-gama");
  for (const d of [ALFA, BETA, GAMA, join(home, "www", "app-alfa-api"), W]) mkdirSync(d, { recursive: true });
  writeFileSync(join(home, "www", "notes.txt"), "not a folder\n");
  const homes = ["claude", "claude-acme", "claude-beta"].map((n) => join(home, `.${n}`));
  for (const h of homes) mkdirSync(join(h, "projects"), { recursive: true });
  // app-gama has sessions in claude-acme: repoAccounts gives it to claude-acme.
  mkdirSync(join(home, ".claude-acme", "projects", projectSlug(GAMA)), { recursive: true });
  writeFileSync(join(home, ".claude-acme", "projects", projectSlug(GAMA), "s1.jsonl"), "{}\n");

  writeSkill("pr-babysit", "name: pr-babysit\ndescription: Watch one open pull request until it merges.");
  writeSkill("acme-release-notes", 'description: "Write the release notes of an acme release."');
  writeSettings(INITIAL());
  writeState("ACM-9601", GAMA);
  writeState("ACM-9602", ALFA);

  vi.stubEnv("HOME", home);
  vi.stubEnv("JIDOKA_WORKFLOWS", W);
  vi.stubEnv("JIDOKA_CLAUDE_HOMES", homes.join(","));
  vi.stubEnv("JIDOKA_SKILLS_DIR", join(root, "skills"));
  vi.stubEnv("JIDOKA_SECRETS", secretsFile);
  vi.stubEnv("JIDOKA_DASHBOARD_OWNER", "dev@example.com");
  vi.stubEnv("JIDOKA_HC", "");
  vi.stubEnv("JIDOKA_HERDR_APP", "");
  runs = [];
  setRunner(async (cmd, args) => {
    runs.push([cmd, ...args]);
    throw new Error(`unexpected command: ${cmd}`);
  });
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
  setRunner(missing);
  rmSync(root, { recursive: true, force: true });
});

// ---------- saveClient ----------

describe("saveClient", () => {
  const save = async (i: Record<string, unknown>) => (await cs()).saveClient({ account: "claude-acme", headers: LOCAL, ...i } as never);

  for (const [name, headers] of NON_OWNERS)
    it(`AC29: forbidden for ${name}, before any read or write`, async () => {
      const same = unchanged();
      expect(await save({ autoIntake: false, headers })).toEqual({ error: "forbidden" });
      same();
      expect(runs).toEqual([]);
    });

  it("the owner's Tailscale login passes", async () => {
    expect(await save({ autoIntake: false, headers: OWNER })).toEqual({ ok: true });
  });

  it("unknown_account: an account that is not one of this machine's", async () => {
    const same = unchanged();
    expect(await save({ account: "claude-gama", autoIntake: true })).toEqual({ error: "unknown_account" });
    same();
  });

  it("changes only the given field and keeps every other key of the file", async () => {
    expect(await save({ autoIntake: false })).toEqual({ ok: true });
    const want = INITIAL();
    want.clients["claude-acme"].autoIntake = false;
    expect(readSaved()).toEqual(want);
  });

  it("maxParallel: an integer from 1 to 10", async () => {
    expect(await save({ maxParallel: 1 })).toEqual({ ok: true });
    expect(readSaved().clients["claude-acme"].maxParallel).toBe(1);
    expect(await save({ maxParallel: 10 })).toEqual({ ok: true });
    expect(readSaved().clients["claude-acme"].maxParallel).toBe(10);
    const same = unchanged();
    for (const maxParallel of [0, 11, 2.5, -1, "3", null, Number.NaN]) expect(await save({ maxParallel }), String(maxParallel)).toEqual({ error: "bad_input" });
    same();
  });

  it("autoIntake: a boolean", async () => {
    const same = unchanged();
    for (const autoIntake of ["true", 1, null]) expect(await save({ autoIntake }), String(autoIntake)).toEqual({ error: "bad_input" });
    same();
  });

  it("repos: absolute or ~/ paths of existing folders, normalized and deduplicated", async () => {
    expect(await save({ repos: ["~/www/app-alfa", `${ALFA}/`, GAMA, "~/www/app-alfa-api/"] })).toEqual({ ok: true });
    expect(readSaved().clients["claude-acme"].repos).toEqual([ALFA, GAMA, join(home, "www", "app-alfa-api")]);
  });

  it("repos: an empty list clears them", async () => {
    expect(await save({ repos: [] })).toEqual({ ok: true });
    expect(readSaved().clients["claude-acme"].repos).toEqual([]);
  });

  it("repos: bad_input for a relative path, a missing folder, a file, a non-string, a non-list, or more than 30", async () => {
    const many = Array.from({ length: 31 }, (_, i) => {
      const d = join(home, "many", `app-${i}`);
      mkdirSync(d, { recursive: true });
      return d;
    });
    const same = unchanged();
    for (const repos of [["www/app-alfa"], [join(home, "www", "app-delta")], [join(home, "www", "notes.txt")], [ALFA, 7], ALFA, many, ["~"], [""]])
      expect(await save({ repos }), JSON.stringify(repos).slice(0, 80)).toEqual({ error: "bad_input" });
    same();
    expect(await save({ repos: many.slice(0, 30) })).toEqual({ ok: true });
  });

  it("a new account entry is created; no file at all is created too", async () => {
    rmSync(file);
    expect(await save({ account: "claude-beta", maxParallel: 4 })).toEqual({ ok: true });
    expect(readSaved()).toEqual({ clients: { "claude-beta": { maxParallel: 4 } } });
  });

  for (const [name, text] of [
    ["not JSON", "{ clients: "],
    ["a JSON array", "[]"],
    ["a JSON string", JSON.stringify("claude-acme")],
    ["clients that is not an object", JSON.stringify({ clients: [] })],
  ])
    it(`invalid_settings when settings.json is ${name}: never overwritten`, async () => {
      writeSettings(text);
      expect(await save({ autoIntake: false })).toEqual({ error: "invalid_settings" });
      expect(readFileSync(file, "utf8")).toBe(text);
    });

  it("atomic: only settings.json is left next to the state folders", async () => {
    await save({ autoIntake: false });
    expect(readdirSync(W).sort()).toEqual(["ACM-9601", "ACM-9602", "settings.json"]);
  });

  it("one write at a time: two saves at once both land", async () => {
    const m = await cs();
    const out = await Promise.all([
      m.saveClient({ account: "claude-acme", autoIntake: false, headers: LOCAL } as never),
      m.saveClient({ account: "claude-beta", maxParallel: 5, headers: LOCAL } as never),
      m.saveRepoSkill({ repo: BETA, skill: "pr-babysit", headers: LOCAL } as never),
    ]);
    expect(out).toEqual([{ ok: true }, { ok: true }, { ok: true }]);
    const s = readSaved();
    expect(s.clients["claude-acme"].autoIntake).toBe(false);
    expect(s.clients["claude-beta"].maxParallel).toBe(5);
    expect(s.repos["app-beta"].onPrOpen.skill).toBe("pr-babysit");
  });

  it("the saved values are what readClientSettings reads", async () => {
    const m = await cs();
    await m.saveClient({ account: "claude-beta", maxParallel: 6, autoIntake: true, repos: ["~/www/app-beta"], headers: LOCAL } as never);
    const r = await m.readClientSettings();
    expect(r.client("claude-beta")).toEqual({ repos: [BETA], maxParallel: 6, autoIntake: true });
    expect(r.repoClient.get(BETA)).toBe("claude-beta");
  });

  it("no message to any session", async () => {
    await save({ autoIntake: false, maxParallel: 4, repos: [ALFA] });
    expect(runs).toEqual([]);
  });
});

// ---------- saveRepoSkill ----------

describe("saveRepoSkill", () => {
  const save = async (i: Record<string, unknown>) => (await cs()).saveRepoSkill({ repo: ALFA, skill: "pr-babysit", headers: LOCAL, ...i } as never);

  for (const [name, headers] of NON_OWNERS)
    it(`AC29: forbidden for ${name}, nothing written, zero runner calls`, async () => {
      const same = unchanged();
      expect(await save({ headers })).toEqual({ error: "forbidden" });
      same();
      expect(runs).toEqual([]);
    });

  it("AC22: writes repos.<basename>.onPrOpen.skill, keeps the entry's other keys and the file, and the Lead reads it", async () => {
    expect(await save({})).toEqual({ ok: true });
    const s = readSaved();
    expect(s.repos["app-alfa"]).toMatchObject({ onPrOpen: { skill: "pr-babysit" }, note: "keep me" });
    expect(s.repos["billing-service"]).toEqual({ onPrOpen: { skill: "acme-release-notes" } });
    expect(s.clients).toEqual(INITIAL().clients);
    expect(s.schema).toBe(2);
    expect((await (await cs()).readClientSettings()).onPrOpen(ALFA)).toBe("pr-babysit");
  });

  it("AC22: skill null puts the repo back on the default (the Lead only warns)", async () => {
    expect(await save({ repo: GAMA, skill: null })).toEqual({ ok: true });
    expect(readSaved().repos["app-gama"].onPrOpen).toEqual({ skill: null });
    expect((await (await cs()).readClientSettings()).onPrOpen(GAMA)).toBeNull();
  });

  it("AC22: zero runner calls: there is no CTO to tell", async () => {
    await save({});
    await save({ skill: null });
    expect(runs).toEqual([]);
  });

  it("unknown_skill: not one of the installed skills; nothing written", async () => {
    const same = unchanged();
    for (const skill of ["acme-gone", "", "../pr-babysit", 7]) expect(await save({ skill }), String(skill)).toEqual({ error: "unknown_skill" });
    same();
  });

  it("unknown_repo: a repo that no client and no state file names (contract fixed); nothing written", async () => {
    const same = unchanged();
    expect(await save({ repo: join(home, "www", "app-alfa-api") })).toEqual({ error: "unknown_repo" });
    expect(await save({ repo: "/Users/dev/www/__proto__" })).toEqual({ error: "unknown_repo" });
    same();
  });

  it("a repo known only from a state file is accepted (app-gama)", async () => {
    expect(await save({ repo: GAMA })).toEqual({ ok: true });
  });

  it("invalid_settings: a broken file is never overwritten", async () => {
    writeSettings("{ repos: ");
    expect(await save({})).toEqual({ error: "invalid_settings" });
    expect(readFileSync(file, "utf8")).toBe("{ repos: ");
  });

  it("the old per-repo writer is not extended: saveRepoSkill lives in lib/client-settings.ts", async () => {
    expect(typeof (await cs()).saveRepoSkill).toBe("function");
  });
});

// ---------- saveLinearToken / clearLinearToken ----------

describe("saveLinearToken", () => {
  const VIEWER = { id: "u1", name: "Alex", email: "dev@example.com", workspace: { name: "Acme", urlKey: "acme" } };
  function linear(viewer: unknown = VIEWER) {
    const v = vi.fn(async () => (viewer instanceof Error ? Promise.reject(viewer) : viewer));
    return { createLinear: vi.fn((o: { token: string }) => (void o, { viewer: v, notifications: vi.fn(), myTodo: vi.fn(), resolveUrl: vi.fn() })), viewer: v };
  }
  const save = async (i: Record<string, unknown>, d: ReturnType<typeof linear>) =>
    (await cs()).saveLinearToken({ account: "claude-acme", token: TOKEN, headers: LOCAL, ...i } as never, { createLinear: d.createLinear } as never);
  const holds = (v: unknown, token = TOKEN) => {
    const s = JSON.stringify(v);
    for (let i = 0; i + 5 <= token.length; i++) if (s.includes(token.slice(i, i + 5))) return true;
    return false;
  };

  for (const [name, headers] of NON_OWNERS)
    it(`AC29: forbidden for ${name}, before the Linear call; no file`, async () => {
      const d = linear();
      expect(await save({ headers }, d)).toEqual({ error: "forbidden" });
      expect(d.createLinear).not.toHaveBeenCalled();
      expect(existsSync(secretsFile)).toBe(false);
    });

  it("unknown_account and bad_input are refused before the Linear call", async () => {
    const d = linear();
    expect(await save({ account: "claude-gama" }, d)).toEqual({ error: "unknown_account" });
    for (const token of ["", "   ", "test token", "x".repeat(513), 42]) expect(await save({ token }, d), String(token).slice(0, 20)).toEqual({ error: "bad_input" });
    expect(d.createLinear).not.toHaveBeenCalled();
    expect(existsSync(secretsFile)).toBe(false);
  });

  it("AC23: validates with viewer(), stores the token and the workspace, returns the workspace and the last 4 only", async () => {
    const d = linear();
    const out = await save({ token: `  ${TOKEN}  ` }, d);

    expect(out).toEqual({ ok: true, workspace: "Acme", last4: "WXYZ" });
    expect(holds(out)).toBe(false);
    expect(d.createLinear.mock.calls.map((c) => c[0].token)).toEqual([TOKEN]);
    expect(d.viewer).toHaveBeenCalledTimes(1);
    const s = await import("../lib/secrets");
    expect(await s.linearToken("claude-acme")).toBe(TOKEN);
    expect(await s.linearWorkspace("claude-acme")).toEqual({ name: "Acme", urlKey: "acme" });
  });

  it("linear_auth: Linear rejects the token; nothing stored, and the result has no part of the token", async () => {
    const d = linear(new LinearError("auth", "Linear: Authentication required, not authenticated"));
    const out = await save({}, d);
    expect(out).toEqual({ error: "linear_auth" });
    expect(holds(out)).toBe(false);
    expect(existsSync(secretsFile)).toBe(false);
  });

  it("linear_unavailable on a network error or a rate limit; nothing stored", async () => {
    for (const e of [new LinearError("network", "Linear request failed: fetch failed"), new LinearError("rate_limited", "Linear: Rate limit exceeded", 30)])
      expect(await save({}, linear(e))).toEqual({ error: "linear_unavailable" });
    expect(existsSync(secretsFile)).toBe(false);
  });

  it("a new valid token replaces the old one and its workspace", async () => {
    writeSecrets({ linear: { "claude-acme": OTHER }, linearWorkspace: { "claude-acme": { name: "Old", urlKey: "old" } } });
    expect(await save({}, linear())).toEqual({ ok: true, workspace: "Acme", last4: "WXYZ" });
    const s = await import("../lib/secrets");
    expect(await s.linearWorkspace("claude-acme")).toEqual({ name: "Acme", urlKey: "acme" });
  });

  it("no message to any session", async () => {
    await save({}, linear());
    expect(runs).toEqual([]);
  });
});

describe("clearLinearToken", () => {
  const clear = async (i: Record<string, unknown>) => (await cs()).clearLinearToken({ account: "claude-acme", headers: LOCAL, ...i } as never);
  beforeEach(() => writeSecrets({ linear: { "claude-acme": TOKEN, "claude-beta": OTHER }, linearWorkspace: { "claude-acme": { name: "Acme", urlKey: "acme" } } }));

  for (const [name, headers] of NON_OWNERS)
    it(`AC29: forbidden for ${name}; the token stays`, async () => {
      const same = unchanged();
      expect(await clear({ headers })).toEqual({ error: "forbidden" });
      same();
    });

  it("removes the token and the workspace of that account only", async () => {
    expect(await clear({})).toEqual({ ok: true });
    const disk = JSON.parse(readFileSync(secretsFile, "utf8"));
    expect(disk.linear).toEqual({ "claude-beta": OTHER });
    expect(disk.linearWorkspace?.["claude-acme"]).toBeUndefined();
  });
});

// ---------- SHORTCUT safety net: the Linear token actions leave the Shortcut entries alone ----------

describe("SHORTCUT safety net: Linear token actions and the Shortcut entries", () => {
  const SC = "test-token-ccccccccMNOP";
  const SC_MAPS = { shortcut: { "claude-acme": SC, "claude-beta": SC }, shortcutWorkspace: { "claude-acme": { name: "Acme", urlKey: "acme" } } };
  const VIEWER = { id: "u1", name: "Alex", email: "dev@example.com", workspace: { name: "Acme", urlKey: "acme" } };
  const createLinear = vi.fn((o: { token: string }) => (void o, { viewer: vi.fn(async () => VIEWER), notifications: vi.fn(), myTodo: vi.fn(), resolveUrl: vi.fn() }));
  const disk = () => JSON.parse(readFileSync(secretsFile, "utf8"));

  it("saveLinearToken keeps the shortcut and shortcutWorkspace maps exactly", async () => {
    writeSecrets({ linear: {}, ...SC_MAPS });
    const out = await (await cs()).saveLinearToken({ account: "claude-acme", token: TOKEN, headers: LOCAL }, { createLinear } as never);
    expect(out).toEqual({ ok: true, workspace: "Acme", last4: "WXYZ" });
    expect(disk().shortcut).toEqual(SC_MAPS.shortcut);
    expect(disk().shortcutWorkspace).toEqual(SC_MAPS.shortcutWorkspace);
  });

  it("clearLinearToken keeps the account's own Shortcut token and workspace", async () => {
    writeSecrets({ linear: { "claude-acme": TOKEN }, ...SC_MAPS });
    expect(await (await cs()).clearLinearToken({ account: "claude-acme", headers: LOCAL })).toEqual({ ok: true });
    expect(disk().shortcut).toEqual(SC_MAPS.shortcut);
    expect(disk().shortcutWorkspace).toEqual(SC_MAPS.shortcutWorkspace);
  });
});

// ---------- getClientSettings ----------

describe("getClientSettings", () => {
  const get = async () => (await cs()).getClientSettings();
  // Every string value of `v`, at any depth.
  const strings = (v: unknown): string[] =>
    typeof v === "string" ? [v] : Array.isArray(v) ? v.flatMap(strings) : v && typeof v === "object" ? Object.values(v).flatMap(strings) : [];

  it("one entry per account of this machine, in listAccounts order, with its settings and its token's status", async () => {
    writeSecrets({ linear: { "claude-acme": TOKEN }, linearWorkspace: { "claude-acme": { name: "Acme", urlKey: "acme" } } });
    const out = await get();

    expect(out.accounts.map((a: { name: string }) => a.name)).toEqual(["claude", "claude-acme", "claude-beta"]);
    const [main, acme, beta] = out.accounts;
    expect(acme).toMatchObject({ maxParallel: 2, autoIntake: true, linear: { set: true, last4: "WXYZ", workspace: "Acme", problem: null } });
    expect(beta).toMatchObject({ maxParallel: 3, autoIntake: false, linear: { set: false, last4: null, workspace: null, problem: null } });
    expect(main).toMatchObject({ repos: [], maxParallel: 3, autoIntake: false });
  });

  it("an account's repos: its settings repos plus the ones repoAccounts gives it from the state files, once each, with name and skill", async () => {
    const [, acme, beta] = (await get()).accounts;
    expect(acme.repos.toSorted((a: { path: string }, b: { path: string }) => a.path.localeCompare(b.path))).toEqual([
      { path: ALFA, name: "app-alfa", skill: null },
      { path: GAMA, name: "app-gama", skill: "pr-babysit" },
    ]);
    expect(beta.repos).toEqual([{ path: BETA, name: "app-beta", skill: null }]);
  });

  it("the installed skills, sorted by name, with their descriptions", async () => {
    expect((await get()).skills).toEqual([
      { name: "acme-release-notes", description: "Write the release notes of an acme release." },
      { name: "pr-babysit", description: "Watch one open pull request until it merges." },
    ]);
  });

  it("reads only: no file is created or changed, no runner call", async () => {
    rmSync(file);
    const same = unchanged();
    await get();
    same();
    expect(existsSync(file)).toBe(false);
    expect(runs).toEqual([]);
  });

  it("a broken settings.json gives the defaults and is not rewritten", async () => {
    writeSettings("{ clients: ");
    const out = await get();
    expect(out.accounts.find((a: { name: string }) => a.name === "claude-acme")).toMatchObject({ maxParallel: 3, autoIntake: false });
    expect(readFileSync(file, "utf8")).toBe("{ clients: ");
  });

  it("AC23: a deep scan finds no string of more than 4 characters that is part of a stored token", async () => {
    writeSecrets({ linear: { "claude-acme": TOKEN, "claude-beta": OTHER }, linearWorkspace: { "claude-acme": { name: "Acme", urlKey: "acme" } } });
    const all = strings(await get());
    for (const token of [TOKEN, OTHER])
      for (const s of all) {
        expect(s.length > 4 && token.includes(s), s).toBe(false);
        for (let i = 0; i + 5 <= token.length; i++) expect(s.includes(token.slice(i, i + 5)), s).toBe(false);
      }
  });
});

// ---------- one skill listing (safety net) ----------

describe("one implementation of the skill listing", () => {
  it("only one module of lib/ and runner/ lists the skills folder (skillsRoot), wherever it moves", () => {
    const dirs = ["../lib/", "../lib/sources/", "../runner/"].map((d) => fileURLToPath(new URL(d, import.meta.url)));
    const users = dirs.flatMap((d) =>
      readdirSync(d)
        .filter((f) => f.endsWith(".ts") && f !== "paths.ts")
        .filter((f) => /skillsRoot\(/.test(readFileSync(join(d, f), "utf8")))
        .map((f) => join(d, f)),
    );
    expect(users).toHaveLength(1);
  });
});

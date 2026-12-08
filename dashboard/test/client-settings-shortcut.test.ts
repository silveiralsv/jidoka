// SHORTCUT · lib/client-settings.ts: the Shortcut token of a client, on the path the Linear token has.
// - `saveShortcutToken({ account, token, headers }, deps?: { createShortcut })`: forbidden first (owner only), then
//   unknown_account, then bad_input (empty, whitespace or control characters inside, more than 512); then `member()` of
//   the injected `createShortcut` validates the token; it is stored with its workspace `{ name, urlKey }`. Result
//   `{ ok: true, workspace: <name>, last4 }`, never the token. Errors: shortcut_auth (401), shortcut_v4_token (401 for a
//   token that starts with `sct_`), shortcut_unavailable (rate limit, network, any other failure), secrets_file.
// - `clearShortcutToken({ account, headers })`: removes only the account's Shortcut token and workspace.
// - `getClientSettings()`: each account gains `shortcut: TokenStatus`.
// Everything lives in a temp folder; every Shortcut client is a fake; every token is fake. The module is loaded per test.
import { chmodSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { setRunner } from "../lib/sources/herdr";
import { missing, snapshot } from "./helpers";
import { realTmp } from "./runner-fixtures";

const cs = () => import("../lib/client-settings");
const shortcut = () => import("../lib/shortcut");

const TOKEN = "test-token-aaaaaaaaWXYZ";
const OTHER = "test-token-bbbbbbbbQRST";
const LINEAR = "test-token-ccccccccMNOP";
const V4 = "sct_test_fake";
const LOCAL = { host: "127.0.0.1:4400" };
const NON_OWNERS: [string, Record<string, string>][] = [
  ["a Tailscale login that is not the owner", { "tailscale-user-login": "someone@example.com", host: "dashboard-host.tail00000.ts.net" }],
  ["another tailscale-* header without a login", { "tailscale-user-name": "Alex", host: "127.0.0.1:4400" }],
  ["a non-local host without Tailscale headers", { host: "dashboard-host.tail00000.ts.net" }],
];
const MEMBER = { id: "00000000-0000-4000-8000-000000000101", name: "Alex", workspace: { name: "Acme", urlKey: "acme" } };

let root: string;
let secretsFile: string;
let runs: string[][];

function writeSecrets(content: unknown) {
  mkdirSync(join(secretsFile, ".."), { recursive: true, mode: 0o700 });
  writeFileSync(secretsFile, typeof content === "string" ? content : JSON.stringify(content, null, 2));
  chmodSync(secretsFile, 0o600);
}
const disk = () => JSON.parse(readFileSync(secretsFile, "utf8"));
const holds = (v: unknown, token = TOKEN) => {
  const s = JSON.stringify(v);
  for (let i = 0; i + 5 <= token.length; i++) if (s.includes(token.slice(i, i + 5))) return true;
  return false;
};
// A fake Shortcut client whose member() answers `member` (or rejects with it).
function sc(member: unknown = MEMBER) {
  const m = vi.fn(async () => (member instanceof Error ? Promise.reject(member) : member));
  return { createShortcut: vi.fn((o: { token: string }) => (void o, { member: m, myTodo: vi.fn(), resolveUrl: vi.fn() })), member: m };
}
const save = async (i: Record<string, unknown>, d: ReturnType<typeof sc>) =>
  (await cs()).saveShortcutToken({ account: "claude-acme", token: TOKEN, headers: LOCAL, ...i } as never, { createShortcut: d.createShortcut } as never);
const clear = async (i: Record<string, unknown> = {}) => (await cs()).clearShortcutToken({ account: "claude-acme", headers: LOCAL, ...i } as never);

beforeEach(() => {
  root = realTmp("jidoka-cs-shortcut-");
  const home = join(root, "home");
  const W = join(root, "workflows");
  secretsFile = join(root, "secrets", "secrets.json");
  const homes = ["claude", "claude-acme", "claude-beta"].map((n) => join(home, `.${n}`));
  for (const d of [W, join(root, "skills"), ...homes.map((h) => join(h, "projects"))]) mkdirSync(d, { recursive: true });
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

describe("saveShortcutToken", () => {
  it("is exported, next to saveLinearToken", async () => {
    expect(typeof (await cs()).saveShortcutToken).toBe("function");
  });

  for (const [name, headers] of NON_OWNERS)
    it(`forbidden for ${name}, before the Shortcut call; no file`, async () => {
      const d = sc();
      expect(await save({ headers }, d)).toEqual({ error: "forbidden" });
      expect(d.createShortcut).not.toHaveBeenCalled();
      expect(existsSync(secretsFile)).toBe(false);
    });

  it("the owner's Tailscale login passes", async () => {
    expect(await save({ headers: { "tailscale-user-login": "dev@example.com", host: "dashboard-host.tail00000.ts.net" } }, sc())).toMatchObject({ ok: true });
  });

  it("unknown_account and bad_input are refused before the Shortcut call", async () => {
    const d = sc();
    expect(await save({ account: "claude-gama" }, d)).toEqual({ error: "unknown_account" });
    for (const token of ["", "   ", "test token", "test-token\u0000aaaa", "x".repeat(513), 42]) expect(await save({ token }, d), String(token).slice(0, 20)).toEqual({ error: "bad_input" });
    expect(d.createShortcut).not.toHaveBeenCalled();
    expect(existsSync(secretsFile)).toBe(false);
  });

  it("validates with member() first, stores the token with its workspace, returns the workspace name and the last 4 only", async () => {
    const d = sc();
    const out = await save({ token: `  ${TOKEN}  ` }, d);

    expect(out).toEqual({ ok: true, workspace: "Acme", last4: "WXYZ" });
    expect(holds(out)).toBe(false);
    expect(d.createShortcut.mock.calls.map((c) => c[0].token)).toEqual([TOKEN]);
    expect(d.member).toHaveBeenCalledTimes(1);
    const s = await import("../lib/secrets");
    expect(await s.shortcutToken("claude-acme")).toBe(TOKEN);
    expect(await s.shortcutWorkspace("claude-acme")).toEqual({ name: "Acme", urlKey: "acme" });
  });

  it("never changes the account's Linear token or workspace", async () => {
    const linear = { "claude-acme": LINEAR };
    const linearWorkspace = { "claude-acme": { name: "Acme", urlKey: "acme" } };
    writeSecrets({ linear, linearWorkspace });
    expect(await save({}, sc())).toMatchObject({ ok: true });
    expect(disk().linear).toEqual(linear);
    expect(disk().linearWorkspace).toEqual(linearWorkspace);
  });

  it("shortcut_auth: Shortcut answers 401 for a token that does not start with sct_; nothing stored, no part of the token", async () => {
    const out = await save({}, sc(new (await shortcut()).ShortcutError("auth", "Shortcut: HTTP 401")));
    expect(out).toEqual({ error: "shortcut_auth" });
    expect(holds(out)).toBe(false);
    expect(existsSync(secretsFile)).toBe(false);
  });

  it("shortcut_v4_token: a 401 for a token that starts with sct_ (a v4 token; v3 needs a legacy token); nothing stored", async () => {
    const d = sc(new (await shortcut()).ShortcutError("auth", "Shortcut: HTTP 401"));
    const out = await save({ token: V4 }, d);
    expect(out).toEqual({ error: "shortcut_v4_token" });
    expect(JSON.stringify(out)).not.toContain("sct_test");
    expect(d.createShortcut.mock.calls.map((c) => c[0].token)).toEqual([V4]); // checked with the API, never by its shape
    expect(existsSync(secretsFile)).toBe(false);
  });

  it("an sct_ token that Shortcut accepts is stored like any other", async () => {
    expect(await save({ token: V4 }, sc())).toMatchObject({ ok: true, workspace: "Acme" });
    expect(await (await import("../lib/secrets")).shortcutToken("claude-acme")).toBe(V4);
  });

  it("shortcut_unavailable on a rate limit, a network error, an API error, or any other throw; nothing stored", async () => {
    const { ShortcutError } = await shortcut();
    for (const e of [new ShortcutError("rate_limited", "Shortcut: HTTP 429"), new ShortcutError("network", "Shortcut request failed"), new ShortcutError("api", "Shortcut: HTTP 500"), new Error("boom")])
      expect(await save({}, sc(e)), e.message).toEqual({ error: "shortcut_unavailable" });
    for (const e of [new ShortcutError("rate_limited", "Shortcut: HTTP 429"), new ShortcutError("network", "x")])
      expect(await save({ token: V4 }, sc(e)), `v4 ${e.message}`).toEqual({ error: "shortcut_unavailable" });
    expect(existsSync(secretsFile)).toBe(false);
  });

  it("secrets_file when the secrets file is broken; the file is never overwritten", async () => {
    writeSecrets("{ linear: ");
    expect(await save({}, sc())).toEqual({ error: "secrets_file" });
    expect(readFileSync(secretsFile, "utf8")).toBe("{ linear: ");
  });

  it("a new valid token replaces the old one and its workspace", async () => {
    writeSecrets({ shortcut: { "claude-acme": OTHER }, shortcutWorkspace: { "claude-acme": { name: "Old", urlKey: "old" } } });
    expect(await save({}, sc())).toEqual({ ok: true, workspace: "Acme", last4: "WXYZ" });
    expect(disk().shortcut).toEqual({ "claude-acme": TOKEN });
    expect(disk().shortcutWorkspace).toEqual({ "claude-acme": { name: "Acme", urlKey: "acme" } });
  });

  it("no message to any session, nothing on the console", async () => {
    const spies = (["log", "info", "warn", "error", "debug"] as const).map((k) => vi.spyOn(console, k).mockImplementation(() => {}));
    await save({}, sc());
    expect(runs).toEqual([]);
    for (const s of spies) expect(s).not.toHaveBeenCalled();
  });
});

describe("clearShortcutToken", () => {
  const BEFORE = () => ({
    linear: { "claude-acme": LINEAR },
    linearWorkspace: { "claude-acme": { name: "Acme", urlKey: "acme" } },
    shortcut: { "claude-acme": TOKEN, "claude-beta": OTHER },
    shortcutWorkspace: { "claude-acme": { name: "Acme", urlKey: "acme" }, "claude-beta": { name: "Beta Labs", urlKey: "beta-labs" } },
  });
  beforeEach(() => writeSecrets(BEFORE()));

  for (const [name, headers] of NON_OWNERS)
    it(`forbidden for ${name}; the token stays`, async () => {
      expect(typeof (await cs()).clearShortcutToken).toBe("function");
      const before = snapshot(join(secretsFile, ".."));
      expect(await clear({ headers })).toEqual({ error: "forbidden" });
      expect(snapshot(join(secretsFile, ".."))).toEqual(before);
    });

  it("unknown_account for an account that is not one of this machine's", async () => {
    expect(await clear({ account: "claude-gama" })).toEqual({ error: "unknown_account" });
    expect(disk()).toEqual(BEFORE());
  });

  it("removes the Shortcut token and workspace of that account only; every Linear entry stays", async () => {
    expect(await clear()).toEqual({ ok: true });
    const d = disk();
    expect(d.shortcut).toEqual({ "claude-beta": OTHER });
    expect(d.shortcutWorkspace?.["claude-acme"]).toBeUndefined();
    expect(d.shortcutWorkspace?.["claude-beta"]).toEqual({ name: "Beta Labs", urlKey: "beta-labs" });
    expect(d.linear).toEqual(BEFORE().linear);
    expect(d.linearWorkspace).toEqual(BEFORE().linearWorkspace);
  });

  it("secrets_file when the file is broken; never overwritten", async () => {
    writeSecrets("[]");
    expect(await clear()).toEqual({ error: "secrets_file" });
    expect(readFileSync(secretsFile, "utf8")).toBe("[]");
  });
});

describe("getClientSettings: the Shortcut token's status", () => {
  const strings = (v: unknown): string[] =>
    typeof v === "string" ? [v] : Array.isArray(v) ? v.flatMap(strings) : v && typeof v === "object" ? Object.values(v).flatMap(strings) : [];

  it("each account has `shortcut`, a TokenStatus next to `linear`", async () => {
    writeSecrets({ linear: { claude: LINEAR }, shortcut: { "claude-acme": TOKEN }, shortcutWorkspace: { "claude-acme": { name: "Acme", urlKey: "acme" } } });
    const [main, acme, beta] = (await (await cs()).getClientSettings()).accounts;

    expect(acme.shortcut).toEqual({ set: true, last4: "WXYZ", workspace: "Acme", problem: null });
    expect(acme.linear).toEqual({ set: false, last4: null, workspace: null, problem: null });
    expect(main.shortcut).toEqual({ set: false, last4: null, workspace: null, problem: null });
    expect(main.linear).toMatchObject({ set: true, last4: "MNOP" });
    expect(beta.shortcut).toEqual({ set: false, last4: null, workspace: null, problem: null });
  });

  it("a deep scan finds no string of more than 4 characters that is part of a stored token, Linear or Shortcut", async () => {
    writeSecrets({ linear: { "claude-acme": LINEAR }, shortcut: { "claude-acme": TOKEN, "claude-beta": OTHER }, shortcutWorkspace: { "claude-acme": { name: "Acme", urlKey: "acme" } } });
    const out = await (await cs()).getClientSettings();
    expect(out.accounts.every((a) => "shortcut" in a)).toBe(true);
    const all = strings(out);
    for (const token of [TOKEN, OTHER, LINEAR])
      for (const s of all) {
        expect(s.length > 4 && token.includes(s), s).toBe(false);
        for (let i = 0; i + 5 <= token.length; i++) expect(s.includes(token.slice(i, i + 5)), s).toBe(false);
      }
  });
});

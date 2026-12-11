// JIDOKA-TASKS B5 · what the Settings screens add beyond tdd-ui.md: checkBoardToken (the Novo board dialog's step 2,
// lib/board-settings.ts) checks a token with its tracker and writes nothing; forgetRepo (lib/boards.ts) drops one
// remembered repo of a board. Everything lives in a temp folder; the trackers are fakes; every token is fake.
import { chmodSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { snapshot } from "./helpers";
import { realTmp } from "./runner-fixtures";

const LOCAL = { host: "127.0.0.1:4400" };
const ACME_TOKEN = "test-token-aaaa1234";
const TOKEN = "test-token-aaaaWXYZ";
let root: string;
let settingsFile: string;

beforeEach(() => {
  vi.resetModules();
  root = realTmp("board-extras-");
  const W = join(root, "workflows");
  settingsFile = join(W, "settings.json");
  mkdirSync(W, { recursive: true });
  mkdirSync(join(root, "home", ".claude-acme", "projects"), { recursive: true });
  writeFileSync(settingsFile, JSON.stringify({ boards: { acme: { name: "Acme", accounts: ["claude-acme"], repos: { "linear:ACM": "/Users/dev/www/app-alfa", "linear:OPS": "/Users/dev/www/app-gama" } } } }));
  const secrets = join(root, "secrets", "secrets.json");
  mkdirSync(join(root, "secrets"), { recursive: true, mode: 0o700 });
  writeFileSync(secrets, JSON.stringify({ boards: { acme: { linear: { token: ACME_TOKEN, workspace: { name: "Acme", urlKey: "acme" } } } } }), { mode: 0o600 });
  chmodSync(secrets, 0o600);
  vi.stubEnv("HOME", join(root, "home"));
  vi.stubEnv("JIDOKA_WORKFLOWS", W);
  vi.stubEnv("JIDOKA_CLAUDE_HOMES", join(root, "home", ".claude-acme"));
  vi.stubEnv("JIDOKA_SECRETS", secrets);
  vi.stubEnv("JIDOKA_DASHBOARD_OWNER", "dev@example.com");
});
afterEach(() => {
  vi.unstubAllEnvs();
  rmSync(root, { recursive: true, force: true });
});

const fake = (workspace: { name: string; urlKey: string }) => ({
  createLinear: vi.fn(() => ({ viewer: async () => ({ workspace }), myTasks: async () => [{}, {}] })),
  createShortcut: vi.fn(() => ({ member: async () => ({ workspace }), myTasks: async () => [] })),
});

describe("checkBoardToken: the token's workspace and tasks, nothing written", () => {
  it("a token the tracker takes: its workspace, last 4 and task count; no file changes", async () => {
    const { checkBoardToken } = await import("../lib/board-settings");
    const before = snapshot(root);
    const out = await checkBoardToken({ tracker: "linear", token: ` ${TOKEN} `, headers: LOCAL }, fake({ name: "Pessoal", urlKey: "pessoal" }));
    expect(out).toEqual({ ok: true, workspace: "Pessoal", last4: "WXYZ", tasks: 2 });
    expect(snapshot(root)).toEqual(before);
  });

  it("the owner first, then the shape, then the tracker; a workspace another board holds is workspace_taken", async () => {
    const { checkBoardToken } = await import("../lib/board-settings");
    const t = fake({ name: "Acme", urlKey: "acme" });
    expect(await checkBoardToken({ tracker: "linear", token: TOKEN, headers: { host: "dashboard-host.tail00000.ts.net" } }, t)).toEqual({ error: "forbidden" });
    expect(await checkBoardToken({ tracker: "jira", token: TOKEN, headers: LOCAL }, t)).toEqual({ error: "bad_input" });
    expect(await checkBoardToken({ tracker: "linear", token: "a b", headers: LOCAL }, t)).toEqual({ error: "bad_input" });
    expect(t.createLinear).not.toHaveBeenCalled();
    expect(await checkBoardToken({ tracker: "linear", token: TOKEN, headers: LOCAL }, t)).toEqual({ error: "workspace_taken" });
  });
});

describe("forgetRepo: one remembered repo of a board", () => {
  it("drops that key only; an unknown board or a visitor changes nothing", async () => {
    const { forgetRepo } = await import("../lib/boards");
    expect(await forgetRepo({ id: "gama", key: "linear:ACM", headers: LOCAL })).toEqual({ error: "unknown_board" });
    expect(await forgetRepo({ id: "acme", key: "linear:ACM", headers: { host: "dashboard-host.tail00000.ts.net" } })).toEqual({ error: "forbidden" });
    expect(await forgetRepo({ id: "acme", key: "linear:ACM", headers: LOCAL })).toEqual({ ok: true });
    expect(JSON.parse(readFileSync(settingsFile, "utf8")).boards.acme.repos).toEqual({ "linear:OPS": "/Users/dev/www/app-gama" });
  });
});

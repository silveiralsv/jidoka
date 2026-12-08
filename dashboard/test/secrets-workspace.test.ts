// JIDOKA-ENXUTO UI-PLAN (P12) · lib/secrets.ts additions: the Linear workspace of each saved token.
// - `setLinearToken(account, token, workspace?: { name, urlKey })` also stores
//   `{ "linearWorkspace": { "<account>": { name, urlKey } } }` in the same file, same modes (0700 folder, 0600 file).
//   Without a workspace, the account's old workspace is removed (a new token may belong to another workspace).
// - `linearWorkspace(account)`: `{ name, urlKey }` or null (no file, no entry, a broken entry, a file group/others can
//   read).
// - `removeLinearToken(account)` removes the token and the workspace.
// - `linearTokenStatus(account)` gains `workspace: string | null`, the workspace name.
// Every token is fake; JIDOKA_SECRETS and HOME point into a temp folder. The module is loaded per test.
import { chmodSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { realTmp } from "./runner-fixtures";

const secrets = () => import("../lib/secrets");

const TOKEN = "test-token-aaaaaaaaWXYZ";
const OTHER = "test-token-bbbbbbbbQRST";
const ACME = { name: "Acme", urlKey: "acme" };
const BETA = { name: "Beta Labs", urlKey: "beta-labs" };

let root: string;
let file: string;

const mode = (p: string) => statSync(p).mode & 0o777;
const onDisk = () => JSON.parse(readFileSync(file, "utf8"));
function writeSecrets(content: unknown, m = 0o600) {
  mkdirSync(join(file, ".."), { recursive: true, mode: 0o700 });
  writeFileSync(file, typeof content === "string" ? content : JSON.stringify(content, null, 2));
  chmodSync(file, m);
}

beforeEach(() => {
  root = realTmp("jidoka-secrets-ws-");
  mkdirSync(join(root, "home"), { recursive: true });
  file = join(root, "secrets", "secrets.json");
  vi.stubEnv("HOME", join(root, "home"));
  vi.stubEnv("JIDOKA_SECRETS", file);
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
  rmSync(root, { recursive: true, force: true });
});

describe("setLinearToken with a workspace", () => {
  it("AC23: stores the token and its workspace in the same 0600 file, in a 0700 folder", async () => {
    await (await secrets()).setLinearToken("claude-acme", TOKEN, ACME);

    expect(onDisk()).toEqual({ linear: { "claude-acme": TOKEN }, linearWorkspace: { "claude-acme": ACME } });
    expect(mode(file)).toBe(0o600);
    expect(mode(join(file, ".."))).toBe(0o700);
    expect(readdirSync(join(file, ".."))).toEqual(["secrets.json"]);
  });

  it("keeps the other accounts' tokens and workspaces and unknown top-level keys", async () => {
    writeSecrets({ version: 1, linear: { "claude-beta": OTHER }, linearWorkspace: { "claude-beta": BETA } });
    await (await secrets()).setLinearToken("claude-acme", TOKEN, ACME);

    expect(onDisk()).toEqual({
      version: 1,
      linear: { "claude-beta": OTHER, "claude-acme": TOKEN },
      linearWorkspace: { "claude-beta": BETA, "claude-acme": ACME },
    });
  });

  it("without a workspace: the account's old workspace goes, the others stay (contract fixed)", async () => {
    writeSecrets({ linear: { "claude-acme": OTHER, "claude-beta": OTHER }, linearWorkspace: { "claude-acme": ACME, "claude-beta": BETA } });
    const s = await secrets();
    await s.setLinearToken("claude-acme", TOKEN);

    expect(onDisk().linear["claude-acme"]).toBe(TOKEN);
    expect(await s.linearWorkspace("claude-acme")).toBeNull();
    expect(await s.linearWorkspace("claude-beta")).toEqual(BETA);
  });

  for (const [why, ws] of [
    ["a line break in the name", { name: "Acme\nInc", urlKey: "acme" }],
    ["an empty name", { name: "", urlKey: "acme" }],
    ["a slash in the urlKey", { name: "Acme", urlKey: "acme/issue" }],
    ["an empty urlKey", { name: "Acme", urlKey: "" }],
  ] as const)
    it(`rejects a workspace with ${why} and writes nothing (contract fixed)`, async () => {
      await expect((await secrets()).setLinearToken("claude-acme", TOKEN, ws)).rejects.toThrow();
      expect(() => statSync(file)).toThrow();
    });
});

describe("linearWorkspace", () => {
  it("returns what setLinearToken saved", async () => {
    const s = await secrets();
    await s.setLinearToken("claude-acme", TOKEN, ACME);
    expect(await s.linearWorkspace("claude-acme")).toEqual(ACME);
  });

  it("null with no file, no entry, or a broken entry", async () => {
    const s = await secrets();
    expect(await s.linearWorkspace("claude-acme")).toBeNull();
    writeSecrets({ linear: { "claude-acme": TOKEN } });
    expect(await s.linearWorkspace("claude-acme")).toBeNull();
    writeSecrets({ linear: { "claude-acme": TOKEN }, linearWorkspace: { "claude-acme": "acme" } });
    expect(await s.linearWorkspace("claude-acme")).toBeNull();
    writeSecrets({ linear: { "claude-acme": TOKEN }, linearWorkspace: "acme" });
    expect(await s.linearWorkspace("claude-acme")).toBeNull();
    writeSecrets("{ linear: ");
    expect(await s.linearWorkspace("claude-acme")).toBeNull();
  });

  it("AC23: null from a file group or others can read (same permission rule as the token)", async () => {
    writeSecrets({ linear: { "claude-acme": TOKEN }, linearWorkspace: { "claude-acme": ACME } }, 0o644);
    expect(await (await secrets()).linearWorkspace("claude-acme")).toBeNull();
  });

  it("an own key only: `__proto__` or `constructor` is never an account", async () => {
    writeSecrets({ linear: {}, linearWorkspace: { "claude-acme": ACME } });
    const s = await secrets();
    expect(await s.linearWorkspace("__proto__")).toBeNull();
    expect(await s.linearWorkspace("constructor")).toBeNull();
  });
});

describe("removeLinearToken", () => {
  it("removes the token and the workspace of that account, and keeps the others", async () => {
    writeSecrets({ version: 1, linear: { "claude-acme": TOKEN, "claude-beta": OTHER }, linearWorkspace: { "claude-acme": ACME, "claude-beta": BETA } });
    const s = await secrets();
    await s.removeLinearToken("claude-acme");

    expect(onDisk()).toEqual({ version: 1, linear: { "claude-beta": OTHER }, linearWorkspace: { "claude-beta": BETA } });
    expect(mode(file)).toBe(0o600);
    expect(await s.linearWorkspace("claude-acme")).toBeNull();
    expect(await s.linearToken("claude-acme")).toBeNull();
  });
});

describe("linearTokenStatus with the workspace", () => {
  it("AC23: set, the last 4 characters and the workspace name, nothing more of the token", async () => {
    writeSecrets({ linear: { "claude-acme": TOKEN }, linearWorkspace: { "claude-acme": ACME } });
    const st = await (await secrets()).linearTokenStatus("claude-acme");

    expect(st).toEqual({ set: true, last4: "WXYZ", workspace: "Acme", problem: null });
    const out = JSON.stringify(st);
    for (let i = 0; i + 5 <= TOKEN.length; i++) expect(out).not.toContain(TOKEN.slice(i, i + 5));
  });

  it("workspace null when none was saved, or when there is no token", async () => {
    const s = await secrets();
    expect(await s.linearTokenStatus("claude-acme")).toEqual({ set: false, last4: null, workspace: null, problem: null });
    writeSecrets({ linear: { "claude-acme": TOKEN } });
    expect(await s.linearTokenStatus("claude-acme")).toEqual({ set: true, last4: "WXYZ", workspace: null, problem: null });
  });

  it("AC23: a file group or others can read: no workspace either", async () => {
    writeSecrets({ linear: { "claude-acme": TOKEN }, linearWorkspace: { "claude-acme": ACME } }, 0o644);
    expect(await (await secrets()).linearTokenStatus("claude-acme")).toEqual({ set: false, last4: null, workspace: null, problem: "permissions" });
  });
});

describe("no logs", () => {
  it("AC23: the new functions write nothing to the console", async () => {
    const spies = (["log", "info", "warn", "error", "debug", "trace"] as const).map((k) => vi.spyOn(console, k).mockImplementation(() => {}));
    const s = await secrets();
    await s.setLinearToken("claude-acme", TOKEN, ACME);
    await s.linearWorkspace("claude-acme");
    await s.linearTokenStatus("claude-acme");
    await s.setLinearToken("claude-acme", TOKEN, { name: "x\ny", urlKey: "acme" }).catch(() => {});
    await s.removeLinearToken("claude-acme");
    for (const spy of spies) expect(spy).not.toHaveBeenCalled();
  });
});

// SHORTCUT · lib/secrets.ts: the Shortcut token of each account, in the same file as the Linear one, same rules.
// - `setShortcutToken(account, token, workspace?: { name, urlKey })`: `{ "shortcut": { "<account>": "<token>" },
//   "shortcutWorkspace": { "<account>": { name, urlKey } } }`; folder 0700, file 0600, written atomically; the same
//   account, token and workspace checks as setLinearToken; without a workspace the account's old one goes.
// - `removeShortcutToken(account)`, `shortcutToken(account)`, `shortcutWorkspace(account)`,
//   `shortcutTokenStatus(account)` -> TokenStatus `{ set, last4, workspace, problem }`.
// - A write of one tracker never changes the other's entries. A broken file is never overwritten.
// - `sessionEnvFrom(account)`: SHORTCUT_API_TOKEN = [node, <repo>/bin/jidoka-secret.mjs, "shortcut", account] when the
//   account has a Shortcut token; LINEAR_API_KEY as today.
// Every token is fake; HOME and JIDOKA_SECRETS point into a temp folder. The module is loaded per test.
import { execFileSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { realTmp } from "./runner-fixtures";

const secrets = () => import("../lib/secrets");

const TOKEN = "test-token-aaaaaaaaWXYZ"; // a Shortcut token
const OTHER = "test-token-bbbbbbbbQRST";
const LINEAR = "test-token-ccccccccMNOP"; // a Linear token
const ACME = { name: "Acme", urlKey: "acme" };
const BETA = { name: "Beta Labs", urlKey: "beta-labs" };
const SECRET_SCRIPT = fileURLToPath(new URL("../../bin/jidoka-secret.mjs", import.meta.url));

let root: string;
let home: string;
let file: string;

const mode = (p: string) => statSync(p).mode & 0o777;
const onDisk = () => JSON.parse(readFileSync(file, "utf8"));
function writeSecrets(content: unknown, m = 0o600) {
  mkdirSync(join(file, ".."), { recursive: true, mode: 0o700 });
  writeFileSync(file, typeof content === "string" ? content : JSON.stringify(content, null, 2));
  chmodSync(file, m);
}
// The module's setShortcutToken; fails when it does not exist, so a rejection below is never a TypeError of a missing export.
async function setSc() {
  const s = await secrets();
  expect(typeof s.setShortcutToken, "setShortcutToken is exported").toBe("function");
  return s;
}
async function rejection(p: Promise<unknown>): Promise<string> {
  try {
    await p;
  } catch (e) {
    return e instanceof Error ? `${e.name} ${e.message} ${String(e.stack)}` : String(e);
  }
  throw new Error("expected a rejection");
}
const holds5 = (s: string, token: string) => Array.from({ length: token.length - 4 }, (_, i) => token.slice(i, i + 5)).some((w) => s.includes(w));

beforeEach(() => {
  root = realTmp("jidoka-secrets-sc-");
  home = join(root, "home");
  mkdirSync(home, { recursive: true });
  file = join(root, "secrets", "nested", "secrets.json");
  vi.stubEnv("HOME", home);
  vi.stubEnv("JIDOKA_SECRETS", file);
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
  rmSync(root, { recursive: true, force: true });
});

describe("setShortcutToken", () => {
  it("creates the folder 0700 and the file 0600 with the token and its workspace, atomically", async () => {
    await (await secrets()).setShortcutToken("claude-acme", TOKEN, ACME);

    expect(mode(join(file, ".."))).toBe(0o700);
    expect(mode(file)).toBe(0o600);
    expect(onDisk()).toEqual({ shortcut: { "claude-acme": TOKEN }, shortcutWorkspace: { "claude-acme": ACME } });
    expect(readdirSync(join(file, ".."))).toEqual(["secrets.json"]);
  });

  it("the default file goes to ~/.config/jidoka with the same modes", async () => {
    vi.stubEnv("JIDOKA_SECRETS", "");
    await (await secrets()).setShortcutToken("claude-acme", TOKEN, ACME);
    const f = join(home, ".config", "jidoka", "secrets.json");
    expect(mode(join(home, ".config", "jidoka"))).toBe(0o700);
    expect(mode(f)).toBe(0o600);
    expect(JSON.parse(readFileSync(f, "utf8")).shortcut).toEqual({ "claude-acme": TOKEN });
  });

  it("fixes a wider mode of an existing file to 0600", async () => {
    writeSecrets({ linear: { claude: LINEAR } }, 0o644);
    await (await secrets()).setShortcutToken("claude-acme", TOKEN, ACME);
    expect(mode(file)).toBe(0o600);
  });

  it("never changes the Linear entries: linear and linearWorkspace stay exactly, for the same account too", async () => {
    const linear = { "claude-acme": LINEAR, claude: OTHER };
    const linearWorkspace = { "claude-acme": ACME, claude: BETA };
    writeSecrets({ version: 1, linear, linearWorkspace });
    await (await secrets()).setShortcutToken("claude-acme", TOKEN, ACME);

    expect(onDisk()).toEqual({ version: 1, linear, linearWorkspace, shortcut: { "claude-acme": TOKEN }, shortcutWorkspace: { "claude-acme": ACME } });
  });

  it("a file with only a linear map gets no linearWorkspace key from a Shortcut write", async () => {
    writeSecrets({ linear: { "claude-acme": LINEAR } });
    await (await secrets()).setShortcutToken("claude-acme", TOKEN, ACME);
    expect(onDisk().linear).toEqual({ "claude-acme": LINEAR });
    expect("linearWorkspace" in onDisk()).toBe(false);
  });

  it("keeps the other accounts' Shortcut tokens and workspaces, and replaces the account's own", async () => {
    writeSecrets({ shortcut: { "claude-acme": "test-token-oldoldoldOLDX", "claude-beta": OTHER }, shortcutWorkspace: { "claude-acme": { name: "Old", urlKey: "old" }, "claude-beta": BETA } });
    await (await secrets()).setShortcutToken("claude-acme", TOKEN, ACME);

    expect(onDisk()).toEqual({ shortcut: { "claude-acme": TOKEN, "claude-beta": OTHER }, shortcutWorkspace: { "claude-acme": ACME, "claude-beta": BETA } });
  });

  it("without a workspace: the account's old Shortcut workspace goes, the others stay", async () => {
    writeSecrets({ shortcut: { "claude-acme": OTHER, "claude-beta": OTHER }, shortcutWorkspace: { "claude-acme": ACME, "claude-beta": BETA } });
    const s = await secrets();
    await s.setShortcutToken("claude-acme", TOKEN);
    expect(await s.shortcutToken("claude-acme")).toBe(TOKEN);
    expect(await s.shortcutWorkspace("claude-acme")).toBeNull();
    expect(await s.shortcutWorkspace("claude-beta")).toEqual(BETA);
  });

  it("trims the token; accepts a token of exactly 512 characters and an sct_ token", async () => {
    const s = await secrets();
    await s.setShortcutToken("claude-acme", `  ${TOKEN}\n`);
    expect(onDisk().shortcut["claude-acme"]).toBe(TOKEN);
    const long = `test-token-${"a".repeat(501)}`;
    await s.setShortcutToken("claude-acme", long);
    expect(onDisk().shortcut["claude-acme"]).toBe(long);
    await s.setShortcutToken("claude-acme", "sct_test_fake");
    expect(onDisk().shortcut["claude-acme"]).toBe("sct_test_fake");
  });

  for (const [why, token] of [
    ["empty", ""],
    ["only whitespace", "   \n"],
    ["a space inside", "test-token aaaaWXYZ"],
    ["a newline inside", "test-token\naaaaWXYZ"],
    ["a NUL inside", "test-token\u0000aaaaWXYZ"],
    ["an escape inside", "test-token\u001b[31maaaaWXYZ"],
    ["513 characters", `test-token-${"a".repeat(502)}`],
  ] as const)
    it(`rejects a token with ${why}, writes nothing, and the error does not carry the token`, async () => {
      const msg = await rejection((await setSc()).setShortcutToken("claude-acme", token));
      expect(existsSync(file)).toBe(false);
      const core = token.trim();
      if (core.length > 8) expect(msg).not.toContain(core.slice(-8));
    });

  for (const account of ["", "Acme", "-acme", "__proto__", "constructor ", "acme/../x", "../acme", "acme.json"])
    it(`rejects the account name ${JSON.stringify(account)} and writes nothing`, async () => {
      const msg = await rejection((await setSc()).setShortcutToken(account, TOKEN));
      expect(existsSync(file)).toBe(false);
      expect(msg).not.toContain(TOKEN);
    });

  for (const [why, ws] of [
    ["a line break in the name", { name: "Acme\nInc", urlKey: "acme" }],
    ["an empty name", { name: "", urlKey: "acme" }],
    ["a slash in the urlKey", { name: "Acme", urlKey: "acme/story" }],
    ["an empty urlKey", { name: "Acme", urlKey: "" }],
  ] as const)
    it(`rejects a workspace with ${why} and writes nothing`, async () => {
      await expect((await setSc()).setShortcutToken("claude-acme", TOKEN, ws)).rejects.toThrow();
      expect(existsSync(file)).toBe(false);
    });

  for (const [why, content] of [
    ["not JSON", "{ linear: "],
    ["a JSON array", "[]"],
    ["shortcut is a string", JSON.stringify({ linear: { "claude-acme": LINEAR }, shortcut: "x" })],
    ["shortcut is an array", JSON.stringify({ shortcut: [] })],
  ] as const)
    it(`a broken file (${why}) is never overwritten: setShortcutToken rejects without the token, removeShortcutToken leaves it`, async () => {
      writeSecrets(content);
      const before = readFileSync(file, "utf8");
      const s = await setSc();
      const msg = await rejection(s.setShortcutToken("claude-acme", TOKEN, ACME));
      expect(msg).not.toContain(TOKEN);
      expect(readFileSync(file, "utf8")).toBe(before);
      await s.removeShortcutToken("claude-acme").catch(() => {});
      expect(readFileSync(file, "utf8")).toBe(before);
    });

  it("when the write fails (the folder is a file), the error does not carry the token", async () => {
    mkdirSync(join(root, "blocked"), { recursive: true });
    writeFileSync(join(root, "blocked", "not-a-dir"), "x");
    vi.stubEnv("JIDOKA_SECRETS", join(root, "blocked", "not-a-dir", "secrets.json"));
    expect(await rejection((await setSc()).setShortcutToken("claude-acme", TOKEN))).not.toContain(TOKEN);
  });
});

describe("removeShortcutToken", () => {
  it("removes the account's Shortcut token and workspace; the other accounts and every Linear entry stay", async () => {
    const linear = { "claude-acme": LINEAR };
    const linearWorkspace = { "claude-acme": ACME };
    writeSecrets({ linear, linearWorkspace, shortcut: { "claude-acme": TOKEN, "claude-beta": OTHER }, shortcutWorkspace: { "claude-acme": ACME, "claude-beta": BETA } });
    const s = await secrets();
    await s.removeShortcutToken("claude-acme");

    const disk = onDisk();
    expect(disk.linear).toEqual(linear);
    expect(disk.linearWorkspace).toEqual(linearWorkspace);
    expect(disk.shortcut).toEqual({ "claude-beta": OTHER });
    expect(disk.shortcutWorkspace).toEqual({ "claude-beta": BETA });
    expect(mode(file)).toBe(0o600);
    expect(await s.shortcutToken("claude-acme")).toBeNull();
    expect(await s.linearToken("claude-acme")).toBe(LINEAR);
  });

  it("resolves when there is no file, and creates none", async () => {
    await expect((await secrets()).removeShortcutToken("claude-acme")).resolves.toBeUndefined();
    expect(existsSync(file)).toBe(false);
  });
});

describe("shortcutToken and shortcutWorkspace", () => {
  it("read back what setShortcutToken wrote; the Linear token of the same account is a different value", async () => {
    writeSecrets({ linear: { "claude-acme": LINEAR } });
    const s = await secrets();
    await s.setShortcutToken("claude-acme", TOKEN, ACME);
    expect(await s.shortcutToken("claude-acme")).toBe(TOKEN);
    expect(await s.shortcutWorkspace("claude-acme")).toEqual(ACME);
    expect(await s.linearToken("claude-acme")).toBe(LINEAR);
  });

  it("null with no file, no entry, or no shortcut key", async () => {
    const s = await secrets();
    expect(await s.shortcutToken("claude-acme")).toBeNull();
    writeSecrets({ linear: { "claude-acme": LINEAR }, linearWorkspace: { "claude-acme": ACME } });
    expect(await s.shortcutToken("claude-acme")).toBeNull();
    expect(await s.shortcutWorkspace("claude-acme")).toBeNull();
    writeSecrets({ shortcut: { claude: OTHER } });
    expect(await s.shortcutToken("claude-acme")).toBeNull();
  });

  for (const [why, content] of [
    ["not JSON", "{ shortcut: "],
    ["a JSON array", "[]"],
    ["shortcut is a string", JSON.stringify({ shortcut: TOKEN })],
    ["the entry is a number", JSON.stringify({ shortcut: { "claude-acme": 42 } })],
  ] as const)
    it(`null when the file is broken (${why})`, async () => {
      writeSecrets(content);
      expect(await (await secrets()).shortcutToken("claude-acme")).toBeNull();
    });

  for (const m of [0o644, 0o640, 0o604])
    it(`refuses a file with mode 0${m.toString(8)}: no token, no workspace`, async () => {
      writeSecrets({ shortcut: { "claude-acme": TOKEN }, shortcutWorkspace: { "claude-acme": ACME } }, m);
      const s = await secrets();
      expect(await s.shortcutToken("claude-acme")).toBeNull();
      expect(await s.shortcutWorkspace("claude-acme")).toBeNull();
    });

  it("a 0400 file is fine", async () => {
    writeSecrets({ shortcut: { "claude-acme": TOKEN } }, 0o400);
    expect(await (await secrets()).shortcutToken("claude-acme")).toBe(TOKEN);
  });

  it("a workspace without a token is null", async () => {
    writeSecrets({ shortcut: {}, shortcutWorkspace: { "claude-acme": ACME } });
    expect(await (await secrets()).shortcutWorkspace("claude-acme")).toBeNull();
  });

  it("an own key only: `__proto__` or `constructor` is never an account", async () => {
    writeSecrets({ shortcut: { "claude-acme": TOKEN }, shortcutWorkspace: { "claude-acme": ACME } });
    const s = await secrets();
    for (const a of ["__proto__", "constructor", "toString", "hasOwnProperty"]) {
      expect(await s.shortcutToken(a), a).toBeNull();
      expect(await s.shortcutWorkspace(a), a).toBeNull();
      expect((await s.shortcutTokenStatus(a)).set, a).toBe(false);
    }
  });
});

describe("shortcutTokenStatus", () => {
  it("set, the last 4 characters and the workspace name, nothing more of the token", async () => {
    writeSecrets({ shortcut: { "claude-acme": TOKEN }, shortcutWorkspace: { "claude-acme": ACME } });
    const st = await (await secrets()).shortcutTokenStatus("claude-acme");
    expect(st).toEqual({ set: true, last4: "WXYZ", workspace: "Acme", problem: null });
    expect(holds5(JSON.stringify(st), TOKEN)).toBe(false);
  });

  it("a token of 4 characters or fewer shows last4 null", async () => {
    writeSecrets({ shortcut: { "claude-acme": "WXYZ" } });
    expect(await (await secrets()).shortcutTokenStatus("claude-acme")).toEqual({ set: true, last4: null, workspace: null, problem: null });
  });

  it("no file or no entry: not set, no problem; a Linear token alone does not count", async () => {
    const s = await secrets();
    expect(await s.shortcutTokenStatus("claude-acme")).toEqual({ set: false, last4: null, workspace: null, problem: null });
    writeSecrets({ linear: { "claude-acme": LINEAR }, linearWorkspace: { "claude-acme": ACME } });
    expect(await s.shortcutTokenStatus("claude-acme")).toEqual({ set: false, last4: null, workspace: null, problem: null });
  });

  it("a broken file: problem broken; a file others can read: problem permissions", async () => {
    const s = await secrets();
    writeSecrets("{ shortcut: ");
    expect(await s.shortcutTokenStatus("claude-acme")).toEqual({ set: false, last4: null, workspace: null, problem: "broken" });
    writeSecrets({ shortcut: { "claude-acme": TOKEN } }, 0o644);
    expect(await s.shortcutTokenStatus("claude-acme")).toEqual({ set: false, last4: null, workspace: null, problem: "permissions" });
  });
});

describe("sessionEnvFrom with Shortcut", () => {
  const cmd = (what: string, account: string) => [process.execPath, SECRET_SCRIPT, what, account];

  it("a Shortcut-only account gets exactly SHORTCUT_API_TOKEN", async () => {
    writeSecrets({ shortcut: { "claude-acme": TOKEN } });
    expect(await (await secrets()).sessionEnvFrom("claude-acme")).toEqual({ SHORTCUT_API_TOKEN: cmd("shortcut", "claude-acme") });
  });

  it("an account with both tokens gets both variables", async () => {
    writeSecrets({ linear: { "claude-acme": LINEAR }, shortcut: { "claude-acme": TOKEN } });
    expect(await (await secrets()).sessionEnvFrom("claude-acme")).toEqual({
      LINEAR_API_KEY: cmd("linear", "claude-acme"),
      SHORTCUT_API_TOKEN: cmd("shortcut", "claude-acme"),
    });
  });

  it("an account with neither gets {}; another account's Shortcut token gives it nothing", async () => {
    writeSecrets({ shortcut: { claude: TOKEN } });
    expect(await (await secrets()).sessionEnvFrom("claude-acme")).toEqual({});
  });

  it("a file others can read gives {}", async () => {
    writeSecrets({ linear: { "claude-acme": LINEAR }, shortcut: { "claude-acme": TOKEN } }, 0o644);
    expect(await (await secrets()).sessionEnvFrom("claude-acme")).toEqual({});
  });

  it("the result never holds 5 characters of either token", async () => {
    writeSecrets({ linear: { "claude-acme": LINEAR }, shortcut: { "claude-acme": TOKEN } });
    const env = await (await secrets()).sessionEnvFrom("claude-acme");
    expect(Object.keys(env).sort()).toEqual(["LINEAR_API_KEY", "SHORTCUT_API_TOKEN"]);
    const out = JSON.stringify(env);
    expect(holds5(out, TOKEN)).toBe(false);
    expect(holds5(out, LINEAR)).toBe(false);
  });

  it("the command, run with the same JIDOKA_SECRETS, prints the Shortcut token", async () => {
    writeSecrets({ linear: { "claude-acme": LINEAR }, shortcut: { "claude-acme": TOKEN } });
    const [bin, ...args] = (await (await secrets()).sessionEnvFrom("claude-acme")).SHORTCUT_API_TOKEN;
    const out = execFileSync(bin, args, { env: { PATH: process.env.PATH ?? "", HOME: home, JIDOKA_SECRETS: file } as unknown as NodeJS.ProcessEnv, encoding: "utf8" });
    expect(out).toBe(TOKEN);
  });
});

describe("no logs", () => {
  it("the Shortcut functions write nothing to the console", async () => {
    const spies = (["log", "info", "warn", "error", "debug", "trace"] as const).map((k) => vi.spyOn(console, k).mockImplementation(() => {}));
    const s = await secrets();
    await s.setShortcutToken("claude-acme", TOKEN, ACME);
    await s.shortcutToken("claude-acme");
    await s.shortcutWorkspace("claude-acme");
    await s.shortcutTokenStatus("claude-acme");
    await s.sessionEnvFrom("claude-acme");
    await s.setShortcutToken("claude-acme", "bad token").catch(() => {});
    await s.removeShortcutToken("claude-acme");
    writeSecrets("{ shortcut: ");
    await s.shortcutToken("claude-acme");
    for (const spy of spies) expect(spy).not.toHaveBeenCalled();
  });
});

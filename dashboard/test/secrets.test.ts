// JIDOKA-ENXUTO P12 · lib/secrets.ts: the only module that touches the Linear token file.
// - `secretsFile()`: JIDOKA_SECRETS (`~` expanded; empty = unset, as in paths.ts), else ~/.config/jidoka/secrets.json.
//   Read from env at call time. Shape on disk: `{ "linear": { "<account>": "<token>" } }`.
// - `setLinearToken(account, token)`: folder 0700, file written atomically with mode 0600 (a wider mode is fixed);
//   keeps the other accounts and unknown top-level keys; trims the token; rejects an empty token, whitespace or control
//   characters inside, more than 512 characters, and an account name outside `^[a-z0-9][a-z0-9_-]*$`.
// - `removeLinearToken(account)`: deletes that entry (resolves when there is no file).
// - `linearToken(account)`: the token, or null (no file, no entry, broken file, or a file group/others can read).
// - `linearTokenStatus(account)`: `{ set, last4, problem }`, the only thing a screen shows.
// - `sessionEnvFrom(account)`: `{ LINEAR_API_KEY: [node, <repo>/bin/jidoka-secret.mjs, "linear", account] }` for an
//   account with a usable token, else `{}`: the session runs that command at start, so the token is never an argument.
// Every token here is fake. HOME and JIDOKA_SECRETS always point into a temp folder: no test reads a real file.
// The module is loaded per test, so each test fails on its own until the module exists.
import { chmodSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { realTmp } from "./runner-fixtures";

const secrets = () => import("../lib/secrets");

const TOKEN = "test-token-aaaaaaaaWXYZ";
const OTHER = "test-token-bbbbbbbbQRST";
const REPO = fileURLToPath(new URL("../../", import.meta.url));
const SECRET_SCRIPT = fileURLToPath(new URL("../../bin/jidoka-secret.mjs", import.meta.url));

let root: string;
let home: string;
let file: string; // the JIDOKA_SECRETS file of each test

const mode = (p: string) => statSync(p).mode & 0o777;
const onDisk = () => JSON.parse(readFileSync(file, "utf8"));
function writeSecrets(content: unknown, m = 0o600) {
  mkdirSync(join(file, ".."), { recursive: true, mode: 0o700 });
  writeFileSync(file, typeof content === "string" ? content : JSON.stringify(content, null, 2));
  chmodSync(file, m);
}
// Every message of a rejection: none may carry the token.
async function rejection(p: Promise<unknown>): Promise<string> {
  try {
    await p;
  } catch (e) {
    return e instanceof Error ? `${e.name} ${e.message} ${String(e.stack)}` : String(e);
  }
  throw new Error("expected a rejection");
}

beforeEach(() => {
  root = realTmp("jidoka-secrets-");
  home = join(root, "home");
  mkdirSync(home, { recursive: true });
  file = join(root, "secrets", "nested", "secrets.json");
  vi.stubEnv("HOME", home);
  vi.stubEnv("JIDOKA_SECRETS", file);
  vi.stubEnv("JIDOKA_WORKFLOWS", join(root, "workflows"));
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
  rmSync(root, { recursive: true, force: true });
});

describe("secretsFile", () => {
  it("AC23: JIDOKA_SECRETS when set", async () => {
    expect((await secrets()).secretsFile()).toBe(file);
  });

  it("AC23: JIDOKA_SECRETS with `~/` is expanded against HOME", async () => {
    vi.stubEnv("JIDOKA_SECRETS", "~/vault/secrets.json");
    expect((await secrets()).secretsFile()).toBe(join(home, "vault", "secrets.json"));
  });

  it("AC23: unset (empty) gives ~/.config/jidoka/secrets.json: outside the repository and outside the workflows root", async () => {
    vi.stubEnv("JIDOKA_SECRETS", "");
    const f = (await secrets()).secretsFile();
    expect(f).toBe(join(home, ".config", "jidoka", "secrets.json"));
    expect(f.startsWith(REPO)).toBe(false);
    expect(f.startsWith(join(root, "workflows"))).toBe(false);
  });
});

describe("setLinearToken", () => {
  it("AC23: creates the folder with mode 0700 and the file with mode 0600, shape { linear: { <account>: <token> } }", async () => {
    await (await secrets()).setLinearToken("claude-acme", TOKEN);

    expect(mode(join(file, ".."))).toBe(0o700);
    expect(mode(file)).toBe(0o600);
    expect(onDisk()).toEqual({ linear: { "claude-acme": TOKEN } });
  });

  it("AC23: the default file goes to ~/.config/jidoka with the same modes", async () => {
    vi.stubEnv("JIDOKA_SECRETS", "");
    await (await secrets()).setLinearToken("claude-acme", TOKEN);

    const f = join(home, ".config", "jidoka", "secrets.json");
    expect(mode(join(home, ".config", "jidoka"))).toBe(0o700);
    expect(mode(f)).toBe(0o600);
    expect(JSON.parse(readFileSync(f, "utf8"))).toEqual({ linear: { "claude-acme": TOKEN } });
  });

  it("AC23: writes atomically: only secrets.json is left in the folder", async () => {
    const s = await secrets();
    await s.setLinearToken("claude-acme", TOKEN);
    await s.setLinearToken("claude", OTHER);

    expect(readdirSync(join(file, ".."))).toEqual(["secrets.json"]);
  });

  it("AC23: fixes a wider mode of an existing file to 0600 and keeps what was in it", async () => {
    writeSecrets({ linear: { claude: OTHER } }, 0o644);
    await (await secrets()).setLinearToken("claude-acme", TOKEN);

    expect(mode(file)).toBe(0o600);
    expect(onDisk()).toEqual({ linear: { claude: OTHER, "claude-acme": TOKEN } });
  });

  it("keeps the other accounts' tokens and unknown top-level keys, and replaces the account's own token", async () => {
    writeSecrets({ version: 1, other: { keep: true }, linear: { claude: OTHER, "claude-acme": "test-token-oldoldoldOLDX" } });
    await (await secrets()).setLinearToken("claude-acme", TOKEN);

    expect(onDisk()).toEqual({ version: 1, other: { keep: true }, linear: { claude: OTHER, "claude-acme": TOKEN } });
  });

  it("trims the token", async () => {
    await (await secrets()).setLinearToken("claude-acme", `  ${TOKEN}\n`);
    expect(onDisk().linear["claude-acme"]).toBe(TOKEN);
  });

  it("accepts a token of exactly 512 characters", async () => {
    const long = `test-token-${"a".repeat(501)}`;
    await (await secrets()).setLinearToken("claude-acme", long);
    expect(onDisk().linear["claude-acme"]).toBe(long);
  });

  const badTokens: [string, string][] = [
    ["empty", ""],
    ["only whitespace", "   \n"],
    ["a space inside", "test-token aaaaWXYZ"],
    ["a tab inside", "test-token\taaaaWXYZ"],
    ["a newline inside", "test-token\naaaaWXYZ"],
    ["a NUL inside", "test-token\u0000aaaaWXYZ"],
    ["a DEL inside", "test-token\u007faaaaWXYZ"],
    ["an escape inside", "test-token\u001b[31maaaaWXYZ"],
    ["513 characters", `test-token-${"a".repeat(502)}`],
  ];
  for (const [why, token] of badTokens)
    it(`AC23: rejects a token with ${why}, writes nothing, and the error does not carry the token`, async () => {
      const msg = await rejection((await secrets()).setLinearToken("claude-acme", token));

      expect(existsSync(file)).toBe(false);
      const core = token.trim();
      if (core) expect(msg).not.toContain(core);
      if (core.length > 8) expect(msg).not.toContain(core.slice(-8));
    });

  for (const account of ["", "Acme", "-acme", "_acme", "acme corp", "acme/../x", "../acme", "acme.json", "ácme"])
    it(`rejects the account name ${JSON.stringify(account)} and writes nothing`, async () => {
      const msg = await rejection((await secrets()).setLinearToken(account, TOKEN));

      expect(existsSync(file)).toBe(false);
      expect(msg).not.toContain(TOKEN);
    });

  it("accepts account names like claude, claude-acme, claude_acme2, 0acme", async () => {
    const s = await secrets();
    for (const a of ["claude", "claude-acme", "claude_acme2", "0acme"]) await s.setLinearToken(a, TOKEN);
    expect(Object.keys(onDisk().linear).sort()).toEqual(["0acme", "claude", "claude-acme", "claude_acme2"]);
  });

  it("AC23: when the write fails (the folder is a file), the error does not carry the token", async () => {
    mkdirSync(join(root, "blocked"), { recursive: true });
    writeFileSync(join(root, "blocked", "not-a-dir"), "x");
    vi.stubEnv("JIDOKA_SECRETS", join(root, "blocked", "not-a-dir", "secrets.json"));

    const msg = await rejection((await secrets()).setLinearToken("claude-acme", TOKEN));
    expect(msg).not.toContain(TOKEN);
  });
});

describe("removeLinearToken", () => {
  it("deletes the account's entry and keeps the rest, mode 0600", async () => {
    writeSecrets({ version: 1, linear: { claude: OTHER, "claude-acme": TOKEN } });
    const s = await secrets();
    await s.removeLinearToken("claude-acme");

    expect(onDisk()).toEqual({ version: 1, linear: { claude: OTHER } });
    expect(mode(file)).toBe(0o600);
    expect(await s.linearToken("claude-acme")).toBeNull();
    expect(await s.linearToken("claude")).toBe(OTHER);
  });

  it("resolves when there is no file", async () => {
    await expect((await secrets()).removeLinearToken("claude-acme")).resolves.toBeUndefined();
  });
});

describe("linearToken", () => {
  it("returns the account's token from a 0600 file", async () => {
    writeSecrets({ linear: { claude: OTHER, "claude-acme": TOKEN } });
    const s = await secrets();
    expect(await s.linearToken("claude-acme")).toBe(TOKEN);
    expect(await s.linearToken("claude")).toBe(OTHER);
  });

  it("reads back what setLinearToken wrote", async () => {
    const s = await secrets();
    await s.setLinearToken("claude-acme", TOKEN);
    expect(await s.linearToken("claude-acme")).toBe(TOKEN);
  });

  it("null when the file is missing", async () => {
    expect(await (await secrets()).linearToken("claude-acme")).toBeNull();
  });

  it("null when the account has no entry, or the file has no linear key", async () => {
    writeSecrets({ linear: { claude: OTHER } });
    expect(await (await secrets()).linearToken("claude-acme")).toBeNull();
    writeSecrets({ version: 1 });
    expect(await (await secrets()).linearToken("claude-acme")).toBeNull();
  });

  for (const [why, content] of [
    ["not JSON", "{ linear: "],
    ["a JSON array", "[]"],
    ["linear is a string", JSON.stringify({ linear: TOKEN })],
    ["the entry is a number", JSON.stringify({ linear: { "claude-acme": 42 } })],
  ] as const)
    it(`null when the file is broken (${why})`, async () => {
      writeSecrets(content);
      expect(await (await secrets()).linearToken("claude-acme")).toBeNull();
    });

  for (const m of [0o644, 0o640, 0o604, 0o660, 0o666])
    it(`AC23: refuses a file with mode 0${m.toString(8)} (group or others can read it): null`, async () => {
      writeSecrets({ linear: { "claude-acme": TOKEN } }, m);
      expect(await (await secrets()).linearToken("claude-acme")).toBeNull();
    });

  it("a 0400 file is fine (only the owner can read it)", async () => {
    writeSecrets({ linear: { "claude-acme": TOKEN } }, 0o400);
    expect(await (await secrets()).linearToken("claude-acme")).toBe(TOKEN);
  });
});

describe("linearTokenStatus", () => {
  it("AC23: a saved token shows set and only its last 4 characters", async () => {
    writeSecrets({ linear: { "claude-acme": TOKEN } });
    const st = await (await secrets()).linearTokenStatus("claude-acme");

    expect(st).toEqual({ set: true, last4: "WXYZ", workspace: null, problem: null });
  });

  it("AC23: nothing the status returns holds more than the last 4 characters of the token", async () => {
    writeSecrets({ linear: { "claude-acme": TOKEN } });
    const out = JSON.stringify(await (await secrets()).linearTokenStatus("claude-acme"));

    for (let i = 0; i + 5 <= TOKEN.length; i++) expect(out).not.toContain(TOKEN.slice(i, i + 5));
  });

  for (const short of ["WXYZ", "XYZ", "Z"])
    it(`AC23: a token of ${short.length} characters shows last4 null`, async () => {
      writeSecrets({ linear: { "claude-acme": short } });
      const st = await (await secrets()).linearTokenStatus("claude-acme");

      expect(st).toEqual({ set: true, last4: null, workspace: null, problem: null });
      expect(JSON.stringify(st)).not.toContain(short);
    });

  it("AC23: a token of 5 characters shows its last 4", async () => {
    writeSecrets({ linear: { "claude-acme": "VWXYZ" } });
    expect(await (await secrets()).linearTokenStatus("claude-acme")).toEqual({ set: true, last4: "WXYZ", workspace: null, problem: null });
  });

  it("no file, or no entry: not set, no problem", async () => {
    const s = await secrets();
    expect(await s.linearTokenStatus("claude-acme")).toEqual({ set: false, last4: null, workspace: null, problem: null });
    writeSecrets({ linear: { claude: OTHER } });
    expect(await s.linearTokenStatus("claude-acme")).toEqual({ set: false, last4: null, workspace: null, problem: null });
  });

  it("a broken file: not set, problem broken", async () => {
    writeSecrets("{ linear: ");
    expect(await (await secrets()).linearTokenStatus("claude-acme")).toEqual({ set: false, last4: null, workspace: null, problem: "broken" });
  });

  it("AC23: a file group or others can read: refused, problem permissions, no characters of the token", async () => {
    writeSecrets({ linear: { "claude-acme": TOKEN } }, 0o644);
    const st = await (await secrets()).linearTokenStatus("claude-acme");

    expect(st).toEqual({ set: false, last4: null, workspace: null, problem: "permissions" });
  });
});

describe("sessionEnvFrom", () => {
  const cmd = (account: string) => [process.execPath, SECRET_SCRIPT, "linear", account];

  it("AC25: an account with a token gets the command that prints it, the other account gets nothing", async () => {
    writeSecrets({ linear: { "claude-acme": TOKEN } });
    const s = await secrets();

    expect(await s.sessionEnvFrom("claude-acme")).toEqual({ LINEAR_API_KEY: cmd("claude-acme") });
    expect(await s.sessionEnvFrom("claude")).toEqual({});
  });

  it("AC23: the result never holds the token or any 5 characters of it", async () => {
    writeSecrets({ linear: { "claude-acme": TOKEN } });
    const out = JSON.stringify(await (await secrets()).sessionEnvFrom("claude-acme"));

    for (let i = 0; i + 5 <= TOKEN.length; i++) expect(out).not.toContain(TOKEN.slice(i, i + 5));
  });

  it("AC25: the command, run with the same JIDOKA_SECRETS, prints the token", async () => {
    writeSecrets({ linear: { "claude-acme": TOKEN } });
    const [bin, ...args] = (await (await secrets()).sessionEnvFrom("claude-acme")).LINEAR_API_KEY;

    expect(existsSync(args[0])).toBe(true);
    const out = execFileSync(bin, args, { env: { PATH: process.env.PATH ?? "", HOME: home, JIDOKA_SECRETS: file } as unknown as NodeJS.ProcessEnv, encoding: "utf8" });
    expect(out).toBe(TOKEN);
  });

  it("AC25: no file gives {}", async () => {
    expect(await (await secrets()).sessionEnvFrom("claude-acme")).toEqual({});
  });

  it("AC25: a broken file gives {}", async () => {
    writeSecrets("{ linear: ");
    expect(await (await secrets()).sessionEnvFrom("claude-acme")).toEqual({});
  });

  it("AC25: a file group or others can read gives {} (the token is refused)", async () => {
    writeSecrets({ linear: { "claude-acme": TOKEN } }, 0o644);
    expect(await (await secrets()).sessionEnvFrom("claude-acme")).toEqual({});
  });

  it("AC23: sessionEnv, which returned the token itself, is gone", async () => {
    expect((await secrets()) as Record<string, unknown>).not.toHaveProperty("sessionEnv");
  });
});

describe("no logs", () => {
  it("AC23: no function of the module writes to the console", async () => {
    const spies = (["log", "info", "warn", "error", "debug", "trace"] as const).map((k) => vi.spyOn(console, k).mockImplementation(() => {}));
    const s = await secrets();

    await s.setLinearToken("claude-acme", TOKEN);
    await s.linearToken("claude-acme");
    await s.linearTokenStatus("claude-acme");
    await s.sessionEnvFrom("claude-acme");
    await s.setLinearToken("claude-acme", "bad token").catch(() => {});
    chmodSync(file, 0o644);
    await s.linearToken("claude-acme");
    await s.linearTokenStatus("claude-acme");
    writeSecrets("{ linear: ");
    await s.linearToken("claude-acme");
    await s.removeLinearToken("claude-acme").catch(() => {});

    for (const spy of spies) expect(spy).not.toHaveBeenCalled();
  });
});

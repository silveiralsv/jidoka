// JIDOKA-TASKS B1 · lib/secrets.ts, the token side of a board (RF6, RNF2, AC12).
// - File shape: `boards: { <id>: { linear?: { token, workspace: { name, urlKey } }, shortcut?: { ... } } }`, next to the
//   per-account maps, with the same file rules: folder 0700, file 0600 written atomically, a file group or others can
//   read is refused, a broken file is never overwritten, no error carries a token, nothing is logged.
// - `setBoardToken(board, tracker, token, workspace)`, `removeBoardToken(board, tracker)`, `boardToken(board, tracker)`
//   -> string | null, `boardWorkspace(board, tracker)` -> Workspace | null, `boardTokenStatus(board, tracker)` ->
//   TokenStatus `{ set, last4, workspace, problem }`. A board id is `^[a-z0-9][a-z0-9-]*$`.
// - A board write never changes the per-account maps, and the reverse (the reverse is in boards-safety.test.ts).
// - `sessionEnvFrom(account)`: an account in a board (settings.json `boards`) whose board has that tracker's token gets
//   the variable; the command stays `[node, bin/jidoka-secret.mjs, <tracker>, <account>]` and prints the board's token.
// Every token is fake; HOME, JIDOKA_SECRETS and JIDOKA_WORKFLOWS point into a temp folder. The module is loaded per test.
import { execFileSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { realTmp } from "./runner-fixtures";

const secrets = () => import("../lib/secrets");

const TOKEN = "test-token-aaaaaaaaWXYZ";
const OTHER = "test-token-bbbbbbbbQRST";
const ACME = { name: "Acme", urlKey: "acme" };
const GAMA = { name: "Gama", urlKey: "gama" };
const SECRET_SCRIPT = fileURLToPath(new URL("../../bin/jidoka-secret.mjs", import.meta.url));

let root: string;
let home: string;
let file: string;
let W: string;

const mode = (p: string) => statSync(p).mode & 0o777;
const onDisk = () => JSON.parse(readFileSync(file, "utf8"));
function writeSecrets(content: unknown, m = 0o600) {
  mkdirSync(join(file, ".."), { recursive: true, mode: 0o700 });
  writeFileSync(file, typeof content === "string" ? content : JSON.stringify(content, null, 2));
  chmodSync(file, m);
}
function writeSettings(content: unknown) {
  mkdirSync(W, { recursive: true });
  writeFileSync(join(W, "settings.json"), JSON.stringify(content, null, 2));
}
const holds5 = (s: string, token: string) => Array.from({ length: token.length - 4 }, (_, i) => token.slice(i, i + 5)).some((w) => s.includes(w));
// An error message may say "token"; it may not carry the token or its last 8 characters.
const leaks = (msg: string, token: string) => msg.includes(token) || msg.includes(token.slice(-8));
// The module with the board functions; fails when they do not exist, so a rejection below is never a TypeError of a
// missing export.
async function mod() {
  const s = await secrets();
  for (const f of ["setBoardToken", "removeBoardToken", "boardToken", "boardWorkspace", "boardTokenStatus"])
    expect(typeof (s as Record<string, unknown>)[f], `${f} is exported`).toBe("function");
  return s as typeof s & Record<string, (...a: unknown[]) => Promise<unknown>>;
}
async function rejection(p: Promise<unknown>): Promise<string> {
  try {
    await p;
  } catch (e) {
    return e instanceof Error ? `${e.name} ${e.message} ${String(e.stack)}` : String(e);
  }
  throw new Error("expected a rejection");
}

beforeEach(() => {
  root = realTmp("jidoka-secrets-boards-");
  home = join(root, "home");
  mkdirSync(home, { recursive: true });
  file = join(root, "secrets", "nested", "secrets.json");
  W = join(root, "workflows");
  mkdirSync(W, { recursive: true });
  vi.stubEnv("HOME", home);
  vi.stubEnv("JIDOKA_SECRETS", file);
  vi.stubEnv("JIDOKA_WORKFLOWS", W);
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
  rmSync(root, { recursive: true, force: true });
});

describe("setBoardToken", () => {
  it("AC12: creates the folder 0700 and the file 0600, shape boards.<id>.<tracker> = { token, workspace }", async () => {
    await (await mod()).setBoardToken("acme", "linear", TOKEN, ACME);

    expect(mode(join(file, ".."))).toBe(0o700);
    expect(mode(file)).toBe(0o600);
    expect(onDisk()).toEqual({ boards: { acme: { linear: { token: TOKEN, workspace: ACME } } } });
  });

  it("writes atomically: only secrets.json is left in the folder", async () => {
    const s = await mod();
    await s.setBoardToken("acme", "linear", TOKEN, ACME);
    await s.setBoardToken("gama", "shortcut", OTHER, GAMA);
    expect(readdirSync(join(file, ".."))).toEqual(["secrets.json"]);
  });

  it("AC12: fixes a wider mode of an existing file to 0600", async () => {
    writeSecrets({ linear: { claude: OTHER } }, 0o644);
    await (await mod()).setBoardToken("acme", "linear", TOKEN, ACME);
    expect(mode(file)).toBe(0o600);
  });

  it("never changes the per-account maps, other boards, the board's other tracker or unknown keys", async () => {
    const before = {
      version: 1,
      linear: { "claude-acme": OTHER },
      linearWorkspace: { "claude-acme": ACME },
      shortcut: { "claude-gama": OTHER },
      shortcutWorkspace: { "claude-gama": GAMA },
      boards: { acme: { shortcut: { token: OTHER, workspace: GAMA } }, gama: { shortcut: { token: OTHER, workspace: GAMA } } },
    };
    writeSecrets(before);
    await (await mod()).setBoardToken("acme", "linear", TOKEN, ACME);

    expect(onDisk()).toEqual({
      ...before,
      boards: { acme: { shortcut: { token: OTHER, workspace: GAMA }, linear: { token: TOKEN, workspace: ACME } }, gama: before.boards.gama },
    });
  });

  it("replaces the board's token and workspace of that tracker; trims the token", async () => {
    writeSecrets({ boards: { acme: { linear: { token: OTHER, workspace: GAMA } } } });
    await (await mod()).setBoardToken("acme", "linear", `  ${TOKEN}\n`, ACME);
    expect(onDisk().boards.acme.linear).toEqual({ token: TOKEN, workspace: ACME });
  });

  it("a board and an account with the same name stay apart", async () => {
    const s = await mod();
    await s.setBoardToken("claude", "linear", TOKEN, ACME);
    expect(await s.linearToken("claude")).toBeNull();
    await s.setLinearToken("claude", OTHER, GAMA);
    expect(await s.boardToken("claude", "linear")).toBe(TOKEN);
    expect(await s.linearToken("claude")).toBe(OTHER);
  });

  for (const id of ["Acme", "-acme", "acme_2", "acme 2", "../acme", "", "__proto__"])
    it(`rejects the board id ${JSON.stringify(id)} and writes nothing`, async () => {
      const s = await mod();
      const msg = await rejection(s.setBoardToken(id, "linear", TOKEN, ACME));
      expect(leaks(msg, TOKEN)).toBe(false);
      expect(existsSync(file)).toBe(false);
    });

  it("rejects a tracker that is not linear or shortcut", async () => {
    const s = await mod();
    await rejection(s.setBoardToken("acme", "github", TOKEN, ACME));
    expect(existsSync(file)).toBe(false);
  });

  for (const [why, token] of [
    ["empty", ""],
    ["only whitespace", "  \n"],
    ["a space inside", "test-token aaaaWXYZ"],
    ["a NUL inside", "test-token\u0000aaaaWXYZ"],
    ["an escape inside", "test-token\u001b[31maaaaWXYZ"],
    ["513 characters", `test-token-${"a".repeat(502)}`],
  ])
    it(`AC12: rejects a token with ${why}, writes nothing, the error does not carry the token`, async () => {
      const s = await mod();
      const msg = await rejection(s.setBoardToken("acme", "linear", token, ACME));
      if (token.trim().length >= 8) expect(leaks(msg, token.trim())).toBe(false);
      expect(existsSync(file)).toBe(false);
    });

  for (const [why, ws] of [
    ["no workspace", undefined],
    ["an empty name", { name: "", urlKey: "acme" }],
    ["a line break in the name", { name: "Acme\nInc", urlKey: "acme" }],
    ["a slash in the urlKey", { name: "Acme", urlKey: "ac/me" }],
    ["an empty urlKey", { name: "Acme", urlKey: "" }],
  ] as const)
    it(`rejects ${why} and writes nothing`, async () => {
      const s = await mod();
      const msg = await rejection(s.setBoardToken("acme", "linear", TOKEN, ws));
      expect(leaks(msg, TOKEN)).toBe(false);
      expect(existsSync(file)).toBe(false);
    });

  for (const [why, content] of [
    ["not JSON", `{ "boards": { "acme": { "linear": { "token": "${OTHER}" `],
    ["a JSON array", "[]"],
    ["boards is a string", JSON.stringify({ boards: OTHER })],
    ["boards is an array", JSON.stringify({ boards: [] })],
    ["linear is a string", JSON.stringify({ linear: OTHER })],
  ])
    it(`AC12: a broken file (${why}) is never overwritten, and the error carries no token`, async () => {
      writeSecrets(content);
      const s = await mod();
      const msg = await rejection(s.setBoardToken("acme", "linear", TOKEN, ACME));
      expect(leaks(msg, TOKEN)).toBe(false);
      expect(leaks(msg, OTHER)).toBe(false);
      expect(readFileSync(file, "utf8")).toBe(content);
    });
});

describe("removeBoardToken", () => {
  it("removes only that tracker of that board; everything else stays", async () => {
    const before = {
      linear: { "claude-acme": OTHER },
      boards: { acme: { linear: { token: TOKEN, workspace: ACME }, shortcut: { token: OTHER, workspace: GAMA } }, gama: { shortcut: { token: OTHER, workspace: GAMA } } },
    };
    writeSecrets(before);
    const s = await mod();
    await s.removeBoardToken("acme", "linear");

    expect(await s.boardToken("acme", "linear")).toBeNull();
    expect(await s.boardToken("acme", "shortcut")).toBe(OTHER);
    expect(await s.boardToken("gama", "shortcut")).toBe(OTHER);
    expect(onDisk().linear).toEqual(before.linear);
    expect(onDisk().boards.gama).toEqual(before.boards.gama);
    expect(mode(file)).toBe(0o600);
  });

  it("no file: resolves and creates nothing", async () => {
    await (await mod()).removeBoardToken("acme", "linear");
    expect(existsSync(file)).toBe(false);
  });

  it("a broken file is never overwritten", async () => {
    writeSecrets("[]");
    await rejection((await mod()).removeBoardToken("acme", "linear"));
    expect(readFileSync(file, "utf8")).toBe("[]");
  });
});

describe("boardToken, boardWorkspace, boardTokenStatus", () => {
  const FILE = { boards: { acme: { linear: { token: TOKEN, workspace: ACME } }, gama: { shortcut: { token: "abc", workspace: GAMA } } } };

  it("the token, its workspace and its status", async () => {
    writeSecrets(FILE);
    const s = await mod();
    expect(await s.boardToken("acme", "linear")).toBe(TOKEN);
    expect(await s.boardWorkspace("acme", "linear")).toEqual(ACME);
    expect(await s.boardTokenStatus("acme", "linear")).toEqual({ set: true, last4: "WXYZ", workspace: "Acme", problem: null });
    // A token of 4 characters or fewer shows no last4.
    expect(await s.boardTokenStatus("gama", "shortcut")).toEqual({ set: true, last4: null, workspace: "Gama", problem: null });
  });

  it("no file, no board, no tracker: null and not set", async () => {
    const s = await mod();
    const none = { set: false, last4: null, workspace: null, problem: null };
    expect(await s.boardToken("acme", "linear")).toBeNull();
    expect(await s.boardTokenStatus("acme", "linear")).toEqual(none);
    writeSecrets(FILE);
    expect(await s.boardToken("beta", "linear")).toBeNull();
    expect(await s.boardToken("acme", "shortcut")).toBeNull();
    expect(await s.boardWorkspace("acme", "shortcut")).toBeNull();
    expect(await s.boardTokenStatus("acme", "shortcut")).toEqual(none);
  });

  it("own keys only: `__proto__` and `constructor` are never boards", async () => {
    writeSecrets(`{ "boards": { "__proto__": { "linear": { "token": "${TOKEN}", "workspace": { "name": "Acme", "urlKey": "acme" } } } } }`);
    const s = await mod();
    expect(await s.boardToken("__proto__", "linear")).toBeNull();
    expect(await s.boardToken("constructor", "linear")).toBeNull();
  });

  for (const m of [0o644, 0o640, 0o604])
    it(`AC12: a file with mode 0${m.toString(8)} is refused: null, problem "permissions"`, async () => {
      writeSecrets(FILE, m);
      const s = await mod();
      expect(await s.boardToken("acme", "linear")).toBeNull();
      expect(await s.boardWorkspace("acme", "linear")).toBeNull();
      expect(await s.boardTokenStatus("acme", "linear")).toEqual({ set: false, last4: null, workspace: null, problem: "permissions" });
    });

  for (const [why, content] of [
    ["not JSON", "{ boards: "],
    ["boards is a string", JSON.stringify({ boards: TOKEN })],
    ["the token is a number", JSON.stringify({ boards: { acme: { linear: { token: 42, workspace: ACME } } } })],
    ["the tracker entry is a string", JSON.stringify({ boards: { acme: { linear: TOKEN } } })],
  ])
    it(`a broken file (${why}): null, problem "broken", nothing in the status carries the token`, async () => {
      writeSecrets(content);
      const s = await mod();
      expect(await s.boardToken("acme", "linear")).toBeNull();
      const st = await s.boardTokenStatus("acme", "linear");
      expect(st).toEqual({ set: false, last4: null, workspace: null, problem: "broken" });
      expect(holds5(JSON.stringify(st), TOKEN)).toBe(false);
    });

  it("a broken workspace gives a null workspace, the token still reads", async () => {
    writeSecrets({ boards: { acme: { linear: { token: TOKEN, workspace: { name: 1 } } } } });
    const s = await mod();
    expect(await s.boardToken("acme", "linear")).toBe(TOKEN);
    expect(await s.boardWorkspace("acme", "linear")).toBeNull();
  });
});

describe("AC12: no logs", () => {
  it("the board functions write nothing to the console", async () => {
    const spies = (["log", "info", "warn", "error", "debug", "trace"] as const).map((k) => vi.spyOn(console, k).mockImplementation(() => {}));
    const s = await mod();
    await s.setBoardToken("acme", "linear", TOKEN, ACME);
    await s.boardToken("acme", "linear");
    await s.boardWorkspace("acme", "linear");
    await s.boardTokenStatus("acme", "linear");
    await s.removeBoardToken("acme", "linear");
    await rejection(s.setBoardToken("acme", "linear", "bad token", ACME));
    for (const spy of spies) expect(spy).not.toHaveBeenCalled();
  });
});

describe("sessionEnvFrom with boards", () => {
  const cmd = (what: string, account: string) => [process.execPath, SECRET_SCRIPT, what, account];
  const BOARDS = {
    boards: {
      acme: { name: "Acme", accounts: ["claude-acme", "claude-acme2"], autoIntake: false, maxParallel: 3, onPrOpen: { skill: null }, repos: {}, defaultRepos: [] },
      gama: { name: "Gama", accounts: ["claude-gama"], autoIntake: false, maxParallel: 3, onPrOpen: { skill: null }, repos: {}, defaultRepos: [] },
    },
  };

  it("an account whose board has a Linear token gets LINEAR_API_KEY, even with no token of its own", async () => {
    writeSettings(BOARDS);
    writeSecrets({ boards: { acme: { linear: { token: TOKEN, workspace: ACME } } } });
    const s = await secrets();
    expect(await s.sessionEnvFrom("claude-acme")).toEqual({ LINEAR_API_KEY: cmd("linear", "claude-acme") });
    expect(await s.sessionEnvFrom("claude-acme2")).toEqual({ LINEAR_API_KEY: cmd("linear", "claude-acme2") });
  });

  it("an account whose board has a Shortcut token gets SHORTCUT_API_TOKEN", async () => {
    writeSettings(BOARDS);
    writeSecrets({ boards: { gama: { shortcut: { token: OTHER, workspace: GAMA } } } });
    expect(await (await secrets()).sessionEnvFrom("claude-gama")).toEqual({ SHORTCUT_API_TOKEN: cmd("shortcut", "claude-gama") });
  });

  it("the board's token goes only to the accounts of that board", async () => {
    writeSettings(BOARDS);
    writeSecrets({ boards: { acme: { linear: { token: TOKEN, workspace: ACME } } } });
    const s = await secrets();
    expect(await s.sessionEnvFrom("claude-gama")).toEqual({});
    expect(await s.sessionEnvFrom("claude")).toEqual({});
  });

  it("an account in no board keeps the per-account behavior", async () => {
    writeSettings(BOARDS);
    writeSecrets({ linear: { claude: OTHER }, boards: { acme: { linear: { token: TOKEN, workspace: ACME } } } });
    expect(await (await secrets()).sessionEnvFrom("claude")).toEqual({ LINEAR_API_KEY: cmd("linear", "claude") });
  });

  it("AC12: a file others can read gives {}", async () => {
    writeSettings(BOARDS);
    writeSecrets({ boards: { acme: { linear: { token: TOKEN, workspace: ACME } } } }, 0o644);
    expect(await (await secrets()).sessionEnvFrom("claude-acme")).toEqual({});
  });

  it("AC12: the result never holds 5 characters of the token, and the command prints the board's token", async () => {
    writeSettings(BOARDS);
    writeSecrets({ linear: { "claude-acme2": OTHER }, boards: { acme: { linear: { token: TOKEN, workspace: ACME } } } });
    const env = await (await secrets()).sessionEnvFrom("claude-acme2");
    expect(holds5(JSON.stringify(env), TOKEN)).toBe(false);
    const [bin, ...args] = env.LINEAR_API_KEY;
    const out = execFileSync(bin, args, { env: { PATH: process.env.PATH ?? "", HOME: home, JIDOKA_SECRETS: file, JIDOKA_WORKFLOWS: W } as unknown as NodeJS.ProcessEnv, encoding: "utf8" });
    expect(out).toBe(TOKEN);
  });
});

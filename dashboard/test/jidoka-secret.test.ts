// JIDOKA-ENXUTO P12 · bin/jidoka-secret.mjs (repo root): `node bin/jidoka-secret.mjs linear <account>` prints the
// account's Linear token to stdout with no newline and exits 0. A session runs it at start (openSession envFrom), so the
// token is never in a command line. With no token, a broken file, a file group or others can read, or bad arguments it
// prints nothing to stdout and still exits 0 (the session starts without the variable). It never prints the token to
// stderr. File: JIDOKA_SECRETS (`~` expanded), else ~/.config/jidoka/secrets.json; same rules as lib/secrets.ts.
// Every run spawns node with its own env and a temp HOME; every token is fake.
import { spawnSync } from "node:child_process";
import { chmodSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, describe, expect, it } from "vitest";

const SCRIPT = fileURLToPath(new URL("../../bin/jidoka-secret.mjs", import.meta.url));
const TOKEN = "test-token-aaaaaaaaWXYZ";
const OTHER = "test-token-bbbbbbbbQRST";

const tmp = mkdtempSync(join(tmpdir(), "enxuto-secret-"));
afterAll(() => rmSync(tmp, { recursive: true, force: true }));

let n = 0;
// A fresh HOME, and a secrets file path inside it (not written yet).
function sandbox() {
  const dir = join(tmp, `t${++n}`);
  const home = join(dir, "home");
  mkdirSync(home, { recursive: true });
  return { home, file: join(dir, "secrets", "secrets.json") };
}
function write(file: string, content: unknown, mode = 0o600) {
  mkdirSync(join(file, ".."), { recursive: true, mode: 0o700 });
  writeFileSync(file, typeof content === "string" ? content : JSON.stringify(content));
  chmodSync(file, mode);
}
// Runs the script with exactly this env (plus PATH).
function run(args: string[], env: Record<string, string>) {
  const r = spawnSync(process.execPath, [SCRIPT, ...args], { env: { PATH: process.env.PATH ?? "", ...env } as unknown as NodeJS.ProcessEnv, encoding: "utf8" });
  return { status: r.status, stdout: r.stdout, stderr: r.stderr };
}
const nothing = (r: ReturnType<typeof run>) => {
  expect(r.status).toBe(0);
  expect(r.stdout).toBe("");
  expect(r.stderr).not.toContain(TOKEN);
};

describe("jidoka-secret linear <account>", () => {
  it("AC25: prints the account's token with no newline, exits 0, nothing on stderr", () => {
    const { home, file } = sandbox();
    write(file, { version: 1, linear: { claude: OTHER, "claude-acme": TOKEN } });

    expect(run(["linear", "claude-acme"], { HOME: home, JIDOKA_SECRETS: file })).toEqual({ status: 0, stdout: TOKEN, stderr: "" });
    expect(run(["linear", "claude"], { HOME: home, JIDOKA_SECRETS: file }).stdout).toBe(OTHER);
  });

  it("JIDOKA_SECRETS with `~/` is expanded against HOME", () => {
    const { home } = sandbox();
    write(join(home, "vault", "secrets.json"), { linear: { "claude-acme": TOKEN } });

    expect(run(["linear", "claude-acme"], { HOME: home, JIDOKA_SECRETS: "~/vault/secrets.json" }).stdout).toBe(TOKEN);
  });

  it("without JIDOKA_SECRETS it reads ~/.config/jidoka/secrets.json", () => {
    const { home } = sandbox();
    write(join(home, ".config", "jidoka", "secrets.json"), { linear: { "claude-acme": TOKEN } });

    expect(run(["linear", "claude-acme"], { HOME: home }).stdout).toBe(TOKEN);
    expect(run(["linear", "claude-acme"], { HOME: home, JIDOKA_SECRETS: "" }).stdout).toBe(TOKEN);
  });

  it("a 0400 file is fine", () => {
    const { home, file } = sandbox();
    write(file, { linear: { "claude-acme": TOKEN } }, 0o400);

    expect(run(["linear", "claude-acme"], { HOME: home, JIDOKA_SECRETS: file }).stdout).toBe(TOKEN);
  });

  it("AC25: no file: nothing, exit 0", () => {
    const { home, file } = sandbox();
    nothing(run(["linear", "claude-acme"], { HOME: home, JIDOKA_SECRETS: file }));
  });

  it("AC25: no entry for the account, or no linear key: nothing, exit 0", () => {
    const { home, file } = sandbox();
    write(file, { linear: { claude: OTHER } });
    nothing(run(["linear", "claude-acme"], { HOME: home, JIDOKA_SECRETS: file }));
    write(file, { version: 1 });
    nothing(run(["linear", "claude-acme"], { HOME: home, JIDOKA_SECRETS: file }));
  });

  for (const [why, content] of [
    ["not JSON", `{ "linear": { "claude-acme": "${TOKEN}" `],
    ["a JSON array", "[]"],
    ["linear is a string", JSON.stringify({ linear: TOKEN })],
    ["the entry is a number", JSON.stringify({ linear: { "claude-acme": 42 } })],
    ["the entry is empty", JSON.stringify({ linear: { "claude-acme": "" } })],
  ] as const)
    it(`AC23: a broken file (${why}): nothing, exit 0, the token not on stderr`, () => {
      const { home, file } = sandbox();
      write(file, content);
      nothing(run(["linear", "claude-acme"], { HOME: home, JIDOKA_SECRETS: file }));
    });

  it("a folder where the file should be: nothing, exit 0", () => {
    const { home, file } = sandbox();
    mkdirSync(file, { recursive: true });
    nothing(run(["linear", "claude-acme"], { HOME: home, JIDOKA_SECRETS: file }));
  });

  for (const m of [0o644, 0o640, 0o604, 0o660, 0o666])
    it(`AC23: refuses a file with mode 0${m.toString(8)}: nothing, exit 0, the token not on stderr`, () => {
      const { home, file } = sandbox();
      write(file, { linear: { "claude-acme": TOKEN } }, m);
      nothing(run(["linear", "claude-acme"], { HOME: home, JIDOKA_SECRETS: file }));
    });

  for (const args of [[], ["linear"], ["github", "claude-acme"], ["linear", ""], ["linear", "Claude-Acme"], ["linear", "../claude-acme"], ["linear", "-acme"]])
    it(`bad arguments ${JSON.stringify(args)}: nothing, exit 0`, () => {
      const { home, file } = sandbox();
      write(file, { linear: { "claude-acme": TOKEN, "../claude-acme": TOKEN, "Claude-Acme": TOKEN, "-acme": TOKEN, "": TOKEN } });
      nothing(run(args, { HOME: home, JIDOKA_SECRETS: file }));
    });
});

// SHORTCUT safety net: `linear` keeps printing only the Linear token when the file also holds Shortcut tokens.
describe("jidoka-secret linear <account> with Shortcut tokens in the file", () => {
  it("prints the account's Linear token, not its Shortcut token", () => {
    const { home, file } = sandbox();
    write(file, { linear: { "claude-acme": TOKEN }, shortcut: { "claude-acme": OTHER }, shortcutWorkspace: { "claude-acme": { name: "Acme", urlKey: "acme" } } });

    expect(run(["linear", "claude-acme"], { HOME: home, JIDOKA_SECRETS: file })).toEqual({ status: 0, stdout: TOKEN, stderr: "" });
  });

  it("an account with only a Shortcut token: `linear` prints nothing", () => {
    const { home, file } = sandbox();
    write(file, { linear: {}, shortcut: { "claude-acme": OTHER } });
    nothing(run(["linear", "claude-acme"], { HOME: home, JIDOKA_SECRETS: file }));
    expect(run(["linear", "claude-acme"], { HOME: home, JIDOKA_SECRETS: file }).stderr).toBe("");
  });
});

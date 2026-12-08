// SHORTCUT · bin/jidoka-secret.mjs: `node bin/jidoka-secret.mjs shortcut <account>` prints the account's Shortcut token
// to stdout with no newline and exits 0, same rules as `linear`: in every other case (no token, a broken file, a file
// group or others can read, bad arguments) it prints nothing, exits 0, and never writes to stderr.
// Every run spawns node with its own env and a temp HOME; every token is fake.
import { spawnSync } from "node:child_process";
import { chmodSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, describe, expect, it } from "vitest";

const SCRIPT = fileURLToPath(new URL("../../bin/jidoka-secret.mjs", import.meta.url));
const TOKEN = "test-token-aaaaaaaaWXYZ"; // Shortcut
const OTHER = "test-token-bbbbbbbbQRST";
const LINEAR = "test-token-ccccccccMNOP";

const tmp = mkdtempSync(join(tmpdir(), "enxuto-secret-sc-"));
afterAll(() => rmSync(tmp, { recursive: true, force: true }));

let n = 0;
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
function run(args: string[], env: Record<string, string>) {
  const r = spawnSync(process.execPath, [SCRIPT, ...args], { env: { PATH: process.env.PATH ?? "", ...env } as unknown as NodeJS.ProcessEnv, encoding: "utf8" });
  return { status: r.status, stdout: r.stdout, stderr: r.stderr };
}
const nothing = (r: ReturnType<typeof run>) => expect(r).toEqual({ status: 0, stdout: "", stderr: "" });
// The control of each "nothing" case: the same sandbox with a good 0600 file prints the token, so the nothing came from
// the case and not from a script that ignores `shortcut`.
function thenPrints(home: string, file: string) {
  write(file, { shortcut: { "claude-acme": TOKEN } });
  expect(run(["shortcut", "claude-acme"], { HOME: home, JIDOKA_SECRETS: file })).toEqual({ status: 0, stdout: TOKEN, stderr: "" });
}

describe("jidoka-secret shortcut <account>", () => {
  it("prints only the account's Shortcut token, no newline, exit 0, nothing on stderr", () => {
    const { home, file } = sandbox();
    write(file, { linear: { "claude-acme": LINEAR }, shortcut: { claude: OTHER, "claude-acme": TOKEN }, shortcutWorkspace: { "claude-acme": { name: "Acme", urlKey: "acme" } } });

    expect(run(["shortcut", "claude-acme"], { HOME: home, JIDOKA_SECRETS: file })).toEqual({ status: 0, stdout: TOKEN, stderr: "" });
    expect(run(["shortcut", "claude"], { HOME: home, JIDOKA_SECRETS: file }).stdout).toBe(OTHER);
  });

  it("an sct_ token is printed as it is", () => {
    const { home, file } = sandbox();
    write(file, { shortcut: { "claude-acme": "sct_test_fake" } });
    expect(run(["shortcut", "claude-acme"], { HOME: home, JIDOKA_SECRETS: file }).stdout).toBe("sct_test_fake");
  });

  it("JIDOKA_SECRETS with `~/` is expanded; without it, ~/.config/jidoka/secrets.json", () => {
    const a = sandbox();
    write(join(a.home, "vault", "secrets.json"), { shortcut: { "claude-acme": TOKEN } });
    expect(run(["shortcut", "claude-acme"], { HOME: a.home, JIDOKA_SECRETS: "~/vault/secrets.json" }).stdout).toBe(TOKEN);
    const b = sandbox();
    write(join(b.home, ".config", "jidoka", "secrets.json"), { shortcut: { "claude-acme": TOKEN } });
    expect(run(["shortcut", "claude-acme"], { HOME: b.home }).stdout).toBe(TOKEN);
  });

  it("an account with only a Linear token: nothing", () => {
    const { home, file } = sandbox();
    write(file, { linear: { "claude-acme": LINEAR } });
    nothing(run(["shortcut", "claude-acme"], { HOME: home, JIDOKA_SECRETS: file }));
    thenPrints(home, file);
  });

  it("no file: nothing", () => {
    const { home, file } = sandbox();
    nothing(run(["shortcut", "claude-acme"], { HOME: home, JIDOKA_SECRETS: file }));
    thenPrints(home, file);
  });

  for (const [why, content] of [
    ["not JSON", `{ "shortcut": { "claude-acme": "${TOKEN}" `],
    ["a JSON array", "[]"],
    ["shortcut is a string", JSON.stringify({ shortcut: TOKEN })],
    ["the entry is a number", JSON.stringify({ shortcut: { "claude-acme": 42 } })],
    ["the entry is empty", JSON.stringify({ shortcut: { "claude-acme": "" } })],
  ] as const)
    it(`a broken file (${why}): nothing`, () => {
      const { home, file } = sandbox();
      write(file, content);
      nothing(run(["shortcut", "claude-acme"], { HOME: home, JIDOKA_SECRETS: file }));
      thenPrints(home, file);
    });

  for (const m of [0o644, 0o640, 0o604, 0o660, 0o666])
    it(`refuses a file with mode 0${m.toString(8)}: nothing`, () => {
      const { home, file } = sandbox();
      write(file, { shortcut: { "claude-acme": TOKEN } }, m);
      nothing(run(["shortcut", "claude-acme"], { HOME: home, JIDOKA_SECRETS: file }));
      thenPrints(home, file);
    });

  it("a 0400 file is fine", () => {
    const { home, file } = sandbox();
    write(file, { shortcut: { "claude-acme": TOKEN } }, 0o400);
    expect(run(["shortcut", "claude-acme"], { HOME: home, JIDOKA_SECRETS: file }).stdout).toBe(TOKEN);
  });

  for (const args of [["shortcut"], ["shortcut", ""], ["shortcut", "Claude-Acme"], ["shortcut", "../claude-acme"], ["shortcut", "-acme"], ["shortcut", "__proto__"], ["shortcut", "claude-acme", "extra"], ["Shortcut", "claude-acme"], ["shortcut-token", "claude-acme"]])
    it(`bad arguments ${JSON.stringify(args)}: nothing`, () => {
      const { home, file } = sandbox();
      write(file, { shortcut: { "claude-acme": TOKEN, "../claude-acme": TOKEN, "Claude-Acme": TOKEN, "-acme": TOKEN, "": TOKEN, ["__proto__"]: TOKEN } });
      nothing(run(args, { HOME: home, JIDOKA_SECRETS: file }));
      expect(run(["shortcut", "claude-acme"], { HOME: home, JIDOKA_SECRETS: file }).stdout).toBe(TOKEN);
    });
});

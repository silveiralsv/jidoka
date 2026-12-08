// JIDOKA-TASKS B1 · bin/jidoka-secret.mjs `linear|shortcut <account>` resolves through the account's board (RF6, RNF2,
// AC12). The script reads settings.json (JIDOKA_WORKFLOWS, `~` expanded, else ~/claude-workflows) for `boards`: when
// the account is in a board whose secrets entry `boards.<id>.<tracker>.token` is a string, that token is printed. An
// account in no board keeps today's per-account behavior; a missing or broken settings.json means no board. Same file
// rules as before (a secrets file group or others can read: nothing). Nothing on stderr, nothing for bad arguments,
// exit 0. The script imports only Node built-ins.
// Every run spawns node with its own env and a temp HOME; every token is fake.
import { spawnSync } from "node:child_process";
import { chmodSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, describe, expect, it } from "vitest";
import { realTmp } from "./runner-fixtures";

const SCRIPT = fileURLToPath(new URL("../../bin/jidoka-secret.mjs", import.meta.url));
const TOKEN = "test-token-aaaaaaaaWXYZ"; // the board's token
const OTHER = "test-token-bbbbbbbbQRST"; // an account's own token
const ACME = { name: "Acme", urlKey: "acme" };
const GAMA = { name: "Gama", urlKey: "gama" };

const tmp = realTmp("jidoka-secret-boards-");
afterAll(() => rmSync(tmp, { recursive: true, force: true }));

let n = 0;
// A fresh HOME, a secrets file and a workflows root inside it (not written yet).
function sandbox() {
  const dir = join(tmp, `t${++n}`);
  const home = join(dir, "home");
  mkdirSync(home, { recursive: true });
  return { home, secrets: join(dir, "secrets", "secrets.json"), wf: join(dir, "workflows") };
}
function write(file: string, content: unknown, mode = 0o600) {
  mkdirSync(join(file, ".."), { recursive: true, mode: 0o700 });
  writeFileSync(file, typeof content === "string" ? content : JSON.stringify(content));
  chmodSync(file, mode);
}
const entry = (accounts: unknown) => ({ name: "X", accounts, autoIntake: false, maxParallel: 3, onPrOpen: { skill: null }, repos: {}, defaultRepos: [] });
const SETTINGS = { clients: {}, boards: { acme: { ...entry(["claude-acme", "claude-acme2"]), name: "Acme" }, gama: { ...entry(["claude-gama"]), name: "Gama" } } };
const SECRETS = {
  linear: { "claude-acme2": OTHER, claude: OTHER },
  shortcut: { "claude-gama": OTHER },
  boards: { acme: { linear: { token: TOKEN, workspace: ACME } }, gama: { shortcut: { token: TOKEN, workspace: GAMA } } },
};
function run(args: string[], env: Record<string, string>) {
  const r = spawnSync(process.execPath, [SCRIPT, ...args], { env: { PATH: process.env.PATH ?? "", ...env } as unknown as NodeJS.ProcessEnv, encoding: "utf8" });
  return { status: r.status, stdout: r.stdout, stderr: r.stderr };
}
const printed = (stdout: string) => ({ status: 0, stdout, stderr: "" });

describe("jidoka-secret <tracker> <account> through the account's board", () => {
  it("AC12: an account of a board with a Linear token gets the board's token, not its own", () => {
    const s = sandbox();
    write(join(s.wf, "settings.json"), SETTINGS);
    write(s.secrets, SECRETS);
    const env = { HOME: s.home, JIDOKA_SECRETS: s.secrets, JIDOKA_WORKFLOWS: s.wf };

    expect(run(["linear", "claude-acme"], env)).toEqual(printed(TOKEN));
    expect(run(["linear", "claude-acme2"], env)).toEqual(printed(TOKEN));
  });

  it("the same for Shortcut", () => {
    const s = sandbox();
    write(join(s.wf, "settings.json"), SETTINGS);
    write(s.secrets, SECRETS);
    expect(run(["shortcut", "claude-gama"], { HOME: s.home, JIDOKA_SECRETS: s.secrets, JIDOKA_WORKFLOWS: s.wf })).toEqual(printed(TOKEN));
  });

  it("an account in no board keeps its own token; an account in no board with none gets nothing", () => {
    const s = sandbox();
    write(join(s.wf, "settings.json"), SETTINGS);
    write(s.secrets, SECRETS);
    const env = { HOME: s.home, JIDOKA_SECRETS: s.secrets, JIDOKA_WORKFLOWS: s.wf };

    expect(run(["linear", "claude"], env)).toEqual(printed(OTHER));
    expect(run(["linear", "claude-beta"], env)).toEqual(printed(""));
  });

  it("JIDOKA_WORKFLOWS with `~/` is expanded against HOME", () => {
    const s = sandbox();
    write(join(s.home, "wf", "settings.json"), SETTINGS);
    write(s.secrets, SECRETS);
    expect(run(["linear", "claude-acme"], { HOME: s.home, JIDOKA_SECRETS: s.secrets, JIDOKA_WORKFLOWS: "~/wf" })).toEqual(printed(TOKEN));
  });

  it("without JIDOKA_WORKFLOWS it reads ~/claude-workflows/settings.json", () => {
    const s = sandbox();
    write(join(s.home, "claude-workflows", "settings.json"), SETTINGS);
    write(s.secrets, SECRETS);
    expect(run(["linear", "claude-acme"], { HOME: s.home, JIDOKA_SECRETS: s.secrets })).toEqual(printed(TOKEN));
    expect(run(["linear", "claude-acme"], { HOME: s.home, JIDOKA_SECRETS: s.secrets, JIDOKA_WORKFLOWS: "" })).toEqual(printed(TOKEN));
  });

  for (const [why, settings] of [
    ["no settings.json", undefined],
    ["settings.json is not JSON", '{ "boards": '],
    ["settings.json is an array", "[]"],
    ["boards is an array", JSON.stringify({ boards: [entry(["claude-acme2"])] })],
    ["the board's accounts are not an array", JSON.stringify({ boards: { acme: entry("claude-acme2") } })],
    ["the board id is not a valid id", JSON.stringify({ boards: { Acme: entry(["claude-acme2"]) } })],
  ] as const)
    it(`${why}: no board, so the per-account token; nothing on stderr`, () => {
      const s = sandbox();
      if (settings !== undefined) write(join(s.wf, "settings.json"), settings);
      write(s.secrets, SECRETS);
      expect(run(["linear", "claude-acme2"], { HOME: s.home, JIDOKA_SECRETS: s.secrets, JIDOKA_WORKFLOWS: s.wf })).toEqual(printed(OTHER));
    });

  for (const m of [0o644, 0o640, 0o604])
    it(`AC12: a secrets file with mode 0${m.toString(8)}: nothing, exit 0, nothing on stderr`, () => {
      const s = sandbox();
      write(join(s.wf, "settings.json"), SETTINGS);
      write(s.secrets, SECRETS, m);
      expect(run(["linear", "claude-acme"], { HOME: s.home, JIDOKA_SECRETS: s.secrets, JIDOKA_WORKFLOWS: s.wf })).toEqual(printed(""));
    });

  for (const args of [[], ["linear"], ["github", "claude-acme"], ["linear", "Claude-Acme"], ["linear", "claude-acme", "extra"]])
    it(`bad arguments ${JSON.stringify(args)}: nothing, exit 0, nothing on stderr`, () => {
      const s = sandbox();
      write(join(s.wf, "settings.json"), SETTINGS);
      write(s.secrets, SECRETS);
      expect(run(args, { HOME: s.home, JIDOKA_SECRETS: s.secrets, JIDOKA_WORKFLOWS: s.wf })).toEqual(printed(""));
    });

  it("a board id given as the account is not an account: nothing", () => {
    const s = sandbox();
    write(join(s.wf, "settings.json"), SETTINGS);
    write(s.secrets, SECRETS);
    expect(run(["linear", "acme"], { HOME: s.home, JIDOKA_SECRETS: s.secrets, JIDOKA_WORKFLOWS: s.wf })).toEqual(printed(""));
  });

  it("the script imports only Node built-ins", () => {
    const text = readFileSync(SCRIPT, "utf8");
    const specs = [...text.matchAll(/(?:^|\n)\s*import\s[^"']*["']([^"']+)["']|import\(\s*["']([^"']+)["']\s*\)|require\(\s*["']([^"']+)["']\s*\)/g)].map((m) => m[1] ?? m[2] ?? m[3]);
    expect(specs.length).toBeGreaterThan(0);
    for (const spec of specs) expect(spec, spec).toMatch(/^node:/);
  });
});

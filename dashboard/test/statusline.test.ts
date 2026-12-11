// JIDOKA-ENXUTO P4 · bin/jidoka-statusline.mjs (repo root): Claude Code pipes the status line JSON to its stdin; it
// writes <workflows root>/.usage/<account>/<session_id>.json for the dashboard (AC13: week limit, AC14: context).
// - root: JIDOKA_WORKFLOWS (~ expanded), else ~/claude-workflows; account: basename of CLAUDE_CONFIG_DIR without its
//   leading dot, else `claude`.
// - content: { at, session, transcript, cwd, model, terminal, configDir, context, fiveHour, week }; every input field
//   is optional (missing -> null); resets_at in seconds, ms (> 1e12) or ISO -> epoch ms.
// - atomic (temp file + rename), never prints, always exits 0, writes only for a safe session_id, and does not
//   rewrite when only `at` would change and the file's `at` is less than 60 s old.
// Every run spawns node with its own env and a temp HOME, so nothing outside the temp folder is touched.
import { spawnSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, describe, expect, it } from "vitest";
import { snapshot } from "./helpers";

const SCRIPT = fileURLToPath(new URL("../../bin/jidoka-statusline.mjs", import.meta.url));
const tmp = mkdtempSync(join(tmpdir(), "enxuto-statusline-"));
afterAll(() => {
  chmodSync(tmp, 0o755);
  rmSync(tmp, { recursive: true, force: true });
});

const SID = "0000aaaa-1111-4222-8333-444455556666";
const RESET_5H = 1796650200; // epoch seconds
const RESET_WEEK = 1797163200;

// The status line JSON of a Claude Code session, every field we read set.
const input = (over: Record<string, unknown> = {}) => ({
  session_id: SID,
  transcript_path: `/Users/dev/.claude/projects/-Users-dev-www-app-alfa/${SID}.jsonl`,
  cwd: "/Users/dev/www/app-alfa",
  model: { id: "claude-opus-5-5", display_name: "Opus" },
  workspace: { current_dir: "/Users/dev/www/app-alfa" },
  context_window: { used_percentage: 37.25, context_window_size: 200000 },
  rate_limits: {
    five_hour: { used_percentage: 12.5, resets_at: RESET_5H },
    seven_day: { used_percentage: 41, resets_at: RESET_WEEK },
  },
  ...over,
});

let n = 0;
// A fresh HOME and workflows root for one test.
function sandbox() {
  const dir = join(tmp, `t${++n}`);
  const home = join(dir, "home");
  mkdirSync(home, { recursive: true });
  return { dir, home, root: join(dir, "wf") };
}

// Runs the script with exactly this env (plus PATH and HOME), the given text on stdin.
function run(stdin: string, env: Record<string, string>) {
  const r = spawnSync(process.execPath, [SCRIPT], { input: stdin, env: { PATH: process.env.PATH ?? "", ...env } as unknown as NodeJS.ProcessEnv, encoding: "utf8" });
  return { status: r.status, stdout: r.stdout, stderr: r.stderr };
}
const quiet = { status: 0, stdout: "", stderr: "" };
const readJson = (file: string) => JSON.parse(readFileSync(file, "utf8"));

describe("AC13 + AC14: the file the status line command writes", () => {
  it("AC13: writes <JIDOKA_WORKFLOWS>/.usage/claude/<session>.json with context, 5h and week, resets in ms", () => {
    const { home, root } = sandbox();
    const before = Date.now();
    const r = run(JSON.stringify(input()), { HOME: home, JIDOKA_WORKFLOWS: root, HC_TERMINAL_ID: "t148" });
    const after = Date.now();

    expect(r).toEqual(quiet);
    const file = join(root, ".usage", "claude", `${SID}.json`);
    const out = readJson(file);
    expect(out).toEqual({
      at: expect.any(Number),
      session: SID,
      transcript: `/Users/dev/.claude/projects/-Users-dev-www-app-alfa/${SID}.jsonl`,
      cwd: "/Users/dev/www/app-alfa",
      model: "claude-opus-5-5",
      terminal: "t148",
      configDir: join(home, ".claude"),
      context: 37.25,
      fiveHour: { used: 12.5, resetsAt: RESET_5H * 1000 },
      week: { used: 41, resetsAt: RESET_WEEK * 1000 },
    });
    expect(out.at).toBeGreaterThanOrEqual(before);
    expect(out.at).toBeLessThanOrEqual(after);
    expect(readdirSync(join(root, ".usage", "claude"))).toEqual([`${SID}.json`]); // no temp file left behind
  });

  it("AC13: the account is the basename of CLAUDE_CONFIG_DIR without its dot; ~ is expanded in configDir", () => {
    const { home, root } = sandbox();
    expect(run(JSON.stringify(input()), { HOME: home, JIDOKA_WORKFLOWS: root, CLAUDE_CONFIG_DIR: "~/.claude-acme" })).toEqual(quiet);
    expect(readJson(join(root, ".usage", "claude-acme", `${SID}.json`)).configDir).toBe(join(home, ".claude-acme"));

    const other = join(home, ".claude-beta");
    expect(run(JSON.stringify(input()), { HOME: home, JIDOKA_WORKFLOWS: root, CLAUDE_CONFIG_DIR: other })).toEqual(quiet);
    expect(readJson(join(root, ".usage", "claude-beta", `${SID}.json`)).configDir).toBe(other);
  });

  it("AC13: the root is JIDOKA_WORKFLOWS with ~ expanded, else ~/claude-workflows", () => {
    const { home } = sandbox();
    expect(run(JSON.stringify(input()), { HOME: home, JIDOKA_WORKFLOWS: "~/wf-tilde" })).toEqual(quiet);
    expect(existsSync(join(home, "wf-tilde", ".usage", "claude", `${SID}.json`))).toBe(true);

    expect(run(JSON.stringify(input()), { HOME: home })).toEqual(quiet);
    expect(existsSync(join(home, "claude-workflows", ".usage", "claude", `${SID}.json`))).toBe(true);
  });

  it("AC14: only session_id given: every other value is null", () => {
    const { home, root } = sandbox();
    expect(run(JSON.stringify({ session_id: SID }), { HOME: home, JIDOKA_WORKFLOWS: root })).toEqual(quiet);
    expect(readJson(join(root, ".usage", "claude", `${SID}.json`))).toEqual({
      at: expect.any(Number),
      session: SID,
      transcript: null,
      cwd: null,
      model: null,
      terminal: null,
      configDir: join(home, ".claude"),
      context: null,
      fiveHour: null,
      week: null,
    });
  });

  it("AC14: a context with decimals is kept as is; the windows are null when rate_limits is missing", () => {
    const { home, root } = sandbox();
    const data = input({ context_window: { used_percentage: 63.8, context_window_size: 1000000 }, rate_limits: undefined });
    expect(run(JSON.stringify(data), { HOME: home, JIDOKA_WORKFLOWS: root })).toEqual(quiet);
    const out = readJson(join(root, ".usage", "claude", `${SID}.json`));
    expect(out).toMatchObject({ context: 63.8, fiveHour: null, week: null });
  });

  it("AC13: resets_at already in ms (> 1e12) is kept; an ISO string becomes epoch ms", () => {
    const { home, root } = sandbox();
    const data = input({
      rate_limits: {
        five_hour: { used_percentage: 3, resets_at: RESET_5H * 1000 },
        seven_day: { used_percentage: 77.7, resets_at: "2026-12-12T15:00:00.000Z" },
      },
    });
    expect(run(JSON.stringify(data), { HOME: home, JIDOKA_WORKFLOWS: root })).toEqual(quiet);
    const out = readJson(join(root, ".usage", "claude", `${SID}.json`));
    expect(out.fiveHour).toEqual({ used: 3, resetsAt: RESET_5H * 1000 });
    expect(out.week).toEqual({ used: 77.7, resetsAt: Date.parse("2026-12-12T15:00:00.000Z") });
  });
});

describe("AC13: a partial window", () => {
  it("AC13: a numeric used_percentage without a usable resets_at is { used, resetsAt: null }", () => {
    const { home, root } = sandbox();
    const data = input({
      rate_limits: {
        five_hour: { used_percentage: 12.5 },
        seven_day: { used_percentage: 41, resets_at: "not a date" },
      },
    });
    expect(run(JSON.stringify(data), { HOME: home, JIDOKA_WORKFLOWS: root })).toEqual(quiet);
    const out = readJson(join(root, ".usage", "claude", `${SID}.json`));
    expect(out.fiveHour).toEqual({ used: 12.5, resetsAt: null });
    expect(out.week).toEqual({ used: 41, resetsAt: null });
  });

  it("AC13: a window without a numeric used_percentage is null", () => {
    const { home, root } = sandbox();
    const data = input({
      rate_limits: {
        five_hour: { resets_at: RESET_5H },
        seven_day: { used_percentage: "41", resets_at: RESET_WEEK },
      },
    });
    expect(run(JSON.stringify(data), { HOME: home, JIDOKA_WORKFLOWS: root })).toEqual(quiet);
    const out = readJson(join(root, ".usage", "claude", `${SID}.json`));
    expect(out).toMatchObject({ fiveHour: null, week: null, context: 37.25 });
  });
});

describe("AC13: the command never breaks the status line", () => {
  it.each([
    ["empty stdin", ""],
    ["invalid JSON", "{\"session_id\": "],
    ["JSON null", "null"],
    ["a JSON array", "[]"],
    ["a JSON number", "42"],
    ["no session_id", JSON.stringify({ ...input(), session_id: undefined })],
  ])("AC13: %s: no output, exit 0, nothing written", (_name, stdin) => {
    const { dir, home, root } = sandbox();
    expect(run(stdin, { HOME: home, JIDOKA_WORKFLOWS: root })).toEqual(quiet);
    expect(snapshot(dir)).toEqual({});
  });

  it.each([
    ["a path traversal", "../../escape"],
    ["a slash", "aaaa/bbbb"],
    ["a dot name", ".."],
    ["an empty string", ""],
    ["129 characters", "a".repeat(129)],
    ["a number", 1234],
  ])("AC13: a session_id that is %s is not a file name: nothing written", (_name, sid) => {
    const { dir, home, root } = sandbox();
    expect(run(JSON.stringify(input({ session_id: sid })), { HOME: home, JIDOKA_WORKFLOWS: root })).toEqual(quiet);
    expect(snapshot(dir)).toEqual({});
  });

  it("AC13: a session_id of 128 safe characters is accepted", () => {
    const { home, root } = sandbox();
    const sid = `${"A".repeat(60)}_${"z".repeat(60)}-012345`;
    expect(sid).toHaveLength(128);
    expect(run(JSON.stringify(input({ session_id: sid })), { HOME: home, JIDOKA_WORKFLOWS: root })).toEqual(quiet);
    expect(existsSync(join(root, ".usage", "claude", `${sid}.json`))).toBe(true);
  });

  it("AC13: an unwritable root: no output, exit 0", () => {
    const { dir, home } = sandbox();
    const asFile = join(dir, "root-is-a-file");
    writeFileSync(asFile, "not a folder");
    expect(run(JSON.stringify(input()), { HOME: home, JIDOKA_WORKFLOWS: asFile })).toEqual(quiet);

    const locked = join(dir, "locked");
    mkdirSync(locked);
    chmodSync(locked, 0o500);
    try {
      expect(run(JSON.stringify(input()), { HOME: home, JIDOKA_WORKFLOWS: locked })).toEqual(quiet);
    } finally {
      chmodSync(locked, 0o755);
    }
    expect(readdirSync(locked)).toEqual([]);
  });
});

describe("AC13: writes are atomic and throttled", () => {
  const fileOf = (root: string) => join(root, ".usage", "claude", `${SID}.json`);

  it("AC13: a changed value replaces the file through a rename (a new inode), with no temp file left", () => {
    const { home, root } = sandbox();
    const env = { HOME: home, JIDOKA_WORKFLOWS: root };
    expect(run(JSON.stringify(input()), env)).toEqual(quiet);
    const first = statSync(fileOf(root)).ino;

    expect(run(JSON.stringify(input({ context_window: { used_percentage: 52 } })), env)).toEqual(quiet);
    expect(readJson(fileOf(root)).context).toBe(52);
    expect(statSync(fileOf(root)).ino).not.toBe(first);
    expect(readdirSync(join(root, ".usage", "claude"))).toEqual([`${SID}.json`]);
  });

  it("AC13: the same data within 60 s is not written again", () => {
    const { home, root } = sandbox();
    const env = { HOME: home, JIDOKA_WORKFLOWS: root };
    expect(run(JSON.stringify(input()), env)).toEqual(quiet);
    const text = readFileSync(fileOf(root), "utf8");
    const ino = statSync(fileOf(root)).ino;

    expect(run(JSON.stringify(input()), env)).toEqual(quiet);
    expect(readFileSync(fileOf(root), "utf8")).toBe(text); // same `at`
    expect(statSync(fileOf(root)).ino).toBe(ino);
  });

  it("AC13: the same data is written again when the file's at is more than 60 s old", () => {
    const { home, root } = sandbox();
    const env = { HOME: home, JIDOKA_WORKFLOWS: root };
    expect(run(JSON.stringify(input()), env)).toEqual(quiet);
    const old = { ...readJson(fileOf(root)), at: Date.now() - 61_000 };
    writeFileSync(fileOf(root), JSON.stringify(old));

    const before = Date.now();
    expect(run(JSON.stringify(input()), env)).toEqual(quiet);
    const out = readJson(fileOf(root));
    expect(out.at).toBeGreaterThanOrEqual(before);
    expect({ ...out, at: 0 }).toEqual({ ...old, at: 0 });
  });

  it("AC13: a broken existing file is replaced", () => {
    const { home, root } = sandbox();
    mkdirSync(join(root, ".usage", "claude"), { recursive: true });
    writeFileSync(fileOf(root), '{"at": 17');
    expect(run(JSON.stringify(input()), { HOME: home, JIDOKA_WORKFLOWS: root })).toEqual(quiet);
    expect(readJson(fileOf(root)).week).toEqual({ used: 41, resetsAt: RESET_WEEK * 1000 });
  });
});

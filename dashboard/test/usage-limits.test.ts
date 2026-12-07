// JIDOKA-ENXUTO P4 · lib/usage-limits.ts: reads the files of bin/jidoka-statusline.mjs,
// <JIDOKA_WORKFLOWS>/.usage/<account>/<session>.json. Reads only.
// - readLimits(now?): one entry per account of listAccounts(), sorted by name, from the account's newest file by `at`;
//   stale when that `at` is more than 5 min before now (or no file); a window whose resetsAt is past is used 0 (AC13).
// - sessionUsage(sessionId): the session's context, transcript and terminal, from any account folder (AC14).
// - sessionOfTerminal(address): the newest file whose terminal is that address.
// - broken JSON is skipped; a file is read again only when its mtime or size changes.
// The module is loaded per test, so each test fails on its own until the module exists.
import { mkdirSync, mkdtempSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const limits = () => import("../lib/usage-limits");

const NOW = new Date("2026-12-07T12:00:00.000Z");
const MIN = 60_000;
const ago = (ms: number) => NOW.getTime() - ms;
const later = (ms: number) => NOW.getTime() + ms;

const tmp = mkdtempSync(join(tmpdir(), "enxuto-usage-limits-"));
afterAll(() => rmSync(tmp, { recursive: true, force: true }));
let n = 0;
let root = "";

beforeEach(() => {
  root = join(tmp, `wf-${++n}`);
  mkdirSync(root, { recursive: true });
  vi.stubEnv("HOME", "/Users/dev");
  vi.stubEnv("JIDOKA_WORKFLOWS", root);
  vi.stubEnv("JIDOKA_CLAUDE_HOMES", "/Users/dev/.claude-beta,/Users/dev/.claude,/Users/dev/.claude-acme");
});
afterEach(() => vi.unstubAllEnvs());

type Usage = {
  at: number;
  session: string;
  transcript?: string | null;
  cwd?: string | null;
  model?: string | null;
  terminal?: string | null;
  configDir?: string;
  context?: number | null;
  fiveHour?: { used: number; resetsAt: number | null } | null;
  week?: { used: number; resetsAt: number | null } | null;
};

// One file as the status line command writes it; returns its path.
function put(account: string, u: Usage) {
  const dir = join(root, ".usage", account);
  mkdirSync(dir, { recursive: true });
  const file = join(dir, `${u.session}.json`);
  writeFileSync(
    file,
    JSON.stringify({
      transcript: null,
      cwd: null,
      model: null,
      terminal: null,
      configDir: `/Users/dev/.${account}`,
      context: null,
      fiveHour: null,
      week: null,
      ...u,
    }),
  );
  return file;
}
const putRaw = (account: string, name: string, text: string) => {
  const dir = join(root, ".usage", account);
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, name), text);
  return join(dir, name);
};
const transcriptOf = (account: string, session: string) =>
  `/Users/dev/.${account}/projects/-Users-dev-www-app-alfa/${session}.jsonl`;

describe("AC13: the week and 5h limits of each account", () => {
  it("AC13: one entry per account, sorted by name, from the account's newest file by at (not by mtime)", async () => {
    const newer = put("claude", {
      at: ago(1 * MIN),
      session: "0000aaaa-0001",
      fiveHour: { used: 22.5, resetsAt: later(90 * MIN) },
      week: { used: 41.3, resetsAt: later(3 * 24 * 60 * MIN) },
    });
    const older = put("claude", {
      at: ago(10 * MIN),
      session: "0000aaaa-0002",
      fiveHour: { used: 5, resetsAt: later(90 * MIN) },
      week: { used: 30, resetsAt: later(3 * 24 * 60 * MIN) },
    });
    // The older file has the newer mtime: the choice is by `at`.
    utimesSync(newer, new Date("2026-12-07T11:00:00Z"), new Date("2026-12-07T11:00:00Z"));
    utimesSync(older, new Date("2026-12-07T11:59:00Z"), new Date("2026-12-07T11:59:00Z"));
    put("claude-acme", {
      at: ago(2 * MIN),
      session: "0000bbbb-0001",
      fiveHour: { used: 80, resetsAt: later(20 * MIN) },
      week: { used: 96, resetsAt: later(60 * MIN) },
    });

    expect(await (await limits()).readLimits(NOW)).toEqual([
      {
        account: "claude",
        week: { used: 41.3, resetsAt: new Date(later(3 * 24 * 60 * MIN)) },
        fiveHour: { used: 22.5, resetsAt: new Date(later(90 * MIN)) },
        at: new Date(ago(1 * MIN)),
        stale: false,
      },
      {
        account: "claude-acme",
        week: { used: 96, resetsAt: new Date(later(60 * MIN)) },
        fiveHour: { used: 80, resetsAt: new Date(later(20 * MIN)) },
        at: new Date(ago(2 * MIN)),
        stale: false,
      },
      { account: "claude-beta", week: null, fiveHour: null, at: null, stale: true },
    ]);
  });

  it("AC13: no .usage folder at all: every account has nulls and is stale", async () => {
    expect(await (await limits()).readLimits(NOW)).toEqual([
      { account: "claude", week: null, fiveHour: null, at: null, stale: true },
      { account: "claude-acme", week: null, fiveHour: null, at: null, stale: true },
      { account: "claude-beta", week: null, fiveHour: null, at: null, stale: true },
    ]);
  });

  it("AC13: stale only when the newest at is more than 5 minutes before now", async () => {
    const week = { used: 10, resetsAt: later(60 * MIN) };
    put("claude", { at: ago(5 * MIN), session: "0000aaaa-0001", week }); // exactly 5 min: not stale
    put("claude-acme", { at: ago(5 * MIN + 1000), session: "0000bbbb-0001", week });
    put("claude-beta", { at: ago(4 * MIN), session: "0000cccc-0001", week });

    const out = await (await limits()).readLimits(NOW);
    expect(out.map((l) => [l.account, l.stale])).toEqual([
      ["claude", false],
      ["claude-acme", true],
      ["claude-beta", false],
    ]);
    // A stale account still shows its last values.
    expect(out[1].week).toEqual({ used: 10, resetsAt: new Date(later(60 * MIN)) });
  });

  it("AC13: a window whose resetsAt is before now is used 0, with its old resetsAt", async () => {
    put("claude", {
      at: ago(10 * MIN),
      session: "0000aaaa-0001",
      fiveHour: { used: 99, resetsAt: ago(1 * MIN) },
      week: { used: 64.5, resetsAt: later(MIN) },
    });
    put("claude-acme", {
      at: ago(1 * MIN),
      session: "0000bbbb-0001",
      fiveHour: { used: 12, resetsAt: later(MIN) },
      week: { used: 100, resetsAt: ago(1000) },
    });

    const [claude, acme] = await (await limits()).readLimits(NOW);
    expect(claude.fiveHour).toEqual({ used: 0, resetsAt: new Date(ago(1 * MIN)) });
    expect(claude.week).toEqual({ used: 64.5, resetsAt: new Date(later(MIN)) });
    expect(acme.fiveHour).toEqual({ used: 12, resetsAt: new Date(later(MIN)) });
    expect(acme.week).toEqual({ used: 0, resetsAt: new Date(ago(1000)) });
  });

  it("AC13: per window, the newest file that has the window wins; at and stale come from the newest file", async () => {
    // A fresh session, before its first reply: no windows yet. It must not blank the account's limits.
    put("claude", { at: ago(1 * MIN), session: "0000aaaa-0003" });
    put("claude", {
      at: ago(4 * MIN),
      session: "0000aaaa-0002",
      fiveHour: { used: 33, resetsAt: later(60 * MIN) },
      week: null,
    });
    put("claude", {
      at: ago(20 * MIN),
      session: "0000aaaa-0001",
      fiveHour: { used: 5, resetsAt: later(60 * MIN) },
      week: { used: 47.5, resetsAt: later(24 * 60 * MIN) },
    });

    const [claude] = await (await limits()).readLimits(NOW);
    expect(claude).toEqual({
      account: "claude",
      week: { used: 47.5, resetsAt: new Date(later(24 * 60 * MIN)) },
      fiveHour: { used: 33, resetsAt: new Date(later(60 * MIN)) },
      at: new Date(ago(1 * MIN)),
      stale: false,
    });
  });

  it("AC13: an account whose files have no windows has null windows, with at and stale from the newest file", async () => {
    put("claude", { at: ago(10 * MIN), session: "0000aaaa-0001" });
    const [claude] = await (await limits()).readLimits(NOW);
    expect(claude).toEqual({ account: "claude", week: null, fiveHour: null, at: new Date(ago(10 * MIN)), stale: true });
  });

  it("AC13: a window with resetsAt null keeps its used value (the reset rule does not apply)", async () => {
    put("claude", {
      at: ago(MIN),
      session: "0000aaaa-0001",
      fiveHour: { used: 12.5, resetsAt: null },
      week: { used: 88, resetsAt: null },
    });
    const [claude] = await (await limits()).readLimits(NOW);
    expect(claude.fiveHour).toEqual({ used: 12.5, resetsAt: null });
    expect(claude.week).toEqual({ used: 88, resetsAt: null });
  });

  it("AC13: broken or half-written files are skipped; the newest valid file wins", async () => {
    put("claude", { at: ago(3 * MIN), session: "0000aaaa-0001", week: { used: 55, resetsAt: later(MIN) } });
    putRaw("claude", "0000aaaa-0002.json", `{"at":${ago(1 * MIN)},"session":"0000aaaa-0002","week":{"used":9`);
    putRaw("claude", "0000aaaa-0003.json", "");

    const [claude] = await (await limits()).readLimits(NOW);
    expect(claude).toMatchObject({ week: { used: 55 }, at: new Date(ago(3 * MIN)), stale: false });
  });

  it("AC13: a folder of an account that is not in listAccounts() is ignored", async () => {
    put("claude-old", { at: ago(MIN), session: "0000dddd-0001", week: { used: 70, resetsAt: later(MIN) } });
    const out = await (await limits()).readLimits(NOW);
    expect(out.map((l) => l.account)).toEqual(["claude", "claude-acme", "claude-beta"]);
  });

  it("AC13: now defaults to the current time", async () => {
    put("claude", { at: Date.now(), session: "0000aaaa-0001", week: { used: 20, resetsAt: Date.now() + 60 * MIN } });
    const [claude] = await (await limits()).readLimits();
    expect(claude).toMatchObject({ week: { used: 20 }, stale: false });
  });

  it("AC13: a file is read again only when its mtime or size changes", async () => {
    const mtime = new Date("2026-12-07T11:58:00Z");
    const write = (used: string) => {
      const file = put("claude", { at: ago(MIN), session: "0000aaaa-0001", week: { used: Number(used), resetsAt: later(MIN) } });
      utimesSync(file, mtime, mtime);
      return file;
    };
    const { readLimits } = await limits();

    write("41");
    expect((await readLimits(NOW))[0].week?.used).toBe(41);
    write("42"); // same size, same mtime: the cached value
    expect((await readLimits(NOW))[0].week?.used).toBe(41);
    const file = write("43");
    utimesSync(file, mtime, new Date(mtime.getTime() + 1000)); // new mtime: read again
    expect((await readLimits(NOW))[0].week?.used).toBe(43);
  });
});

describe("AC14: the context of a chat's session", () => {
  it("AC14: the session's file, found in any account folder", async () => {
    put("claude", { at: ago(MIN), session: "0000aaaa-0001", context: 12 });
    put("claude-acme", {
      at: ago(2 * MIN),
      session: "0000bbbb-0001",
      context: 63.2,
      transcript: transcriptOf("claude-acme", "0000bbbb-0001"),
      terminal: "t148",
    });

    expect(await (await limits()).sessionUsage("0000bbbb-0001")).toEqual({
      account: "claude-acme",
      context: 63.2,
      transcript: transcriptOf("claude-acme", "0000bbbb-0001"),
      terminal: "t148",
      at: new Date(ago(2 * MIN)),
    });
  });

  it("AC14: a session without a context value has context null", async () => {
    put("claude-beta", { at: ago(MIN), session: "0000cccc-0001" });
    expect(await (await limits()).sessionUsage("0000cccc-0001")).toEqual({
      account: "claude-beta",
      context: null,
      transcript: null,
      terminal: null,
      at: new Date(ago(MIN)),
    });
  });

  it("AC14: an unknown session, a broken file and an unsafe id give null", async () => {
    putRaw("claude", "0000aaaa-0009.json", "{");
    put("claude", { at: ago(MIN), session: "0000aaaa-0001", context: 30 });
    const { sessionUsage } = await limits();
    expect(await sessionUsage("0000ffff-0000")).toBeNull();
    expect(await sessionUsage("0000aaaa-0009")).toBeNull();
    expect(await sessionUsage("../claude/0000aaaa-0001")).toBeNull();
    expect(await sessionUsage("")).toBeNull();
  });
});

describe("AC14: the session of a Herdr terminal", () => {
  it("AC14: the newest file whose terminal is the address wins (after /clear the terminal has a new session)", async () => {
    put("claude", {
      at: ago(30 * MIN),
      session: "0000aaaa-0001",
      terminal: "t148",
      transcript: transcriptOf("claude", "0000aaaa-0001"),
    });
    put("claude", {
      at: ago(2 * MIN),
      session: "0000aaaa-0002",
      terminal: "t148",
      transcript: transcriptOf("claude", "0000aaaa-0002"),
    });
    put("claude-acme", { at: ago(MIN), session: "0000bbbb-0001", terminal: "t1480" }); // another terminal
    put("claude-beta", { at: ago(MIN), session: "0000cccc-0001", terminal: null });

    expect(await (await limits()).sessionOfTerminal("t148")).toEqual({
      account: "claude",
      session: "0000aaaa-0002",
      transcript: transcriptOf("claude", "0000aaaa-0002"),
      configDir: "/Users/dev/.claude",
    });
  });

  it("AC14: the newest match is searched across accounts", async () => {
    put("claude", { at: ago(10 * MIN), session: "0000aaaa-0001", terminal: "t148" });
    put("claude-acme", {
      at: ago(MIN),
      session: "0000bbbb-0001",
      terminal: "t148",
      transcript: transcriptOf("claude-acme", "0000bbbb-0001"),
    });
    putRaw("claude-beta", "0000cccc-0001.json", `{"at":${ago(1000)},"terminal":"t148","session":"0000cc`);

    expect(await (await limits()).sessionOfTerminal("t148")).toEqual({
      account: "claude-acme",
      session: "0000bbbb-0001",
      transcript: transcriptOf("claude-acme", "0000bbbb-0001"),
      configDir: "/Users/dev/.claude-acme",
    });
  });

  it("AC14: no file for the terminal gives null", async () => {
    put("claude", { at: ago(MIN), session: "0000aaaa-0001", terminal: "t147" });
    expect(await (await limits()).sessionOfTerminal("t148")).toBeNull();
  });
});

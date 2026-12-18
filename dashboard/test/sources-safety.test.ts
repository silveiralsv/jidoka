// Safety net for JIDOKA-ENXUTO P1: the behavior of lib/paths.ts, lib/sources/states.ts, lib/sources/usage.ts and the
// state file parser (lib/state-parse.ts, moved from herdr/mods/cto-board in P13) that lib/status.ts, lib/accounts.ts and lib/work-orders.ts build on, and that no
// other test pins. These tests pass on the code before P1 and must keep passing after it.
//
// Own roots: fixtures/enxuto/workflows (state files), fixtures/enxuto/homes (Claude homes with transcripts).
// HOME is /Users/dev, so `~/www/...` in a state file is /Users/dev/www/....
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { parseState } from "../lib/state-parse";
import { claudeHomes, workflowsRoot } from "../lib/paths";
import { readStates } from "../lib/sources/states";
import { readUsage } from "../lib/sources/usage";
import { FIXTURES } from "./helpers";

const ROOT = `${FIXTURES}enxuto/workflows`;
const HOMES = `${FIXTURES}enxuto/homes`;
const tmp = mkdtempSync(join(tmpdir(), "enxuto-safety-"));

beforeEach(() => {
  vi.stubEnv("HOME", "/Users/dev");
  vi.stubEnv("JIDOKA_WORKFLOWS", ROOT);
});
afterEach(() => vi.unstubAllEnvs());
afterAll(() => rmSync(tmp, { recursive: true, force: true }));

describe("paths: the Claude homes", () => {
  it("without JIDOKA_CLAUDE_HOMES, every ~/.claude* dir that has projects/ is a home; other entries are not", () => {
    const home = join(tmp, "home");
    for (const d of [".claude", ".claude-acme", ".claude-beta"]) mkdirSync(join(home, d, "projects"), { recursive: true });
    mkdirSync(join(home, ".claude-old"), { recursive: true }); // no projects/
    mkdirSync(join(home, "claude-notes", "projects"), { recursive: true }); // no leading dot
    writeFileSync(join(home, ".claude.json"), "{}"); // a file
    vi.stubEnv("HOME", home);
    vi.stubEnv("JIDOKA_CLAUDE_HOMES", "");

    expect(claudeHomes().sort()).toEqual([join(home, ".claude"), join(home, ".claude-acme"), join(home, ".claude-beta")]);
  });

  it("JIDOKA_CLAUDE_HOMES wins: a comma-separated list, trimmed, with ~ expanded, kept as given", () => {
    vi.stubEnv("JIDOKA_CLAUDE_HOMES", " ~/.claude-beta , /Users/dev/.claude ,");
    expect(claudeHomes()).toEqual(["/Users/dev/.claude-beta", "/Users/dev/.claude"]);
  });

  it("the workflows root is JIDOKA_WORKFLOWS, else ~/claude-workflows", () => {
    expect(workflowsRoot()).toBe(ROOT);
    vi.stubEnv("JIDOKA_WORKFLOWS", "");
    expect(workflowsRoot()).toBe("/Users/dev/claude-workflows");
  });
});

describe("states: the fields the work-order model reads", () => {
  const byTicket = async () => Object.fromEntries((await readStates()).map((s) => [s.ticket, s]));

  it("one state per folder with a state.md; a folder without one and a loose file are skipped", async () => {
    expect((await readStates()).map((s) => s.ticket).sort()).toEqual([
      "ACM-9700", "ACM-9701", "ACM-9702", "ACM-9703", "ACM-9710", "ACM-9720", "ACM-9731", "ACM-9732", "CTO-app-alfa",
    ]);
  });

  it("a missing root gives no states", async () => {
    vi.stubEnv("JIDOKA_WORKFLOWS", join(tmp, "nowhere"));
    expect(await readStates()).toEqual([]);
  });

  // PLANO-SEM-PAI: `shape` and `parent` are no longer read; the fixtures are in the new format (P3: ACM-9700 is a plan
  // record, its tickets have `plan: ACM-9700`).
  it("v2 fields: kind, depends_on, status, repo, plan; shape and parent are not read", async () => {
    const s = await byTicket();
    expect(s["ACM-9700"]).toMatchObject({ kind: "plan", plan: null, status: "", repo: "/Users/dev/www/app-alfa", closed: null });
    expect(s["ACM-9703"]).toMatchObject({ kind: "work_order", plan: "ACM-9700", paused: null, dependsOn: ["ACM-9702"], status: "ready" });
    expect(s["ACM-9710"]).toMatchObject({ kind: "work_order", plan: null, paused: null, status: "waiting_approval", repo: "/Users/dev/www/app-beta" });
    for (const t of ["ACM-9700", "ACM-9703", "ACM-9710"]) {
      expect("shape" in s[t], t).toBe(false);
      expect("parent" in s[t], t).toBe(false);
    }
    expect(s["ACM-9701"].pr).toBe("https://github.com/example-org/app-alfa/pull/9701");
    expect(s["ACM-9702"].pr).toBeNull(); // `pr: none` and no URL in the text
  });

  it("v1 fields: no kind, the first word of the status, ~ expanded in repo, title, url, pr and updated", async () => {
    const s = await byTicket();
    expect(s["ACM-9720"]).toMatchObject({
      kind: null,
      status: "done", // "done (round 3)"
      repo: "/Users/dev/www/mail-service",
      title: "Email: retry the failed sends",
      url: "https://linear.app/example/issue/ACM-9720/email-retry-the-failed-sends",
      pr: "https://github.com/example-org/mail-service/pull/9720",
    });
    expect(s["ACM-9720"].updatedAt).toEqual(new Date("2026-11-29T10:00:00-03:00"));
    expect(s["ACM-9731"]).toMatchObject({ kind: null, status: "pr_open" });
    expect("parent" in s["ACM-9731"]).toBe(false);
  });

  it("a CTO asks file has type cto", async () => {
    expect((await byTicket())["CTO-app-alfa"]).toMatchObject({ type: "cto", status: "idle" });
  });
});

describe("usage: the transcript rows carry cwd and session", () => {
  it("each answer row has the cwd and the sessionId of its transcript line", async () => {
    vi.stubEnv("JIDOKA_CLAUDE_HOMES", `${HOMES}/claude-beta`);
    const rows = await readUsage();
    expect(rows.map((r) => [r.cwd, r.sessionId]).sort()).toEqual([
      ["/Users/dev/www/app-beta-acm-9710", "a0000000-0000-4000-8000-000000000007"],
      ["/Users/dev/www/app-beta-acm-9711", "a0000000-0000-4000-8000-000000000008"],
    ]);
  });
});

describe("AC31: the state file parser reads the state files", () => {
  it("AC31: lib/state-parse.ts reads every fixture state file without error", () => {
    const folders = readdirSync(ROOT, { withFileTypes: true }).filter((d) => d.isDirectory() && d.name !== "notes");
    expect(folders).toHaveLength(9);
    for (const d of folders) {
      const s = parseState(readFileSync(join(ROOT, d.name, "state.md"), "utf8"), d.name) as unknown as { ticket: string; status: string; kind?: string };
      expect(s.ticket).toBe(d.name);
      // A plan record has no status (PLANO-SEM-PAI); every other state file has one.
      expect(s.kind === "plan" || !!s.status, d.name).toBe(true);
    }
  });

  // The checks of herdr/mods/cto-board/parse.check.mjs moved to state-parse.test.ts (P13).
});

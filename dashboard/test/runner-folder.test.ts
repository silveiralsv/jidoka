// JIDOKA-ENXUTO P5 review round, defect 2 in the scheduler · a state file's path is built from its folder
// (`state.folder`), never from its ticket: `ACM-9820-v1/state.md` says `ticket: ACM-9820`, and a write to
// <workflows>/ACM-9820/state.md would miss it. Sessions still match on the `ticket` label.
// One real pass (runOnce: real readStates over a temp workflows root, decide, apply) with fake Herdr, git and hc.
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { readStates } from "../lib/sources/states";
import { runOnce } from "../runner/main";
import { realTmp } from "./runner-fixtures";

type Ctx = Parameters<typeof runOnce>[0];
const NOW = new Date("2026-12-07T22:30:00Z");
const ALFA = "/Users/dev/www/app-alfa";
let root: string;
let W: string;

function state(folder: string, fields: Record<string, string>) {
  mkdirSync(join(W, folder), { recursive: true });
  const fm = Object.entries({ kind: "work_order", repo: ALFA, depends_on: "none", pr: "none", updated: "2026-12-01T12:00:00-0300", ...fields })
    .map(([k, v]) => `${k}: ${v}`)
    .join("\n");
  writeFileSync(join(W, folder, "state.md"), `---\n${fm}\n---\n\n## Log\n\n- 2026-12-01T12:00:00-0300 ready\n`);
}

function ctx(): Ctx {
  return {
    workflows: W,
    now: NOW,
    readStates: () => readStates(),
    updateState: vi.fn(async () => {}),
    clientOf: (repo: string | null) => (repo === ALFA ? "claude-acme" : null),
    postPrSkill: () => null,
    sessionEnvFrom: async () => ({}),
    listAccounts: async () => [{ name: "claude-acme", configDir: "/Users/dev/.claude-acme" }],
    findSession: vi.fn(async () => null),
    listSpaces: vi.fn(async () => []),
    openSpace: vi.fn(async () => ({ space: "sp1", tab: "tb1", terminal: "t1" })),
    openSession: vi.fn(async () => ({ address: "t20", tab: "tb2" })),
    closeTab: vi.fn(async () => {}),
    run: vi.fn(async (cmd: string, args: string[]) => {
      if (cmd === "hc" && args[0] === "ls") return JSON.stringify({ terminals: [] });
      if (args.includes("symbolic-ref")) return "origin/main\n";
      return "";
    }),
    maxParallel: () => 3,
    weekUsed: () => 10,
  } as unknown as Ctx;
}

const writes = (c: Ctx) => (c.updateState as unknown as ReturnType<typeof vi.fn>).mock.calls.map((x) => [x[0], (x[1] as { fields: { status?: string } }).fields.status]);
const prompts = (c: Ctx) => (c.openSession as unknown as ReturnType<typeof vi.fn>).mock.calls.map((x) => (x[0] as { prompt: string; ticket: string }));

beforeEach(() => {
  root = realTmp("jidoka-folder-");
  W = join(root, "workflows");
  vi.stubEnv("JIDOKA_WORKFLOWS", W);
  vi.stubEnv("JIDOKA_HC", "");
});
afterEach(() => {
  vi.unstubAllEnvs();
  rmSync(root, { recursive: true, force: true });
});

describe("AC17: the scheduler writes the state file of the folder", () => {
  it("AC17: start_lead of a state whose folder differs from its ticket writes <workflows>/<folder>/state.md and briefs the Lead with it", async () => {
    state("ACM-9820-v1", { ticket: "ACM-9820", title: '"Billing: export the invoices as CSV"', shape: "single", parent: "none", status: "ready" });
    const c = ctx();
    const out = await runOnce(c);
    expect(out.errors).toEqual([]);
    expect(writes(c)).toEqual([[join(W, "ACM-9820-v1", "state.md"), "running"]]);
    const [p] = prompts(c);
    expect(p.ticket).toBe("ACM-9820"); // the session label stays the ticket
    expect(p.prompt).toContain(`State file: ${join(W, "ACM-9820-v1", "state.md")}`);
  });

  it("AC17: set_status running of a parent in another folder writes that folder; its child's Lead gets the parent folder's plan", async () => {
    state("ACM-9830-plan", { ticket: "ACM-9830", title: '"Quotes: carrier lines"', shape: "parent", parent: "none", status: "ready" });
    state("ACM-9831", { ticket: "ACM-9831", title: '"Quotes: carrier line component"', shape: "child", parent: "ACM-9830", status: "ready" });
    const c = ctx();
    const out = await runOnce(c);
    expect(out.errors).toEqual([]);
    expect(writes(c).sort()).toEqual(
      [
        [join(W, "ACM-9830-plan", "state.md"), "running"],
        [join(W, "ACM-9831", "state.md"), "running"],
      ].sort(),
    );
    expect(prompts(c)[0].prompt).toContain(`Plan: ${join(W, "ACM-9830-plan", "plan.md")}`);
  });

  it("AC17: set_status done of a parent in another folder writes that folder", async () => {
    state("ACM-9840-plan", { ticket: "ACM-9840", title: '"Catalog: route pages"', shape: "parent", parent: "none", status: "running" });
    state("ACM-9841", { ticket: "ACM-9841", shape: "child", parent: "ACM-9840", status: "done" });
    state("ACM-9842", { ticket: "ACM-9842", shape: "child", parent: "ACM-9840", status: "cancelled" });
    const c = ctx();
    const out = await runOnce(c);
    expect(out.errors).toEqual([]);
    expect(writes(c)).toEqual([[join(W, "ACM-9840-plan", "state.md"), "done"]]);
  });
});

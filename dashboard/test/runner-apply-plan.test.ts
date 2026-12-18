// PLANO-SEM-PAI P1 · AC2: runner/apply.ts start_lead of a ticket with `plan: X` (X an open plan record, `kind: plan`):
// the Lead's brief has `Plan: <workflows>/<folder of X>/plan.md`; every other line equals the brief of the same ticket
// with `plan: none` (whose Plan: is its own folder's plan.md). State files live in a temp workflows root; every Herdr,
// git and hc call is a fake.
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { spaceName } from "../lib/herdr";
import { readStates } from "../lib/sources/states";
import { apply } from "../runner/apply";
import { realTmp } from "./runner-fixtures";

const NOW = new Date("2026-12-07T22:30:00Z");
const T = "ACM-9801";
const PLAN = "P-QUOTES-REDESIGN";
const PLAN_FOLDER = "P-QUOTES-REDESIGN"; // the folder the record lives in

let root: string;
let W: string;
let R: string;

function write(folder: string, fields: Record<string, string>) {
  mkdirSync(join(W, folder), { recursive: true });
  const fm = Object.entries(fields).map(([k, v]) => `${k}: ${v}`).join("\n");
  writeFileSync(join(W, folder, "state.md"), `---\n${fm}\n---\n\n## Log\n\n- 2026-12-01T12:00:00-0300 ready: plan approved\n`);
}
const ticket = (plan: string, repo?: string) =>
  write(T, {
    ticket: T,
    title: '"Quotes: carrier line component"',
    url: `https://linear.app/acme/issue/${T}/quotes-carrier-line-component`,
    kind: "work_order",
    plan,
    paused: "none",
    depends_on: "none",
    type: "feature",
    repo: repo ?? R,
    worktree: "none",
    lead: "none",
    pr: "none",
    status: "ready",
    updated: "2026-12-01T12:00:00-0300",
  });

let last: { openSpace: ReturnType<typeof vi.fn>; run: ReturnType<typeof vi.fn> };
async function brief(o: { spaces?: Record<string, string>; live?: string[] } = {}): Promise<string[]> {
  if (o.spaces) {
    mkdirSync(join(W, ".runner"), { recursive: true });
    writeFileSync(join(W, ".runner", "spaces.json"), JSON.stringify(o.spaces));
  }
  const openSession = vi.fn(async (o: { prompt: string }) => (void o, { address: "t7", tab: "tb0002" }));
  const ctx = {
    workflows: W,
    now: NOW,
    readStates: () => readStates(),
    updateState: vi.fn(async () => {}),
    clientOf: (repo: string | null) => (repo === R ? "claude-acme" : null),
    postPrSkill: vi.fn(() => null),
    sessionEnvFrom: vi.fn(async () => ({})),
    listAccounts: async () => [{ name: "claude-acme", configDir: "/Users/dev/.claude-acme", default: false }],
    findSession: vi.fn(async () => null),
    listSpaces: vi.fn(async () => (o.live ?? []).map((id) => ({ id, name: "acme", tabs: [] }))),
    openSpace: vi.fn(async () => ({ space: "sp00000000000000000000000000000new", tab: "tb0001", terminal: "t1" })),
    openSession,
    closeTab: vi.fn(async () => {}),
    run: vi.fn(async (_cmd: string, args: string[]) => (args.includes("symbolic-ref") ? "origin/main\n" : "")),
  };
  last = ctx;
  await apply({ type: "start_lead", ticket: T }, ctx as never);
  expect(openSession).toHaveBeenCalledTimes(1);
  return openSession.mock.calls[0][0].prompt.split("\n");
}

beforeEach(() => {
  root = realTmp("jidoka-apply-plan-");
  W = join(root, "workflows");
  R = join(root, "www", "app-alfa");
  mkdirSync(R, { recursive: true });
  vi.stubEnv("JIDOKA_WORKFLOWS", W);
  vi.stubEnv("JIDOKA_HC", "");
  write(PLAN_FOLDER, {
    ticket: PLAN,
    kind: "plan",
    title: '"Quotes redesign"',
    url: "https://linear.app/acme/project/quotes-redesign",
    repo: R,
    approved: "2026-12-01T09:00:00-0300",
    closed: "none",
  });
});
afterEach(() => {
  vi.unstubAllEnvs();
  rmSync(root, { recursive: true, force: true });
});

describe("AC2: the brief of a ticket with a plan differs only in Plan:", () => {
  it("AC2: Plan: is the plan record's plan.md", async () => {
    ticket(PLAN);
    expect(await brief()).toContain(`Plan: ${join(W, PLAN_FOLDER, "plan.md")}`);
  });

  it("AC2: every line but Plan: equals the brief of the same ticket with plan: none", async () => {
    ticket(PLAN);
    const withPlan = await brief();
    ticket("none");
    const without = await brief();

    expect(without).toContain(`Plan: ${join(W, T, "plan.md")}`);
    expect(withPlan.length).toBe(without.length);
    const diff = withPlan.flatMap((l, i) => (l === without[i] ? [] : [[l, without[i]]]));
    expect(diff).toEqual([[`Plan: ${join(W, PLAN_FOLDER, "plan.md")}`, `Plan: ${join(W, T, "plan.md")}`]]);
  });

  it("AC2: the plan record in a folder not named like its id: Plan: points at that folder", async () => {
    rmSync(join(W, PLAN_FOLDER), { recursive: true });
    write("quotes-plan", { ticket: PLAN, kind: "plan", title: '"Quotes redesign"', repo: R, approved: "2026-12-01T09:00:00-0300", closed: "none" });
    ticket(PLAN);
    expect(await brief()).toContain(`Plan: ${join(W, "quotes-plan", "plan.md")}`);
  });
});

describe("PLANO-SEM-PAI P1 answers: space, closed plan, effective repo", () => {
  const SP_PLAN = "sp000000000000000000000000000plan";

  it("answer 1: a ticket with a plan gets its OWN space, keyed by the ticket and named as a single's, even when the plan has one", async () => {
    ticket(PLAN);
    await brief({ spaces: { [PLAN]: SP_PLAN }, live: [SP_PLAN] });
    expect(last.openSpace).toHaveBeenCalledWith({ name: spaceName("claude-acme", "Quotes: carrier line component"), folder: R });
  });

  it("answer 2: the plan record is closed: the brief still points at that record's plan.md", async () => {
    write(PLAN_FOLDER, { ticket: PLAN, kind: "plan", title: '"Quotes redesign"', repo: R, approved: "2026-12-01T09:00:00-0300", closed: "2026-12-05T10:00:00-0300" });
    ticket(PLAN);
    expect(await brief()).toContain(`Plan: ${join(W, PLAN_FOLDER, "plan.md")}`);
  });

  it("answer 4: the ticket has repo: none: the effective repo is the plan record's (worktree, Repo: line)", async () => {
    ticket(PLAN, "none");
    const lines = await brief();
    expect(lines).toContain(`Repo: ${R}`);
    expect(lines.some((l) => l.includes(`${R}-${T.toLowerCase()}`))).toBe(true);
    expect(last.run.mock.calls.some((c) => (c[1] as string[]).join(" ").includes(`worktree add --detach ${R}-${T.toLowerCase()}`))).toBe(true);
  });

  it("answer 4: the ticket has its own repo: the plan record's repo is not used", async () => {
    const own = join(root, "www", "app-beta");
    mkdirSync(own, { recursive: true });
    ticket(PLAN, own);
    // app-beta has no client in this ctx: apply refuses, proving it took the ticket's repo, not the plan's
    await expect(brief()).rejects.toThrow(/no client/);
  });
});

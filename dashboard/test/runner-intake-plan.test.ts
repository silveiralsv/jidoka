// PLANO-SEM-PAI P1 · runner/intake.ts watchIntake with plan records (replaces runner-intake-join.test.ts). deps:
// `joinParent` becomes `joinPlan(input, plan: string)` (lib/intake.ts joinPlan with the real deps bound). For each Todo
// ticket without a work order: an open plan record (findPlan) -> joinPlan(input, <id>) on the ticket's own repo (AC9); no
// record for its parent/project/epic -> joinPlan(input, planIdOf(ticket)), no Planner for the project (AC5); a closed
// record or no project -> planWorkOrder as today. Joins open no Planner and do not count toward the cap of 3.
// settings.json and the state folders live in a temp workflows root; the tracker, planWorkOrder and joinPlan are fakes.
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { readClientSettings } from "../lib/client-settings";
import type { TodoIssue } from "../lib/linear";
import { readStates } from "../lib/sources/states";
import { realTmp } from "./runner-fixtures";

const watch = async (d: unknown) => (await import("../runner/intake")).watchIntake(d as never);

const LIN_ACME = "test-token-aaaaaaaaWXYZ";
const ALFA = "/Users/dev/www/app-alfa";
const BETA = "/Users/dev/www/app-beta";
const PLAN = "P-QUOTES-REDESIGN";
const ACCOUNTS = [{ name: "claude-acme", configDir: "/Users/dev/.claude-acme" }];

let root: string;
let W: string;

const issue = (identifier: string, o: { parent?: string | null; project?: string | null } = {}): TodoIssue => ({
  id: `id-${identifier}`,
  identifier,
  title: `Work on ${identifier}`,
  url: `https://linear.app/acme/issue/${identifier}/work`,
  team: identifier.split("-")[0],
  project: o.project ?? null,
  parent: o.parent ?? null,
  updatedAt: new Date("2026-12-07T12:00:00Z"),
  priority: null,
});
function state(folder: string, fields: Record<string, string>) {
  mkdirSync(join(W, folder), { recursive: true });
  writeFileSync(join(W, folder, "state.md"), `---\n${Object.entries({ ticket: folder, ...fields }).map(([k, v]) => `${k}: ${v}`).join("\n")}\n---\n`);
}
const planRecord = (id: string, closed = "none") => state(id, { kind: "plan", repo: BETA, approved: "2026-12-01T09:00:00-0300", closed });

function deps(linear: TodoIssue[]) {
  return {
    workflows: W,
    listAccounts: vi.fn(async () => ACCOUNTS),
    readClientSettings: vi.fn(() => readClientSettings()),
    linearToken: vi.fn(async () => LIN_ACME),
    createLinear: vi.fn(() => ({ myTodo: vi.fn(async () => linear), viewer: vi.fn(), notifications: vi.fn(), resolveUrl: vi.fn() })),
    shortcutToken: vi.fn(async () => null),
    createShortcut: vi.fn(),
    readStates: vi.fn(() => readStates()),
    planWorkOrder: vi.fn(async (i: { ticket: string }) => {
      state(i.ticket, { kind: "work_order", status: "planning" });
      return { ok: true, id: i.ticket, address: "t50" };
    }),
    joinPlan: vi.fn(async (i: { ticket: string }, plan: string) => {
      state(i.ticket, { kind: "work_order", plan, status: "ready" });
      return { ok: true, id: i.ticket, joined: plan };
    }),
  };
}
type D = ReturnType<typeof deps>;
const joins = (d: D) => d.joinPlan.mock.calls.map((c) => [(c[0] as { ticket: string }).ticket, c[1]]);
const planned = (d: D) => d.planWorkOrder.mock.calls.map((c) => (c[0] as { ticket: string }).ticket);

beforeEach(() => {
  root = realTmp("jidoka-intake-plan-");
  W = join(root, "workflows");
  mkdirSync(W, { recursive: true });
  vi.stubEnv("HOME", "/Users/dev");
  vi.stubEnv("JIDOKA_WORKFLOWS", W);
  writeFileSync(join(W, "settings.json"), JSON.stringify({ clients: { "claude-acme": { autoIntake: true, repos: [ALFA] } }, repos: {} }));
});
afterEach(() => {
  vi.unstubAllEnvs();
  rmSync(root, { recursive: true, force: true });
});

describe("watchIntake: tickets of a project with a plan", () => {
  it("AC9: the project has an open plan record: joinPlan(input, P-<PROJECT>), 0 Planners", async () => {
    planRecord(PLAN);
    const d = deps([issue("ACM-9801", { project: "Quotes redesign" })]);
    expect(await watch(d)).toEqual({ planned: [], joined: ["ACM-9801"], errors: [] });
    expect(d.planWorkOrder).not.toHaveBeenCalled();
    expect(joins(d)).toEqual([["ACM-9801", PLAN]]);
  });

  it("AC9: the ticket keeps its own repo (the account's), not the plan record's; autoIntake true", async () => {
    planRecord(PLAN);
    const d = deps([issue("ACM-9801", { project: "Quotes redesign" })]);
    await watch(d);
    expect(d.joinPlan.mock.calls[0][0]).toMatchObject({ ticket: "ACM-9801", account: "claude-acme", repo: ALFA, autoIntake: true });
  });

  it("AC9: the parent issue's plan record wins over the project's", async () => {
    planRecord("ACM-9800");
    planRecord(PLAN);
    const d = deps([issue("ACM-9801", { parent: "ACM-9800", project: "Quotes redesign" })]);
    await watch(d);
    expect(joins(d)).toEqual([["ACM-9801", "ACM-9800"]]);
  });

  it("joins do not count toward the cap of 3 plans", async () => {
    planRecord(PLAN);
    const plain = ["ACM-9901", "ACM-9902", "ACM-9903", "ACM-9904"].map((t) => issue(t));
    const d = deps([...plain, issue("ACM-9801", { project: "Quotes redesign" }), issue("ACM-9802", { project: "Quotes redesign" })]);
    const out = await watch(d);
    expect(planned(d)).toEqual(["ACM-9901", "ACM-9902", "ACM-9903"]);
    expect(out.joined).toEqual(["ACM-9801", "ACM-9802"]);
  });
});

describe("watchIntake: tickets of a project without a plan", () => {
  it("AC5: no plan record for the project: joinPlan(input, P-<PROJECT>), planWorkOrder 0 times (no Planner for the project)", async () => {
    const d = deps([issue("ACM-9801", { project: "Quotes redesign" }), issue("ACM-9802", { project: "Quotes redesign" })]);
    expect(await watch(d)).toEqual({ planned: [], joined: ["ACM-9801", "ACM-9802"], errors: [] });
    expect(d.planWorkOrder).not.toHaveBeenCalled();
    expect(joins(d)).toEqual([
      ["ACM-9801", PLAN],
      ["ACM-9802", PLAN],
    ]);
  });

  it("D3: the plan record is closed: a Planner for the ticket, as a ticket with no project", async () => {
    planRecord(PLAN, "2026-12-05T10:00:00-0300");
    const d = deps([issue("ACM-9801", { project: "Quotes redesign" })]);
    expect(await watch(d)).toEqual({ planned: ["ACM-9801"], joined: [], errors: [] });
    expect(d.joinPlan).not.toHaveBeenCalled();
  });

  it("no project, epic or parent: a Planner as today", async () => {
    const d = deps([issue("ACM-9801")]);
    expect(await watch(d)).toEqual({ planned: ["ACM-9801"], joined: [], errors: [] });
    expect(d.joinPlan).not.toHaveBeenCalled();
  });

  it("a join error is one line with the account and the ticket", async () => {
    const d = deps([issue("ACM-9801", { project: "Quotes redesign" })]);
    d.joinPlan.mockResolvedValueOnce({ error: "exists" } as never);
    expect(await watch(d)).toEqual({ planned: [], joined: [], errors: ["claude-acme ACM-9801: exists"] });
  });
});

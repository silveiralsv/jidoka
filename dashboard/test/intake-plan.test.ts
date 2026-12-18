// PLANO-SEM-PAI P1 · lib/intake.ts with plan records (replaces intake-join.test.ts: joinParent becomes joinPlan).
// Contracts fixed here:
// - `joinPlan(input: IntakeInput, plan: string, deps?)`: the same refusals as planWorkOrder but the repo (`bad_input`,
//   `unknown_account`, `exists`), then only the state file: `kind: work_order`, `plan: <plan>`, `paused: none`,
//   `status: ready`, `planner: none`, `repo:` the input's repo (`""` -> none), `client:` the account, `auto:` as given, no
//   `shape:` and no `parent:` line, and a Log line `ready: ...` that names the plan. No Herdr call. Result
//   `{ ok: true, id: <ticket>, joined: <plan> }`.
// - planWorkOrder writes `plan: none` and `paused: none`, and no `shape:` or `parent:` line.
// - `joinOrPlan(plan, repo, ticket, states, { planWorkOrder, joinPlan })` and planFromLink: an open plan record
//   (lib/plan-match.ts findPlan) -> joinPlan(input, <record id>) on the ticket's own repo (the record's repo only when the
//   ticket has none) (AC9); no record at all for the ticket's parent/project/epic -> joinPlan(input, planIdOf(ticket)),
//   no Planner (AC5); no parent/project/epic, or a closed record (D3) -> planWorkOrder as today.
// Every Herdr call is a fake; the workflows root is a temp folder.
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { readStates, type State } from "../lib/sources/states";
import { parseState } from "../lib/state-parse";
import { planRecord, realTmp } from "./runner-fixtures";

type Steps = { planWorkOrder: ReturnType<typeof vi.fn>; joinPlan: ReturnType<typeof vi.fn> };
type Mod = {
  joinPlan: (i: unknown, plan: string, d: unknown) => Promise<unknown>;
  joinOrPlan: (plan: unknown, repo: unknown, ticket: unknown, states: State[], steps: Steps) => Promise<unknown>;
  planWorkOrder: (i: unknown, d: unknown) => Promise<unknown>;
  planFromLink: (i: unknown, d: unknown) => Promise<unknown>;
};
const intake = async () => (await import("../lib/intake")) as unknown as Mod;

const NOW = new Date("2026-12-07T22:30:00Z");
const ALFA = "/Users/dev/www/app-alfa";
const BETA = "/Users/dev/www/app-beta";
const PLAN = "P-QUOTES-REDESIGN";
const T = "ACM-9801";
const TITLE = "Quotes: carrier line component";
const URL_ = `https://linear.app/acme/issue/${T}/quotes-carrier-line-component`;
const TOKEN = "test-token-aaaaaaaaWXYZ";
const LOCAL = { host: "127.0.0.1:4400" };
const ACCOUNTS = [
  { name: "claude", configDir: "/Users/dev/.claude", default: true },
  { name: "claude-acme", configDir: "/Users/dev/.claude-acme", default: false },
];

let root: string;
let W: string;

function deps(o: Record<string, unknown> = {}) {
  return {
    workflows: W,
    now: NOW,
    readStates: vi.fn(async () => readStates()),
    listAccounts: vi.fn(async () => ACCOUNTS),
    knownRepos: vi.fn(async () => [ALFA, BETA]),
    listSpaces: vi.fn(async () => []),
    openSpace: vi.fn(async () => ({ space: "sp00000000000000000000000000000new", tab: "tb0001", terminal: "t1" })),
    openSession: vi.fn(async () => ({ address: "t42", tab: "tb0002" })),
    closeTab: vi.fn(async () => {}),
    sessionEnvFrom: vi.fn(async () => ({})),
    ...o,
  };
}
const input = (o: Record<string, unknown> = {}) => ({ ticket: T, title: TITLE, url: URL_, account: "claude-acme", repo: ALFA, request: `${TITLE} ${URL_}`, autoIntake: false, ...o });

// A plan record on disk, as the register-plan skill writes it.
function writePlan(id = PLAN, o: { closed?: string; repo?: string } = {}) {
  mkdirSync(join(W, id), { recursive: true });
  writeFileSync(
    join(W, id, "state.md"),
    `---\nkind: plan\nticket: ${id}\ntitle: "Quotes redesign"\nurl: https://linear.app/acme/project/quotes-redesign\nrepo: ${o.repo ?? BETA}\napproved: 2026-12-01T09:00:00-0300\nclosed: ${o.closed ?? "none"}\n---\n\n## Log\n`,
  );
}
const text = (ticket = T) => readFileSync(join(W, ticket, "state.md"), "utf8");
const fm = (ticket = T) => parseState(text(ticket), ticket) as unknown as Record<string, unknown>;
const noOldFields = (ticket = T) => {
  expect(text(ticket)).not.toMatch(/^shape:/m);
  expect(text(ticket)).not.toMatch(/^parent:/m);
};
const herdrUntouched = (d: ReturnType<typeof deps>) => {
  expect(d.openSpace).not.toHaveBeenCalled();
  expect(d.openSession).not.toHaveBeenCalled();
  expect(existsSync(join(W, ".runner", "spaces.json"))).toBe(false);
};

beforeEach(() => {
  root = realTmp("jidoka-intake-plan-");
  W = join(root, "workflows");
  mkdirSync(W, { recursive: true });
  vi.stubEnv("HOME", "/Users/dev");
  vi.stubEnv("JIDOKA_WORKFLOWS", W);
  vi.stubEnv("JIDOKA_HC", "");
});
afterEach(() => {
  vi.unstubAllEnvs();
  rmSync(root, { recursive: true, force: true });
});

describe("joinPlan: the ready work order of a ticket with a plan", () => {
  it("AC9: returns { ok, id, joined } and writes a ready work order with plan: X, paused: none, its own repo", async () => {
    writePlan();
    const d = deps();
    expect(await (await intake()).joinPlan(input({ autoIntake: true }), PLAN, d)).toEqual({ ok: true, id: T, joined: PLAN });

    expect(fm()).toMatchObject({ ticket: T, kind: "work_order", plan: PLAN, paused: "none", status: "ready", planner: "none", repo: ALFA, client: "claude-acme", auto: "true" });
    noOldFields();
    expect((fm().log as { text: string }[]).some((l) => l.text.startsWith("ready:") && l.text.includes(PLAN))).toBe(true);
    herdrUntouched(d);
    expect(readdirSync(join(W, T))).toEqual(["state.md"]);
  });

  it("AC5: a plan id with no record at all is written the same way (the scheduler holds it)", async () => {
    expect(await (await intake()).joinPlan(input(), PLAN, deps())).toEqual({ ok: true, id: T, joined: PLAN });
    expect(fm()).toMatchObject({ plan: PLAN, status: "ready" });
  });

  it("no repo (\"\"): repo: none", async () => {
    await (await intake()).joinPlan(input({ repo: "" }), PLAN, deps());
    expect(fm()).toMatchObject({ repo: "none" });
  });

  it("refusals write nothing: bad_input, unknown_account, exists", async () => {
    const { joinPlan } = await intake();
    expect(await joinPlan(input({ ticket: "../ACM-9801" }), PLAN, deps())).toEqual({ error: "bad_input" });
    expect(await joinPlan(input({ account: "claude-nobody" }), PLAN, deps())).toEqual({ error: "unknown_account" });
    mkdirSync(join(W, T));
    writeFileSync(join(W, T, "state.md"), `---\nticket: ${T}\nstatus: planning\n---\n`);
    expect(await joinPlan(input(), PLAN, deps())).toEqual({ error: "exists" });
    expect(text()).toBe(`---\nticket: ${T}\nstatus: planning\n---\n`);
  });
});

describe("planWorkOrder: the new format", () => {
  it("plan: none and paused: none; no shape or parent line", async () => {
    const d = deps();
    expect(await (await intake()).planWorkOrder(input(), d)).toEqual({ ok: true, id: T, address: "t42" });
    expect(fm()).toMatchObject({ kind: "work_order", plan: "none", paused: "none", status: "planning" });
    noOldFields();
  });
});

describe("joinOrPlan: the routing of a Planejar", () => {
  const steps = (): Steps => ({
    planWorkOrder: vi.fn(async (i: { ticket: string }) => ({ ok: true, id: i.ticket, address: "t42" })),
    joinPlan: vi.fn(async (i: { ticket: string }, plan: string) => ({ ok: true, id: i.ticket, joined: plan })),
  });
  const plan = { ticket: T, title: TITLE, url: URL_, account: "claude-acme", request: TITLE, autoIntake: false };

  it("AC9: an open plan record: joinPlan with its id and the ticket's own repo, 0 Planners", async () => {
    const s = steps();
    expect(await (await intake()).joinOrPlan(plan, ALFA, { project: "Quotes redesign" }, [planRecord(PLAN, { repo: BETA })], s)).toEqual({ ok: true, id: T, joined: PLAN });
    expect(s.planWorkOrder).not.toHaveBeenCalled();
    expect(s.joinPlan).toHaveBeenCalledWith(expect.objectContaining({ ticket: T, repo: ALFA }), PLAN);
  });

  it("answer 4: an open plan record and no repo for the ticket (a question): joinPlan with repo \"\" (none), no question back", async () => {
    const s = steps();
    expect(await (await intake()).joinOrPlan(plan, { question: "repo" }, { parent: "ACM-9800" }, [planRecord("ACM-9800", { repo: BETA })], s)).toEqual({ ok: true, id: T, joined: "ACM-9800" });
    expect(s.joinPlan).toHaveBeenCalledWith(expect.objectContaining({ repo: "" }), "ACM-9800");
  });

  it("answer 4: no plan record and no repo for the ticket: joinPlan with repo \"\", no question back", async () => {
    const s = steps();
    await (await intake()).joinOrPlan(plan, { question: "repo" }, { project: "Quotes redesign" }, [], s);
    expect(s.joinPlan).toHaveBeenCalledWith(expect.objectContaining({ repo: "" }), PLAN);
  });

  it("answer 3: parent issue and project with no open record: the pending id is the parent issue", async () => {
    const s = steps();
    await (await intake()).joinOrPlan(plan, ALFA, { parent: "ACM-9800", project: "Quotes redesign" }, [], s);
    expect(s.joinPlan).toHaveBeenCalledWith(expect.anything(), "ACM-9800");
  });

  it("answer 3: parent issue with no record, project with an open record: the project's", async () => {
    const s = steps();
    await (await intake()).joinOrPlan(plan, ALFA, { parent: "ACM-9800", project: "Quotes redesign" }, [planRecord(PLAN)], s);
    expect(s.joinPlan).toHaveBeenCalledWith(expect.anything(), PLAN);
  });

  it("AC5: a project with no plan record: joinPlan(P-<PROJECT>), 0 Planners for the project or the ticket", async () => {
    const s = steps();
    expect(await (await intake()).joinOrPlan(plan, ALFA, { project: "Quotes redesign" }, [], s)).toEqual({ ok: true, id: T, joined: PLAN });
    expect(s.planWorkOrder).not.toHaveBeenCalled();
    expect(s.joinPlan).toHaveBeenCalledWith(expect.objectContaining({ ticket: T, repo: ALFA }), PLAN);
  });

  it("D3: the plan record is closed: a Planner for the ticket, as a ticket with no project", async () => {
    const s = steps();
    await (await intake()).joinOrPlan(plan, ALFA, { project: "Quotes redesign" }, [planRecord(PLAN, { closed: new Date("2026-12-05T10:00:00-03:00") })], s);
    expect(s.joinPlan).not.toHaveBeenCalled();
    expect(s.planWorkOrder).toHaveBeenCalledWith(expect.objectContaining({ ticket: T, repo: ALFA }));
  });

  it("no parent, project or epic: a Planner, as today", async () => {
    const s = steps();
    await (await intake()).joinOrPlan(plan, ALFA, {}, [planRecord(PLAN)], s);
    expect(s.joinPlan).not.toHaveBeenCalled();
    expect(s.planWorkOrder).toHaveBeenCalledTimes(1);
  });
});

describe("planFromLink: the Plan button", () => {
  const WS = { "claude-acme": { name: "Acme", urlKey: "acme" } } as Record<string, { name: string; urlKey: string }>;
  const linkDeps = (issue: Record<string, unknown>) => ({
    ...deps(),
    linearWorkspace: vi.fn(async (a: string) => WS[a] ?? null),
    linearToken: vi.fn(async (a: string) => (a === "claude-acme" ? TOKEN : null)),
    createLinear: vi.fn(() => ({ resolveUrl: vi.fn(async () => issue), viewer: vi.fn(), notifications: vi.fn(), myTodo: vi.fn() })),
    shortcutWorkspace: vi.fn(async () => null),
    shortcutToken: vi.fn(async () => null),
    createShortcut: vi.fn(),
  });
  const issue = (o: { parent?: string | null; project?: string | null } = {}) => ({ kind: "issue", identifier: T, title: TITLE, url: URL_, team: "ACM", project: o.project ?? null, parent: o.parent ?? null });
  const go = async (d: ReturnType<typeof linkDeps>) => (await intake()).planFromLink({ url: URL_, account: "claude-acme", repo: ALFA, headers: LOCAL }, d);

  it("AC9: the project has an open plan: a ready work order with plan: X on the ticket's repo, no Planner", async () => {
    writePlan();
    const d = linkDeps(issue({ project: "Quotes redesign" }));
    expect(await go(d)).toEqual({ ok: true, id: T, joined: PLAN });
    expect(fm()).toMatchObject({ plan: PLAN, status: "ready", repo: ALFA, auto: "false" });
    herdrUntouched(d);
  });

  it("AC5: the project has no plan record: a ready work order with plan: P-<PROJECT>, no Planner", async () => {
    const d = linkDeps(issue({ project: "Quotes redesign" }));
    expect(await go(d)).toEqual({ ok: true, id: T, joined: PLAN });
    expect(fm()).toMatchObject({ plan: PLAN, status: "ready" });
    expect(existsSync(join(W, PLAN))).toBe(false); // no folder and no Planner for the project
    herdrUntouched(d);
  });

  it("D3: the project's plan is closed: a Planner for the ticket, plan: none", async () => {
    writePlan(PLAN, { closed: "2026-12-05T10:00:00-0300" });
    const d = linkDeps(issue({ project: "Quotes redesign" }));
    expect(await go(d)).toEqual({ ok: true, id: T, address: "t42" });
    expect(fm()).toMatchObject({ plan: "none", status: "planning" });
    noOldFields();
  });

  it("answer 5 (RF4): a project link: project_needs_plan, no state written, no Planner", async () => {
    const d = linkDeps({ kind: "project", id: "p1", name: "Quotes redesign", url: "https://linear.app/acme/project/quotes-redesign-0a1b", issues: [] });
    expect(await (await intake()).planFromLink({ url: "https://linear.app/acme/project/quotes-redesign-0a1b", account: "claude-acme", repo: ALFA, headers: LOCAL }, d)).toEqual({ error: "project_needs_plan" });
    expect(readdirSync(W)).toEqual([]);
    herdrUntouched(d);
  });

  it("no project: a Planner as today, plan: none", async () => {
    const d = linkDeps(issue());
    expect(await go(d)).toEqual({ ok: true, id: T, address: "t42" });
    expect(d.openSession).toHaveBeenCalledTimes(1);
    expect(fm()).toMatchObject({ plan: "none" });
  });
});

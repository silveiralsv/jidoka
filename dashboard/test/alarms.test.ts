// board-org-alarms · scheduler alarms, model-free (AC9, AC10, AC11).
// Contracts fixed here (the manifest ~/claude-workflows/board-org-alarms/tdd.md has the full text):
// - runner/alarms.ts (new):
//   `ALARM_AFTER_MS = 30 * 60_000`;
//   `Alarm = { id: string; kind: AlarmKind; ticket: string | null; since: Date; seen: string }`, AlarmKind =
//   "lead_stopped" | "planner_stopped" | "session_error" | "no_session" | "repeated_error" | "no_repo" (the dashboard adds
//   "scheduler_silent");
//   `alarmsOf(input: AlarmInput, now: Date): { candidates: Record<string, string>; alarms: Alarm[] }`, pure, where
//   `AlarmInput = { states: State[]; terminals: Terminal[] (runner/failover.ts, the live local terminals with labels,
//   status and, for an ended one, its screen); limits: AccountLimits[]; waiting: Waiting[] (decide's); errors: { ticket:
//   string | null; line: string }[] (this pass's scheduler and intake error lines); candidates: Record<string, string>
//   (the previous alarms.json candidates, id -> first-seen ISO time; {} when none) }`. Every condition that holds now is
//   a candidate, first seen at its previous time (else now); a candidate that no longer holds is dropped (the alarm goes
//   away by itself). A candidate older than ALARM_AFTER_MS is an alarm with `since` = its first-seen time; a
//   repeated_error is an alarm as soon as it holds in two consecutive calls. Ids are stable across calls.
//   `recordAlarms(workflows: string, input: Omit<AlarmInput, "candidates">, now: Date): Promise<Alarm[]>`: reads
//   `<workflows>/.runner/alarms.json` (missing or broken: no memory), calls alarmsOf, writes `{ candidates, alarms, at:
//   now ISO }` atomically, returns the alarms.
// - lib/alarms.ts (new): `readAlarms(now?: Date): Promise<Alarm[]>` reads `<workflowsRoot()>/.runner/alarms.json`, never
//   writes, never throws; `since` comes back as a Date. Missing file: []. When the file's `at` is more than 5 minutes
//   before `now`, one more alarm `{ kind: "scheduler_silent", ticket: null, since: <at> }`.
// - lib/notifications.ts: `badgeCount(groups, alarms) = unreadCount(groups) + alarms.length` (the sidebar and tab bar
//   badge); the page's unread count stays unreadCount.
// - lib/work-orders.ts `Need` gains `{ reason: "alarm" }`: listTasks gives it to a task whose ticket has an alarm in
//   alarms.json and that needs nothing else (needOf first). i18n `tasks.need.alarm` in both languages.
import { mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { State } from "../lib/sources/states";
import { snapshot } from "./helpers";
import { planRecord, realTmp, wo } from "./runner-fixtures";

type Alarm = { id: string; kind: string; ticket: string | null; since: Date; seen: string };
type Term = {
  address: string;
  state?: string;
  labels?: Record<string, string>;
  status?: { state?: string; msg?: string } | null;
  screen?: string;
};
type In = {
  states: State[];
  terminals: Term[];
  limits: unknown[];
  waiting: { ticket: string; reason: string; ids?: string[] }[];
  errors: { ticket: string | null; line: string }[];
  candidates: Record<string, string>;
};
type Mod = {
  ALARM_AFTER_MS: number;
  alarmsOf: (input: In, now: Date) => { candidates: Record<string, string>; alarms: Alarm[] };
  recordAlarms: (workflows: string, input: Omit<In, "candidates">, now: Date) => Promise<Alarm[]>;
};
const alarms = async () => (await import("../runner/alarms")) as unknown as Mod;

const T0 = new Date("2026-12-10T12:00:00Z");
const MIN = 60_000;
const at = (minutes: number) => new Date(T0.getTime() + minutes * MIN);
const base = (o: Partial<In> = {}): In => ({ states: [], terminals: [], limits: [], waiting: [], errors: [], candidates: {}, ...o });
const term = (role: string, ticket: string, status: string | null, o: Partial<Term> = {}): Term => ({
  address: `t-${role}-${ticket}`,
  state: "live",
  labels: { role, ticket, client: "claude-acme", "herdr.space": "sp1" },
  status: status === null ? null : { state: status, msg: "" },
  ...o,
});
const SPEND = "You've hit your org's monthly spend limit · run /usage-credits";

// The alarms after the input held from T0 to T0 + `minutes` (two calls, the memory carried between them).
async function after(input: In, minutes: number): Promise<Alarm[]> {
  const { alarmsOf } = await alarms();
  const first = alarmsOf(input, T0);
  return alarmsOf({ ...input, candidates: first.candidates }, at(minutes)).alarms;
}
const kinds = (list: Alarm[]) => list.map((a) => [a.kind, a.ticket]).sort();

// ---------- AC9: the threshold and the memory ----------

describe("AC9: alarmsOf, the 30 minutes and the memory across ticks", () => {
  const STOPPED = () => base({ states: [wo("ACM-1", { status: "running" })], terminals: [term("lead", "ACM-1", "done")] });

  it("AC9: ALARM_AFTER_MS is 30 minutes", async () => {
    expect((await alarms()).ALARM_AFTER_MS).toBe(30 * MIN);
  });

  it("AC9: a condition seen now is a candidate, not yet an alarm", async () => {
    const out = (await alarms()).alarmsOf(STOPPED(), T0);
    expect(out.alarms).toEqual([]);
    expect(Object.values(out.candidates)).toEqual([T0.toISOString()]);
  });

  it("AC9: under 30 minutes no alarm; over 30 minutes an alarm whose `since` is the first time seen", async () => {
    expect(await after(STOPPED(), 29)).toEqual([]);
    expect(await after(STOPPED(), 31)).toEqual([{ id: expect.any(String), kind: "lead_stopped", ticket: "ACM-1", since: T0, seen: expect.any(String) }]);
  });

  it("AC9: the first-seen time survives many ticks and the id stays the same", async () => {
    const { alarmsOf } = await alarms();
    let candidates: Record<string, string> = {};
    let last: Alarm[] = [];
    for (const m of [0, 10, 20, 31, 45]) ({ candidates, alarms: last } = alarmsOf({ ...STOPPED(), candidates }, at(m)));
    expect(Object.values(candidates)).toEqual([T0.toISOString()]);
    expect(last.map((a) => [a.kind, a.since])).toEqual([["lead_stopped", T0]]);
    expect(Object.keys(candidates)).toEqual([last[0].id]);
  });

  it("AC9: a condition that no longer holds is dropped: the alarm goes away by itself, and a new stop starts over", async () => {
    const { alarmsOf } = await alarms();
    const first = alarmsOf(STOPPED(), T0);
    const working = { ...STOPPED(), terminals: [term("lead", "ACM-1", "working")], candidates: first.candidates };
    expect(alarmsOf(working, at(40))).toEqual({ candidates: {}, alarms: [] });
    const again = alarmsOf({ ...STOPPED(), candidates: {} }, at(41));
    expect(Object.values(again.candidates)).toEqual([at(41).toISOString()]);
  });

  it("AC9: candidates of other conditions stay while one is dropped", async () => {
    const { alarmsOf } = await alarms();
    const two = base({ states: [wo("ACM-1", { status: "running" }), wo("ACM-2", { status: "running" })], terminals: [term("lead", "ACM-1", "done"), term("lead", "ACM-2", "idle")] });
    const first = alarmsOf(two, T0);
    expect(Object.keys(first.candidates)).toHaveLength(2);
    const one = { ...two, terminals: [term("lead", "ACM-1", "done"), term("lead", "ACM-2", "working")], candidates: first.candidates };
    const out = alarmsOf(one, at(31));
    expect(kinds(out.alarms)).toEqual([["lead_stopped", "ACM-1"]]);
    expect(Object.keys(out.candidates)).toHaveLength(1);
  });

  it("AC9: pure: the input is not changed", async () => {
    const input = STOPPED();
    const copy = structuredClone(input);
    (await alarms()).alarmsOf(input, T0);
    expect(input).toEqual(copy);
  });
});

// ---------- AC9: each kind ----------

describe("AC9: lead_stopped", () => {
  const lead = (status: string, wos: Partial<State> = {}, t: Partial<Term> = {}, limits: unknown[] = []) =>
    base({ states: [wo("ACM-1", { status: "running", ...wos })], terminals: [term("lead", "ACM-1", status, t)], limits });

  it("AC9: a live Lead `done` or `idle` while its work order runs", async () => {
    expect(kinds(await after(lead("done"), 31))).toEqual([["lead_stopped", "ACM-1"]]);
    expect(kinds(await after(lead("idle", { status: "implementing" }), 31))).toEqual([["lead_stopped", "ACM-1"]]);
  });

  it("AC9: a Lead at work, or a terminal that is not live: no lead_stopped", async () => {
    expect(await after(lead("working"), 31)).toEqual([]);
    expect(kinds(await after(lead("done", {}, { state: "exited" }), 31)).filter(([k]) => k === "lead_stopped")).toEqual([]);
  });

  for (const [why, wos] of [
    ["its work order is pr_open", { status: "pr_open" }],
    ["its work order is done", { status: "done" }],
    ["its work order is cancelled", { status: "cancelled" }],
    ["its work order is blocked (waits for the person)", { status: "blocked" }],
    ["its work order failed (waits for the person)", { status: "failed" }],
    ["its work order has an open `## Needs you` item", { asks: [{ at: null, text: "deploy · approve the migration", id: "a1", why: null, recommendation: null, after: null, answer: null }] }],
  ] as const)
    it(`AC9: never when ${why}`, async () => {
      expect(await after(lead("done", wos as Partial<State>), 45)).toEqual([]);
    });

  it("AC9: never while it waits for its limit to reset (it said `usage limit`, the 5-hour limit resets later)", async () => {
    const limits = [{ account: "claude-acme", week: { used: 40, resetsAt: new Date("2026-12-13T12:00:00Z") }, fiveHour: { used: 100, resetsAt: at(120) }, at: T0, stale: false }];
    const input = lead("done", {}, { screen: "⏺ Running the tests\n⏺ Usage limit reached · resets 2pm" }, limits);
    expect(await after(input, 45)).toEqual([]);
  });

  it("AC9: once that limit has reset and the Lead is still stopped, it alarms", async () => {
    const limits = [{ account: "claude-acme", week: { used: 40, resetsAt: new Date("2026-12-13T12:00:00Z") }, fiveHour: { used: 0, resetsAt: at(-60) }, at: T0, stale: false }];
    const input = lead("done", {}, { screen: "⏺ Usage limit reached · resets 11am" }, limits);
    expect(kinds(await after(input, 31))).toEqual([["lead_stopped", "ACM-1"]]);
  });
});

describe("AC9: planner_stopped", () => {
  const planner = (status: string, wos: Partial<State> = {}) =>
    base({ states: [wo("ACM-2", { status: "planning", ...wos })], terminals: [term("planner", "ACM-2", status)] });

  it("AC9: a live Planner `done` or `idle` while its work order is still planning", async () => {
    expect(kinds(await after(planner("done"), 31))).toEqual([["planner_stopped", "ACM-2"]]);
    expect(kinds(await after(planner("idle"), 31))).toEqual([["planner_stopped", "ACM-2"]]);
  });

  it("a Planner at a Claude Code dialog (`blocked`) is session_blocked on the first pass, with the dialog in `seen`, and never planner_stopped", async () => {
    const m = await alarms();
    const input = base({ states: [wo("ACM-2", { status: "planning" })], terminals: [term("planner", "ACM-2", "blocked", { status: { state: "blocked", msg: "trust this folder" } })] });
    const first = m.alarmsOf(input, T0).alarms;
    expect(kinds(first)).toEqual([["session_blocked", "ACM-2"]]);
    expect(first[0].seen).toBe("planner · blocked: trust this folder");
    expect(kinds(await after(input, 31))).toEqual([["session_blocked", "ACM-2"]]);
    expect(m.alarmsOf(base({ states: input.states, terminals: [term("planner", "ACM-2", "working")] }), at(1)).alarms).toEqual([]); // answered: gone
  });

  it("AC9: never while it waits for the person: an open `## Needs you` item", async () => {
    const asks = [{ at: null, text: "question · which repository holds the export?", id: "a1", why: null, recommendation: null, after: null, answer: null }];
    expect(await after(planner("done", { asks }), 45)).toEqual([]);
  });

  it("AC9: never inside the veto window (a `veto window open` Log line while planning)", async () => {
    const log = [{ at: T0, text: "planning: score 9, veto window open until 12:10" }];
    expect(await after(planner("idle", { log }), 45)).toEqual([]);
  });

  it("AC9: never once the plan waits for approval, or a Planner at work", async () => {
    expect(await after(planner("done", { status: "waiting_approval" }), 45)).toEqual([]);
    expect(await after(planner("working"), 45)).toEqual([]);
  });
});

describe("AC9: session_error", () => {
  it("AC9: a role terminal in `error` that is not the spend limit", async () => {
    for (const role of ["lead", "planner", "chat"]) {
      const input = base({ states: [wo("ACM-3", { status: role === "planner" ? "planning" : "running" })], terminals: [term(role, "ACM-3", null, { status: { state: "error", msg: "API Error: 500" } })] });
      expect(kinds(await after(input, 31)), role).toEqual([["session_error", "ACM-3"]]);
    }
  });

  it("AC9: the spend limit is failover's job: no alarm", async () => {
    const input = base({ states: [wo("ACM-3", { status: "running" })], terminals: [term("lead", "ACM-3", null, { status: { state: "error", msg: SPEND } })] });
    expect(await after(input, 45)).toEqual([]);
  });

  it("AC9: a terminal with no role label is not a session of the line", async () => {
    const input = base({ terminals: [{ address: "t9", state: "live", labels: {}, status: { state: "error", msg: "API Error: 500" } }] });
    expect(await after(input, 45)).toEqual([]);
  });
});

describe("AC9: no_session", () => {
  it("AC9: a single or child work order in a running status with no live session of its ticket", async () => {
    for (const status of ["running", "implementing", "verifying"]) {
      const input = base({ states: [wo("ACM-4", { status }), wo("ACM-5", { status, plan: "ACM-9" })] });
      expect(kinds(await after(input, 31)), status).toEqual([
        ["no_session", "ACM-4"],
        ["no_session", "ACM-5"],
      ]);
    }
  });

  it("AC9: a terminal of the ticket that is not live does not count as its session", async () => {
    const input = base({ states: [wo("ACM-4", { status: "running" })], terminals: [term("lead", "ACM-4", "done", { state: "exited" })] });
    expect(kinds(await after(input, 31))).toEqual([["no_session", "ACM-4"]]);
  });

  it("AC9: a live session of the ticket: no no_session", async () => {
    const input = base({ states: [wo("ACM-4", { status: "running" })], terminals: [term("lead", "ACM-4", "working")] });
    expect(await after(input, 45)).toEqual([]);
  });

  it("AC9: not running (ready, pr_open, blocked, waiting_approval, done), a plan record, or a v1 state file: no alarm", async () => {
    const input = base({
      states: [
        wo("ACM-6", { status: "ready" }),
        wo("ACM-7", { status: "pr_open" }),
        wo("ACM-8", { status: "blocked" }),
        wo("ACM-9", { status: "waiting_approval" }),
        wo("ACM-10", { status: "done" }),
        planRecord("ACM-11", { status: "running" }), // PLANO-SEM-PAI P1: a plan record, no longer a shape: parent work order
        wo("ACM-12", { status: "running", kind: null }),
      ],
    });
    expect(await after(input, 45)).toEqual([]);
  });
});

describe("AC9: no_repo", () => {
  it("AC9: a work order that waits with `no_repo` for 30 minutes", async () => {
    const input = base({ states: [wo("ACM-13", { repo: null })], waiting: [{ ticket: "ACM-13", reason: "no_repo" }] });
    expect(await after(input, 29)).toEqual([]);
    expect(kinds(await after(input, 31))).toEqual([["no_repo", "ACM-13"]]);
  });

  it("AC9: the other waiting reasons are the scheduler's normal work: no alarm", async () => {
    const input = base({
      states: [wo("ACM-14"), wo("ACM-15"), wo("ACM-16")],
      waiting: [
        { ticket: "ACM-14", reason: "limit" },
        { ticket: "ACM-15", reason: "dependency", ids: ["ACM-14"] },
        { ticket: "ACM-16", reason: "account_limit" },
      ],
    });
    expect(await after(input, 45)).toEqual([]);
  });
});

describe("AC9: repeated_error", () => {
  const E = (line: string, ticket: string | null = "ACM-17") => base({ errors: [{ ticket, line }] });

  it("AC9: the same error line of the same ticket in two consecutive passes", async () => {
    const { alarmsOf } = await alarms();
    const first = alarmsOf(E("acme ACM-17: hc_failed"), T0);
    expect(first.alarms).toEqual([]);
    const second = alarmsOf({ ...E("acme ACM-17: hc_failed"), candidates: first.candidates }, at(1));
    expect(second.alarms.map((a) => [a.kind, a.ticket, a.since])).toEqual([["repeated_error", "ACM-17", T0]]);
  });

  it("AC9: another line for the ticket, or a pass without the error, starts over", async () => {
    const { alarmsOf } = await alarms();
    const first = alarmsOf(E("acme ACM-17: hc_failed"), T0);
    expect(alarmsOf({ ...E("start_lead ACM-17: no worktree"), candidates: first.candidates }, at(1)).alarms).toEqual([]);
    const gap = alarmsOf({ ...base(), candidates: first.candidates }, at(1));
    expect(gap).toEqual({ candidates: {}, alarms: [] });
    expect(alarmsOf({ ...E("acme ACM-17: hc_failed"), candidates: gap.candidates }, at(2)).alarms).toEqual([]);
  });
});

// ---------- AC9: alarms.json ----------

describe("AC9: recordAlarms keeps the memory in <workflows>/.runner/alarms.json", () => {
  let root: string;
  const file = () => join(root, ".runner", "alarms.json");
  const json = () => JSON.parse(readFileSync(file(), "utf8"));
  const input = () => ({ states: [wo("ACM-1", { status: "running" })], terminals: [term("lead", "ACM-1", "done")], limits: [], waiting: [], errors: [] });
  beforeEach(() => {
    root = realTmp("jidoka-alarms-");
  });
  afterEach(() => rmSync(root, { recursive: true, force: true }));

  it("AC9: no file yet: writes { candidates, alarms: [], at }", async () => {
    expect(await (await alarms()).recordAlarms(root, input(), T0)).toEqual([]);
    const f = json();
    expect(f.at).toBe(T0.toISOString());
    expect(f.alarms).toEqual([]);
    expect(Object.values(f.candidates)).toEqual([T0.toISOString()]);
  });

  it("AC9: the next tick reads it: 31 minutes later the alarm is returned and written, `since` as an ISO time", async () => {
    const { recordAlarms } = await alarms();
    await recordAlarms(root, input(), T0);
    const out = await recordAlarms(root, input(), at(31));
    expect(out.map((a) => [a.kind, a.ticket, a.since])).toEqual([["lead_stopped", "ACM-1", T0]]);
    const f = json();
    expect(f.at).toBe(at(31).toISOString());
    expect(f.alarms).toEqual([{ id: out[0].id, kind: "lead_stopped", ticket: "ACM-1", since: T0.toISOString(), seen: out[0].seen }]);
  });

  it("AC9: a stop that ends clears the file's alarm on the next tick", async () => {
    const { recordAlarms } = await alarms();
    await recordAlarms(root, input(), T0);
    await recordAlarms(root, input(), at(31));
    expect(await recordAlarms(root, { ...input(), terminals: [term("lead", "ACM-1", "working")] }, at(32))).toEqual([]);
    expect(json()).toEqual({ candidates: {}, alarms: [], at: at(32).toISOString() });
  });

  it("AC9: a broken file is no memory: never thrown, replaced by a good one", async () => {
    mkdirSync(join(root, ".runner"), { recursive: true });
    writeFileSync(file(), "{ candidates: ");
    expect(await (await alarms()).recordAlarms(root, input(), T0)).toEqual([]);
    expect(json().at).toBe(T0.toISOString());
  });

  it("AC9: written atomically: no temp file left next to it, the other files of .runner stay", async () => {
    mkdirSync(join(root, ".runner"), { recursive: true });
    writeFileSync(join(root, ".runner", "spaces.json"), "{}");
    const { recordAlarms } = await alarms();
    await recordAlarms(root, input(), T0);
    await recordAlarms(root, input(), at(1));
    expect(readdirSync(join(root, ".runner")).sort()).toEqual(["alarms.json", "spaces.json"]);
  });
});

// ---------- AC10: the dashboard's read ----------

describe("AC10: readAlarms (the dashboard) reads alarms.json, never writes", () => {
  let W: string;
  const NOW = at(60);
  const readAlarms = async (now = NOW) => ((await import("../lib/alarms")) as unknown as { readAlarms: (now?: Date) => Promise<Alarm[]> }).readAlarms(now);
  const write = (body: unknown) => {
    mkdirSync(join(W, ".runner"), { recursive: true });
    writeFileSync(join(W, ".runner", "alarms.json"), typeof body === "string" ? body : JSON.stringify(body));
  };
  const LEAD = { id: "lead_stopped:ACM-1", kind: "lead_stopped", ticket: "ACM-1", since: T0.toISOString(), seen: "lead · done" };
  beforeEach(() => {
    vi.resetModules();
    W = realTmp("jidoka-alarms-read-");
    vi.stubEnv("JIDOKA_WORKFLOWS", W);
  });
  afterEach(() => {
    vi.unstubAllEnvs();
    rmSync(W, { recursive: true, force: true });
  });

  it("AC10: a fresh file: its alarms, `since` as a Date", async () => {
    write({ candidates: { [LEAD.id]: LEAD.since }, alarms: [LEAD], at: at(59).toISOString() });
    expect(await readAlarms()).toEqual([{ ...LEAD, since: T0 }]);
  });

  it("AC10: no file: no alarm", async () => {
    expect(await readAlarms()).toEqual([]);
  });

  it("AC10: `at` more than 5 minutes ago: one more alarm scheduler_silent, no ticket, since `at`", async () => {
    write({ candidates: {}, alarms: [], at: at(54).toISOString() });
    expect(await readAlarms()).toEqual([expect.objectContaining({ kind: "scheduler_silent", ticket: null, since: at(54) })]);
  });

  it("AC10: `at` 4 minutes ago: the scheduler is alive, no scheduler_silent", async () => {
    write({ candidates: {}, alarms: [], at: at(56).toISOString() });
    expect(await readAlarms()).toEqual([]);
  });

  it("AC10: a silent scheduler keeps the alarms it wrote too", async () => {
    write({ candidates: {}, alarms: [LEAD], at: at(40).toISOString() });
    expect((await readAlarms()).map((a) => a.kind).sort()).toEqual(["lead_stopped", "scheduler_silent"]);
  });

  it("AC10: a broken file never throws", async () => {
    write("{ alarms: ");
    expect(Array.isArray(await readAlarms())).toBe(true);
  });

  it("AC10: reads only", async () => {
    write({ candidates: {}, alarms: [LEAD], at: at(10).toISOString() });
    const before = snapshot(W);
    await readAlarms();
    expect(snapshot(W)).toEqual(before);
  });
});

// ---------- AC11: the badge and the Tasks mark ----------

describe("AC11: the Notificações badge counts the alarms", () => {
  const item = (id: string, read: boolean) => ({ id, read });
  const groups = [
    { account: "claude-acme", workspace: "Acme", state: "ok", items: [item("n1", false), item("n2", true), item("n3", false)] },
    { account: "claude-beta", workspace: null, state: "no_token", items: [] },
  ];
  const ALARMS = [
    { id: "lead_stopped:ACM-1", kind: "lead_stopped", ticket: "ACM-1", since: T0, seen: "" },
    { id: "scheduler_silent", kind: "scheduler_silent", ticket: null, since: T0, seen: "" },
  ];
  const notes = async () => (await import("../lib/notifications")) as unknown as { badgeCount: (g: unknown, a: unknown) => number; unreadCount: (g: unknown) => number };

  it("AC11: badgeCount = the unread notifications + the alarms", async () => {
    const n = await notes();
    expect(n.badgeCount(groups, ALARMS)).toBe(4);
    expect(n.badgeCount(groups, [])).toBe(2);
    expect(n.badgeCount([], ALARMS)).toBe(2);
  });

  it("AC11: the page's unread count does not count alarms", async () => {
    expect((await notes()).unreadCount(groups)).toBe(2);
  });
});

describe("AC11: a task with an alarm has the amber `needs you` mark", () => {
  let R: string;
  let W: string;
  const NOW = at(10);
  const writeState = (ticket: string, status: string, body = "") => {
    mkdirSync(join(W, ticket), { recursive: true });
    writeFileSync(
      join(W, ticket, "state.md"),
      `---\nticket: ${ticket}\ntitle: Work order ${ticket}\nkind: work_order\nshape: single\nparent: none\ndepends_on: none\nrepo: /Users/dev/www/app-alfa\naccount: claude-acme\npr: none\nstatus: ${status}\nupdated: ${T0.toISOString()}\n---\n\n## Needs you\n${body}\n## Log\n`,
    );
  };
  beforeEach(() => {
    vi.resetModules();
    R = realTmp("jidoka-alarms-tasks-");
    W = join(R, "workflows");
    mkdirSync(W, { recursive: true });
    writeFileSync(join(W, "settings.json"), JSON.stringify({ boards: { acme: { name: "Acme", accounts: ["claude-acme"] } } }));
    for (const a of ["claude", "claude-acme"]) mkdirSync(join(R, "Users/dev", `.${a}`, "projects"), { recursive: true });
    writeState("ACM-480", "running");
    writeState("ACM-481", "running");
    writeState("ACM-482", "running", `\n- ${T0.toISOString()} · a1 · question · Which export format?\n`);
    mkdirSync(join(W, ".runner"), { recursive: true });
    const alarm = (ticket: string | null, kind: string) => ({ id: `${kind}:${ticket}`, kind, ticket, since: T0.toISOString(), seen: "" });
    writeFileSync(
      join(W, ".runner", "alarms.json"),
      JSON.stringify({ candidates: {}, alarms: [alarm("ACM-480", "lead_stopped"), alarm("ACM-482", "lead_stopped"), alarm(null, "repeated_error")], at: at(9).toISOString() }),
    );
    vi.stubEnv("HOME", join(R, "Users/dev"));
    vi.stubEnv("JIDOKA_WORKFLOWS", W);
    vi.stubEnv("JIDOKA_VAULT", join(R, "vault"));
    vi.stubEnv("JIDOKA_SECRETS", join(R, "secrets", "secrets.json"));
    vi.stubEnv("JIDOKA_CLAUDE_HOMES", ["claude", "claude-acme"].map((a) => join(R, "Users/dev", `.${a}`)).join(","));
  });
  afterEach(() => {
    vi.unstubAllEnvs();
    rmSync(R, { recursive: true, force: true });
  });

  const list = async () => {
    const { listTasks } = await import("../lib/tasks");
    const none = () => ({ myTasks: async () => [] });
    const out = await listTasks({ createLinear: none as never, createShortcut: none as never, now: () => NOW.getTime() });
    return Object.fromEntries(out.tasks.map((t) => [t.id, t.need]));
  };

  it("AC11: the alarm's task needs the user (`alarm`); a task with no alarm does not", async () => {
    const need = await list();
    expect(need["ACM-480"]).toEqual({ reason: "alarm" });
    expect(need["ACM-481"]).toBeNull();
  });

  it("AC11: what the work order already needs comes first (needOf)", async () => {
    expect((await list())["ACM-482"]).toEqual({ reason: "answer", count: 1 });
  });

  it("AC11: the `needs you` filter keeps the alarm's task", async () => {
    const { listTasks } = await import("../lib/tasks");
    const none = () => ({ myTasks: async () => [] });
    const out = await listTasks({ createLinear: none as never, createShortcut: none as never, now: () => NOW.getTime() }, { needs: true });
    expect(out.tasks.map((t) => t.id).sort()).toEqual(["ACM-480", "ACM-482"]);
  });
});

// ---------- AC8, AC10, AC11: the texts ----------

describe("AC8 / AC10 / AC11: the texts of the design are in the dictionaries", () => {
  const load = (lang: string) => JSON.parse(readFileSync(new URL(`../lib/i18n/${lang}.json`, import.meta.url), "utf8")) as Record<string, unknown>;
  const get = (dict: Record<string, unknown>, key: string) => key.split(".").reduce<unknown>((o, k) => (o as Record<string, unknown> | undefined)?.[k], dict);
  const leaves = (o: unknown): unknown[] => (o && typeof o === "object" ? Object.values(o).flatMap(leaves) : [o]);

  it("AC11: `tasks.need.alarm` is a non-empty text in en and pt-BR", () => {
    for (const lang of ["en", "pt-BR"]) {
      const v = get(load(lang), "tasks.need.alarm");
      expect(typeof v === "string" && v.trim() !== "", lang).toBe(true);
    }
  });

  it("AC8 / AC10: pt-BR has the labels the approved design shows", () => {
    const pt = leaves(load("pt-BR"));
    for (const text of ["Organizações do GitHub", "Pasta dos repositórios", "Repositórios encontrados", "Alarmes do scheduler", "Abrir task", "Ver log"]) expect(pt, text).toContain(text);
  });
});

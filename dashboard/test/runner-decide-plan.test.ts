// PLANO-SEM-PAI P1 · runner/decide.ts with plan records (replaces runner-decide-parent.test.ts and
// runner-decide-ac19.test.ts, whose parent/child rules P1 removes).
// - Start candidates: every `kind: work_order` with `status: ready` (no `shape` test). Order: priority, then age;
//   maxParallel per group; the same for tickets with and without a plan (AC3).
// - A plan record (`kind: plan`) is never a candidate and never gets an action (AC1).
// - A ticket with `plan: X` and no OPEN plan record X waits with `project_without_plan` and takes no place (AC7); once
//   the record exists it is a candidate on the next pass (AC8).
// - Removed: `parent_on_hold`, `parent_not_approved`, the parent's ready -> running and auto-done, the parent's `stack`.
import { describe, expect, it } from "vitest";
import type { State } from "../lib/sources/states";
import { decide } from "../runner/decide";
import { planRecord, ticketWo } from "./runner-fixtures";

type Input = Parameters<typeof decide>[0];

const ALFA = "/Users/dev/www/app-alfa";
const input = (states: State[], o: Partial<Input> = {}): Input => ({
  states,
  sessions: [],
  prs: {},
  clientOf: (repo) => (repo === ALFA ? "claude-acme" : null),
  maxParallel: () => 2,
  weekUsed: () => 10,
  ...o,
});
const lead = (ticket: string, address = `t-${ticket}`) => ({ address, role: "lead" as const, ticket });
const planner = (ticket: string, address = `p-${ticket}`) => ({ address, role: "planner" as const, ticket });
const starts = (out: ReturnType<typeof decide>) => out.actions.flatMap((a) => (a.type === "start_lead" ? [a.ticket] : []));
const about = (out: ReturnType<typeof decide>, ticket: string) => [
  ...out.actions.filter((a) => "ticket" in a && a.ticket === ticket),
  ...out.waiting.filter((w) => w.ticket === ticket),
];

const PLAN = "P-QUOTES-REDESIGN";
const day = (d: number) => new Date(`2026-12-0${d}T10:00:00-03:00`);

describe("AC1: a plan record is never a candidate and never changes", () => {
  it("AC1: an open plan record, a closed one, and one with a stray `status: ready`: 0 actions, 0 waits about them", () => {
    const states = [
      planRecord(PLAN),
      planRecord("P-OLD", { closed: day(5) }),
      planRecord("P-STRAY", { status: "ready" }),
      ticketWo("ACM-9801", { plan: PLAN }),
      ticketWo("ACM-9802", { plan: PLAN, status: "done" }),
    ];
    const out = decide(input(states, { maxParallel: () => 10 }));
    for (const id of [PLAN, "P-OLD", "P-STRAY"]) expect(about(out, id), id).toEqual([]);
    expect(starts(out)).toEqual(["ACM-9801"]);
  });

  it("AC1: every ticket of a plan done or cancelled: the plan record gets no set_status", () => {
    const states = [planRecord(PLAN), ticketWo("ACM-9801", { plan: PLAN, status: "done" }), ticketWo("ACM-9802", { plan: PLAN, status: "cancelled" })];
    expect(decide(input(states)).actions).toEqual([]);
  });

  it("AC1: starting a ticket of a plan writes no status on the plan record (no ready -> running)", () => {
    const out = decide(input([planRecord(PLAN), ticketWo("ACM-9801", { plan: PLAN })]));
    expect(out.actions).toEqual([{ type: "start_lead", ticket: "ACM-9801" }]);
  });
});

describe("AC3: one queue for tickets with and without a plan", () => {
  it("AC3: a ready work order without `shape` is a candidate", () => {
    const out = decide(input([ticketWo("ACM-9810")]));
    expect(out.actions).toEqual([{ type: "start_lead", ticket: "ACM-9810" }]);
    expect(out.waiting).toEqual([]);
  });

  it("AC3: mixed queue, N = 2: starts by priority only (a plan gives no precedence), the rest wait on the limit", () => {
    const states = [
      planRecord(PLAN),
      ticketWo("ACM-9801", { plan: PLAN, updatedAt: day(1) }), // priority 3, oldest
      ticketWo("ACM-9802", { plan: PLAN, updatedAt: day(2) }), // priority 1
      ticketWo("ACM-9810", { updatedAt: day(3) }), // priority 2
      ticketWo("ACM-9811", { updatedAt: day(4) }), // priority 1, younger than ACM-9802
    ];
    const priority = (t: string) => ({ "ACM-9801": 3, "ACM-9802": 1, "ACM-9810": 2, "ACM-9811": 1 })[t] ?? null;
    const out = decide(input(states, { priority }));

    expect(starts(out)).toEqual(["ACM-9802", "ACM-9811"]);
    expect(out.waiting.map((w) => [w.ticket, w.reason])).toEqual([
      ["ACM-9810", "limit"],
      ["ACM-9801", "limit"],
    ]);
  });

  it("AC3: same priority: the oldest first, plan or not; never more than N Leads with live ones counted", () => {
    const states = [planRecord(PLAN), ticketWo("ACM-9801", { plan: PLAN, updatedAt: day(3) }), ticketWo("ACM-9810", { updatedAt: day(2) }), ticketWo("ACM-9820", { status: "implementing" })];
    const out = decide(input(states, { sessions: [lead("ACM-9820")] }));
    expect(starts(out)).toEqual(["ACM-9810"]);
    expect(out.waiting).toEqual([{ ticket: "ACM-9801", reason: "limit" }]);
  });

  it("AC3: depends_on holds a ticket of a plan like any ticket", () => {
    const states = [planRecord(PLAN), ticketWo("ACM-9801", { plan: PLAN, status: "implementing" }), ticketWo("ACM-9802", { plan: PLAN, dependsOn: ["ACM-9801"] })];
    const out = decide(input(states, { sessions: [lead("ACM-9801")] }));
    expect(starts(out)).toEqual([]);
    expect(out.waiting).toEqual([{ ticket: "ACM-9802", reason: "dependency", ids: ["ACM-9801"] }]);
  });

  it("stack: only the ticket's own `stack` lets a pr_open dependency through; the plan record's does not", () => {
    const dep = ticketWo("ACM-9801", { plan: PLAN, status: "pr_open" });
    const own = decide(input([planRecord(PLAN), dep, ticketWo("ACM-9802", { plan: PLAN, stack: true, dependsOn: ["ACM-9801"] })], { sessions: [lead("ACM-9801")] }));
    expect(starts(own)).toEqual(["ACM-9802"]);

    const viaPlan = decide(input([planRecord(PLAN, { stack: true }), dep, ticketWo("ACM-9802", { plan: PLAN, dependsOn: ["ACM-9801"] })], { sessions: [lead("ACM-9801")] }));
    expect(starts(viaPlan)).toEqual([]);
    expect(viaPlan.waiting).toEqual([{ ticket: "ACM-9802", reason: "dependency", ids: ["ACM-9801"] }]);
  });

  it("a stray `shape: parent` or `parent:` left on a ticket changes nothing: it starts like any ready ticket", () => {
    const out = decide(input([ticketWo("ACM-9830", { shape: "parent" }), ticketWo("ACM-9831", { shape: "child", parent: "ACM-9999" })]));
    expect(starts(out).sort()).toEqual(["ACM-9830", "ACM-9831"]);
  });
});

describe("AC7 / AC8: a ticket whose project has no plan", () => {
  const waitingTicket = ticketWo("ACM-9801", { plan: PLAN, updatedAt: day(1) });

  it("AC7: plan: X and no plan record X: waits with project_without_plan, no start", () => {
    const out = decide(input([waitingTicket]));
    expect(starts(out)).toEqual([]);
    expect(out.waiting).toEqual([{ ticket: "ACM-9801", reason: "project_without_plan" }]);
  });

  it("AC7: the waiting ticket takes no place: with N = 1 the next ticket starts", () => {
    const out = decide(input([waitingTicket, ticketWo("ACM-9810", { updatedAt: day(2) })], { maxParallel: () => 1 }));
    expect(starts(out)).toEqual(["ACM-9810"]);
    expect(out.waiting).toEqual([{ ticket: "ACM-9801", reason: "project_without_plan" }]);
  });

  it("AC7: a work order (not a plan record) with the plan's id does not count as the plan", () => {
    const out = decide(input([ticketWo(PLAN, { status: "running" }), waitingTicket]));
    expect(out.waiting).toEqual([{ ticket: "ACM-9801", reason: "project_without_plan" }]);
  });

  it("AC8: once the plan record X is registered, the next pass starts the ticket and the wait is gone", () => {
    expect(decide(input([waitingTicket])).waiting).toEqual([{ ticket: "ACM-9801", reason: "project_without_plan" }]);
    const out = decide(input([waitingTicket, planRecord(PLAN)]));
    expect(out.actions).toEqual([{ type: "start_lead", ticket: "ACM-9801" }]);
    expect(out.waiting).toEqual([]);
  });

  it("AC7: plan: none never waits on a plan", () => {
    expect(starts(decide(input([ticketWo("ACM-9810", { plan: null })])))).toEqual(["ACM-9810"]);
  });
});

describe("kept: sessions of work orders", () => {
  const PR = "https://github.com/example-org/app-alfa/pull/9901";

  it("the Lead stays open while pr_open or done with a PR not merged; MERGED closes it", () => {
    const open = decide(input([ticketWo("ACM-9901", { status: "pr_open", pr: PR })], { sessions: [lead("ACM-9901", "t7")], prs: { "ACM-9901": "OPEN" } }));
    expect(open.actions).toEqual([]);
    const merged = decide(input([ticketWo("ACM-9901", { status: "done", pr: PR })], { sessions: [lead("ACM-9901", "t7")], prs: { "ACM-9901": "MERGED" } }));
    expect(merged.actions).toContainEqual({ type: "close_session", ticket: "ACM-9901", role: "lead", address: "t7", reason: "done" });
  });

  it("a Planner of a ticket that left planning is closed", () => {
    const out = decide(input([ticketWo("ACM-9890", { status: "ready" })], { sessions: [planner("ACM-9890", "t3"), lead("ACM-9890", "t4")] }));
    expect(out.actions).toContainEqual({ type: "close_session", ticket: "ACM-9890", role: "planner", address: "t3", reason: "plan finished" });
  });
});

describe("PLANO-SEM-PAI P1 answers: closed plan, effective repo, order of waits", () => {
  it("answer 2: a ready ticket whose plan record exists but is closed is a normal candidate", () => {
    const out = decide(input([planRecord(PLAN, { closed: day(5) }), ticketWo("ACM-9801", { plan: PLAN })]));
    expect(out.actions).toEqual([{ type: "start_lead", ticket: "ACM-9801" }]);
    expect(out.waiting).toEqual([]);
  });

  it("answer 4: a ticket with no repo takes the plan record's repo: it starts", () => {
    const out = decide(input([planRecord(PLAN, { repo: ALFA }), ticketWo("ACM-9801", { plan: PLAN, repo: null })]));
    expect(out.actions).toEqual([{ type: "start_lead", ticket: "ACM-9801" }]);
  });

  it("answer 4: no repo on the ticket nor on the plan record: no_repo", () => {
    const out = decide(input([planRecord(PLAN, { repo: null }), ticketWo("ACM-9801", { plan: PLAN, repo: null })]));
    expect(out.waiting).toEqual([{ ticket: "ACM-9801", reason: "no_repo" }]);
  });

  it("answer 4: the ticket's own repo wins over the plan record's (its client decides the place)", () => {
    const BETA = "/Users/dev/www/app-beta";
    const out = decide(input([planRecord(PLAN, { repo: ALFA }), ticketWo("ACM-9801", { plan: PLAN, repo: BETA })]));
    expect(out.waiting).toEqual([{ ticket: "ACM-9801", reason: "no_account" }]);
  });

  it("answer 4: order of waits: dependency, then project_without_plan, then no_repo", () => {
    const dep = decide(input([ticketWo("ACM-9801", { plan: PLAN, repo: null, dependsOn: ["ACM-9999"] })]));
    expect(dep.waiting).toEqual([{ ticket: "ACM-9801", reason: "dependency", ids: ["ACM-9999"] }]);
    const noPlan = decide(input([ticketWo("ACM-9801", { plan: PLAN, repo: null })]));
    expect(noPlan.waiting).toEqual([{ ticket: "ACM-9801", reason: "project_without_plan" }]);
  });
});

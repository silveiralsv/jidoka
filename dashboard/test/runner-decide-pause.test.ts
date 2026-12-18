// PLANO-SEM-PAI P2 · runner/decide.ts: pause, stop and resume of a ticket, read from its state file only (AC20).
// Contracts fixed here (names the plan left open):
// - State (lib/sources/states.ts) reads `pause_sent:` as `pauseSent: Date | null` (`none`: null), next to `paused`.
// - decide's Input gains `now?: Date` (the clock of the pass; decide stays pure). Without it, no 5-minute timeout fires.
// - New action `{ type: "send_pause"; ticket; address }` (address: the live Lead's); close_session gains the reason
//   "paused".
// Rules:
// - `paused` set and no live Lead: never a start candidate and takes no place; the next ready ticket by priority starts
//   when there is room (AC10).
// - `paused` set, live Lead, `pause_sent` none: exactly one send_pause; nothing else about the ticket (AC12).
// - `paused` set, live Lead, `pause_sent` set, `status: ready` (the Lead's signal: its note is written): close_session
//   reason "paused", role lead, the Lead's address. No set_status.
// - same, status not ready and now - pause_sent >= 5 minutes: close_session "paused" plus
//   `set_status ready` with log `paused: closed without a note`. Under 5 minutes, or no `now`: nothing.
// - The Lead of a paused ticket takes its place until its session is gone; then the place is free (AC12).
// - Resume = `paused: none`, `pause_sent: none`: a normal ready candidate again.
import { describe, expect, it } from "vitest";
import type { State } from "../lib/sources/states";
import { toState } from "../lib/sources/states";
import { decide } from "../runner/decide";
import { ticketWo } from "./runner-fixtures";

type Input = Parameters<typeof decide>[0];
type AnyAction = { type: string; ticket?: string; [k: string]: unknown };

const ALFA = "/Users/dev/www/app-alfa";
const T0 = new Date("2026-12-01T18:00:00-03:00");
const min = (m: number) => new Date(T0.getTime() + m * 60_000);
const input = (states: State[], o: Partial<Input> & { now?: Date } = {}): Input =>
  ({
    states,
    sessions: [],
    prs: {},
    clientOf: (repo: string | null) => (repo === ALFA ? "claude-acme" : null),
    maxParallel: () => 1,
    weekUsed: () => 10,
    ...o,
  }) as Input;
const lead = (ticket: string, address = `t-${ticket}`) => ({ address, role: "lead" as const, ticket });
const run = (i: Input) => decide(i) as unknown as { actions: AnyAction[]; waiting: { ticket: string; reason: string }[] };
const starts = (out: ReturnType<typeof run>) => out.actions.flatMap((a) => (a.type === "start_lead" ? [a.ticket] : []));
const about = (out: ReturnType<typeof run>, ticket: string) => out.actions.filter((a) => a.ticket === ticket);
const paused = (t: string, o: Record<string, unknown> = {}) => ticketWo(t, { paused: min(-10), pauseSent: null, ...o });

describe("AC10: a paused ticket without a Lead never starts and takes no place", () => {
  it("AC10: one place, the paused ticket first by priority: the next one by priority starts", () => {
    const states = [paused("ACM-9001"), ticketWo("ACM-9002"), ticketWo("ACM-9003")];
    const priority = (t: string) => ({ "ACM-9001": 1, "ACM-9002": 2, "ACM-9003": 3 })[t] ?? null;
    const out = run(input(states, { priority }));
    expect(starts(out)).toEqual(["ACM-9002"]);
    expect(about(out, "ACM-9001")).toEqual([]);
  });

  it("AC10: ten places and only paused tickets: nothing starts, and no paused ticket waits on the limit", () => {
    const out = run(input([paused("ACM-9001"), paused("ACM-9002")], { maxParallel: () => 10 }));
    expect(out.actions).toEqual([]);
    expect(out.waiting.filter((w) => w.reason === "limit")).toEqual([]);
  });

  it("AC10: resumed (paused and pause_sent none), it is a normal ready candidate again", () => {
    const out = run(input([ticketWo("ACM-9001", { paused: null, pauseSent: null })]));
    expect(out.actions).toEqual([{ type: "start_lead", ticket: "ACM-9001" }]);
  });
});

describe("AC12: stop a ticket whose Lead runs", () => {
  it("AC12: paused, live Lead, pause_sent none: exactly one send_pause with the Lead's address", () => {
    const out = run(input([paused("ACM-9001", { status: "implementing" })], { sessions: [lead("ACM-9001", "t148")], now: T0 }));
    expect(about(out, "ACM-9001")).toEqual([{ type: "send_pause", ticket: "ACM-9001", address: "t148" }]);
  });

  it("AC12: PAUSE is sent once: with pause_sent set and the Lead still working (under 5 minutes) there is no action", () => {
    const s = paused("ACM-9001", { status: "implementing", pauseSent: min(-2) });
    expect(about(run(input([s], { sessions: [lead("ACM-9001")], now: T0 })), "ACM-9001")).toEqual([]);
  });

  it("AC12: pause_sent set and the Lead set status ready (its note is written): close_session reason paused, no set_status", () => {
    const s = paused("ACM-9001", { status: "ready", pauseSent: min(-1) });
    const out = run(input([s], { sessions: [lead("ACM-9001", "t148")], now: T0 }));
    expect(about(out, "ACM-9001")).toEqual([{ type: "close_session", ticket: "ACM-9001", role: "lead", address: "t148", reason: "paused" }]);
  });

  it("T5: the Lead does not answer: 5 minutes after pause_sent, close_session paused and set_status ready with `paused: closed without a note`", () => {
    const s = paused("ACM-9001", { status: "implementing", pauseSent: min(-5) });
    const out = run(input([s], { sessions: [lead("ACM-9001", "t148")], now: T0 }));
    expect(about(out, "ACM-9001")).toEqual(
      expect.arrayContaining([
        { type: "close_session", ticket: "ACM-9001", role: "lead", address: "t148", reason: "paused" },
        { type: "set_status", ticket: "ACM-9001", status: "ready", log: "paused: closed without a note" },
      ]),
    );
    expect(about(out, "ACM-9001")).toHaveLength(2);
  });

  it("T5: at 4 minutes 59 seconds nothing yet; without `now` the timeout never fires", () => {
    const s = paused("ACM-9001", { status: "implementing", pauseSent: new Date(T0.getTime() - 299_000) });
    expect(about(run(input([s], { sessions: [lead("ACM-9001")], now: T0 })), "ACM-9001")).toEqual([]);
    const old = paused("ACM-9001", { status: "implementing", pauseSent: min(-60) });
    expect(about(run(input([old], { sessions: [lead("ACM-9001")] })), "ACM-9001")).toEqual([]);
  });

  it("T5: a paused ticket with an open PR: the timeout writes only the status (no pr field in the action)", () => {
    const s = paused("ACM-9001", { status: "pr_open", pr: "https://github.com/example-org/app-alfa/pull/9001", pauseSent: min(-6) });
    const set = run(input([s], { sessions: [lead("ACM-9001")], now: T0 })).actions.find((a) => a.type === "set_status");
    expect(set).toEqual({ type: "set_status", ticket: "ACM-9001", status: "ready", log: "paused: closed without a note" });
  });

  it("AC12: the Lead of a paused ticket keeps its place until it is closed; with its session gone the place is free", () => {
    const states = [paused("ACM-9001", { status: "implementing", pauseSent: min(-1) }), ticketWo("ACM-9002")];
    expect(starts(run(input(states, { sessions: [lead("ACM-9001")], now: T0 })))).toEqual([]);
    const closed = [paused("ACM-9001", { status: "ready", pauseSent: min(-1) }), ticketWo("ACM-9002")];
    expect(starts(run(input(closed, { now: T0 })))).toEqual(["ACM-9002"]);
  });

  it("AC12: a Lead of an unpaused ticket gets no send_pause and no close (the rules apply only with `paused`)", () => {
    const out = run(input([ticketWo("ACM-9001", { status: "implementing", pauseSent: min(-30) })], { sessions: [lead("ACM-9001")], now: T0 }));
    expect(about(out, "ACM-9001")).toEqual([]);
  });

  it("AC12: a paused ticket's Planner is not touched by the pause rules (only the Lead gets PAUSE)", () => {
    const s = paused("ACM-9001", { status: "planning" });
    const out = run(input([s], { sessions: [{ address: "p1", role: "planner", ticket: "ACM-9001" }], now: T0 }));
    expect(out.actions.filter((a) => a.type === "send_pause")).toEqual([]);
  });
});

// ---------- a paused ticket whose Lead is gone ----------

// PLANO-SEM-PAI P2 review: a paused work order with NO live Lead session and a live-work status gets one
// `set_status ready` with the Log `paused: no live Lead` (its Lead is gone; after a resume it must be a normal ready
// candidate). `pr:` is kept (set_status writes only the status). A paused ready one, a finished one and one in a
// planning status get no such action.
describe("AC12: a paused ticket with live-work status and no live Lead goes back to ready", () => {
  const LIVE = ["running", "testing", "implementing", "verifying", "publishing", "pr_open", "blocked"];

  it.each(LIVE)("AC12: paused, status %s, no Lead session: exactly one set_status ready with `paused: no live Lead`", (status) => {
    const out = run(input([paused("ACM-9001", { status, pauseSent: min(-1) })], { now: T0 }));
    expect(about(out, "ACM-9001")).toEqual([{ type: "set_status", ticket: "ACM-9001", status: "ready", log: "paused: no live Lead" }]);
  });

  it("AC12: the same with pause_sent none (paused by hand after the Lead was gone)", () => {
    const out = run(input([paused("ACM-9001", { status: "implementing" })], { now: T0 }));
    expect(about(out, "ACM-9001")).toEqual([{ type: "set_status", ticket: "ACM-9001", status: "ready", log: "paused: no live Lead" }]);
  });

  it("T5: with an open PR the action writes only the status: no pr field in it", () => {
    const s = paused("ACM-9001", { status: "pr_open", pr: "https://github.com/example-org/app-alfa/pull/9001" });
    expect(about(run(input([s], { now: T0 })), "ACM-9001")).toEqual([{ type: "set_status", ticket: "ACM-9001", status: "ready", log: "paused: no live Lead" }]);
  });

  it.each(["ready", "done", "cancelled", "planning", "designing", "waiting_approval"])("AC12: paused, status %s, no Lead: no set_status", (status) => {
    const out = run(input([paused("ACM-9001", { status })], { now: T0 }));
    expect(out.actions.filter((a) => a.type === "set_status" && a.ticket === "ACM-9001")).toEqual([]);
  });

  it("AC12: with its Lead still live the rule does not apply (the PAUSE rules do)", () => {
    const out = run(input([paused("ACM-9001", { status: "implementing" })], { sessions: [lead("ACM-9001", "t148")], now: T0 }));
    expect(out.actions.filter((a) => a.type === "set_status" && a.ticket === "ACM-9001")).toEqual([]);
  });

  it("AC12: an unpaused ticket with live-work status and no Lead gets no such action", () => {
    const out = run(input([ticketWo("ACM-9001", { status: "implementing" })], { now: T0 }));
    expect(out.actions.filter((a) => a.type === "set_status" && a.ticket === "ACM-9001")).toEqual([]);
  });

  it("AC12: after the set_status and a resume (paused none, status ready) it starts like any ticket", () => {
    const resumed = ticketWo("ACM-9001", { status: "ready", paused: null, pauseSent: null });
    expect(run(input([resumed], { now: T0 })).actions).toEqual([{ type: "start_lead", ticket: "ACM-9001" }]);
  });
});

// ---------- AC20: a state file edited by hand ----------

const text = (o: { paused?: string; pauseSent?: string; status?: string }) =>
  [
    "---",
    "ticket: ACM-9001",
    'title: "Billing: export the invoices"',
    "kind: work_order",
    "plan: none",
    `paused: ${o.paused ?? "none"}`,
    ...(o.pauseSent ? [`pause_sent: ${o.pauseSent}`] : []),
    "depends_on: none",
    `repo: ${ALFA}`,
    "pr: none",
    `status: ${o.status ?? "ready"}`,
    "updated: 2026-12-01T17:00:00-0300",
    "---",
    "",
    "## Log",
    "",
    "- 2026-12-01T17:00:00-0300 ready: plan approved",
    "",
  ].join("\n");

describe("AC20: an LLM that edits only the state file has the same effect as the button", () => {
  it("AC20: the parser reads `paused:` and `pause_sent:` as times, `none` as null", () => {
    const s = toState(text({ paused: "2026-12-01T17:50:00-0300", pauseSent: "2026-12-01T17:51:00-0300" }), "ACM-9001") as State & { pauseSent: Date | null };
    expect(s.paused).toEqual(new Date("2026-12-01T17:50:00-03:00"));
    expect(s.pauseSent).toEqual(new Date("2026-12-01T17:51:00-03:00"));
    expect((toState(text({}), "ACM-9001") as State & { pauseSent: Date | null }).pauseSent).toBeNull();
  });

  it("AC20: `paused: <time>` written by hand: not started, the next ticket starts; written back to none: it starts", () => {
    const other = ticketWo("ACM-9002");
    const priority = (t: string) => ({ "ACM-9001": 1, "ACM-9002": 2 })[t] ?? null;
    const byHand = toState(text({ paused: "2026-12-01T17:50:00-0300" }), "ACM-9001");
    expect(starts(run(input([byHand, other], { priority, now: T0 })))).toEqual(["ACM-9002"]);
    const resumed = toState(text({}), "ACM-9001");
    expect(starts(run(input([resumed, other], { priority, now: T0 })))).toEqual(["ACM-9001"]);
  });

  it("AC20: `paused:` written by hand on a running ticket: send_pause to its Lead, as after the button", () => {
    const byHand = toState(text({ paused: "2026-12-01T17:50:00-0300", status: "implementing" }), "ACM-9001");
    expect(about(run(input([byHand], { sessions: [lead("ACM-9001", "t148")], now: T0 })), "ACM-9001")).toEqual([{ type: "send_pause", ticket: "ACM-9001", address: "t148" }]);
  });
});

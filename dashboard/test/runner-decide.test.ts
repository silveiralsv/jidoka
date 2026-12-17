// runner/decide.ts (JIDOKA-ENXUTO P6): the scheduler's pure decision. States, live sessions, PR states and limits in;
// actions and the reasons a ready work order waits out. No I/O, no clock.
import { describe, expect, it } from "vitest";
import type { State } from "../lib/sources/states";
import { decide, type Action } from "../runner/decide";
import { wo } from "./runner-fixtures";

type Input = Parameters<typeof decide>[0];
type Session = Input["sessions"][number];

const ALFA = "/Users/dev/www/app-alfa";
const BETA = "/Users/dev/www/app-beta";
const CLIENT: Record<string, string> = { [ALFA]: "claude-acme", [BETA]: "claude-beta" };

const input = (states: State[], o: Partial<Input> = {}): Input => ({
  states,
  sessions: [],
  prs: {},
  clientOf: (repo) => (repo ? CLIENT[repo] ?? null : null),
  maxParallel: () => 2,
  weekUsed: () => 10,
  ...o,
});

const lead = (ticket: string, address = `t-${ticket}`): Session => ({ address, role: "lead", ticket });
const planner = (ticket: string, address = `p-${ticket}`): Session => ({ address, role: "planner", ticket });

// Actions compared as a set: the order between them is free.
const rank = (a: Action) => `${a.type} ${"ticket" in a ? a.ticket : ""} ${"repo" in a ? a.repo : ""}`;
const sorted = (xs: Action[]) => [...xs].sort((a, b) => rank(a).localeCompare(rank(b)));
const starts = (xs: Action[]) => xs.flatMap((a) => (a.type === "start_lead" ? [a.ticket] : [])).sort();

function deepFreeze<T>(o: T): T {
  if (o && typeof o === "object" && !Object.isFrozen(o)) {
    Object.freeze(o);
    for (const v of Object.values(o)) deepFreeze(v);
  }
  return o;
}

// The AC16 family: parent ACM-9800 approved; children A and B free, C depends on A.
const P = "ACM-9800";
const A = "ACM-9801";
const B = "ACM-9802";
const C = "ACM-9803";
const family = (o: { parent?: string; a?: string; b?: string; c?: string } = {}) => [
  wo(P, { shape: "parent", status: o.parent ?? "ready" }),
  wo(A, { shape: "child", parent: P, status: o.a ?? "ready" }),
  wo(B, { shape: "child", parent: P, status: o.b ?? "ready" }),
  wo(C, { shape: "child", parent: P, status: o.c ?? "ready", dependsOn: [A] }),
];

// What the state looks like once the actions ran: a started Lead is live and `running`, a set status is written, a
// closed session is gone.
function applied(prev: Input, out: ReturnType<typeof decide>): Input {
  const states = prev.states.map((s) => ({ ...s }));
  let sessions = [...prev.sessions];
  for (const a of out.actions) {
    if (a.type === "sweep_worktrees") continue;
    const s = states.find((x) => x.ticket === a.ticket);
    if (a.type === "start_lead") {
      sessions.push(lead(a.ticket));
      if (s) s.status = "running";
    } else if (a.type === "set_status" && s) s.status = a.status;
    else if (a.type === "close_session") sessions = sessions.filter((x) => x.address !== a.address);
  }
  return { ...prev, states, sessions };
}

describe("decide: start work orders", () => {
  it("AC16: parent approved, limit 2: starts A and B, sets the parent running once, and holds C on its dependency A", () => {
    const out = decide(input(family()));

    expect(sorted(out.actions)).toEqual(
      sorted([
        { type: "start_lead", ticket: A },
        { type: "start_lead", ticket: B },
        { type: "set_status", ticket: P, status: "running", log: "running: first child started" },
      ]),
    );
    expect(out.waiting).toEqual([{ ticket: C, reason: "dependency", ids: [A] }]);
  });

  it("AC16: when A is done and B still runs (one place free), starts C and nothing else", () => {
    const out = decide(input(family({ parent: "running", a: "done", b: "implementing" }), { sessions: [lead(B)] }));

    expect(out.actions).toEqual([{ type: "start_lead", ticket: C }]);
    expect(out.waiting).toEqual([]);
  });

  it("AC16: a dependency that is cancelled frees the work order; one that is running or pr_open holds it", () => {
    expect(starts(decide(input(family({ parent: "running", a: "cancelled", b: "done" }))).actions)).toEqual([C]);
    for (const a of ["running", "pr_open", "implementing", "blocked"]) {
      const out = decide(input(family({ parent: "running", a, b: "done" }), { sessions: [lead(A)] }));
      expect(starts(out.actions)).toEqual([]);
      expect(out.waiting).toEqual([{ ticket: C, reason: "dependency", ids: [A] }]);
    }
  });

  it("stack: true on the parent: a dependency whose pull request is open no longer holds the work order; a running one does", () => {
    const stacked = (a: string) => family({ parent: "running", a, b: "done" }).map((s) => (s.shape === "parent" ? { ...s, stack: true } : s));
    expect(starts(decide(input(stacked("pr_open"), { sessions: [lead(A)] })).actions)).toEqual([C]);
    const out = decide(input(stacked("running"), { sessions: [lead(A)] }));
    expect(out.waiting).toEqual([{ ticket: C, reason: "dependency", ids: [A] }]);
  });

  it("AC16: a dependency without a state file holds the work order", () => {
    const out = decide(input([wo("ACM-9810", { dependsOn: ["ACM-9999"] })]));

    expect(starts(out.actions)).toEqual([]);
    expect(out.waiting).toEqual([{ ticket: "ACM-9810", reason: "dependency", ids: ["ACM-9999"] }]);
  });

  it("AC16: the waiting ids name only the dependencies that are not done or cancelled", () => {
    const states = [
      wo("ACM-9811", { status: "done" }),
      wo("ACM-9812", { status: "cancelled" }),
      wo("ACM-9813", { status: "pr_open" }),
      wo("ACM-9814", { dependsOn: ["ACM-9811", "ACM-9812", "ACM-9813", "ACM-9815"] }),
    ];
    expect(decide(input(states)).waiting).toEqual([{ ticket: "ACM-9814", reason: "dependency", ids: ["ACM-9813", "ACM-9815"] }]);
  });

  it("AC16: limit reached: the client's live Leads hold the next work order with reason `limit`", () => {
    const states = [
      wo("ACM-9820", { status: "implementing" }),
      wo("ACM-9821", { status: "testing" }),
      wo("ACM-9822"),
    ];
    const out = decide(input(states, { sessions: [lead("ACM-9820"), lead("ACM-9821")] }));

    expect(starts(out.actions)).toEqual([]);
    expect(out.waiting).toEqual([expect.objectContaining({ ticket: "ACM-9822", reason: "limit" })]);
  });

  it("AC16: each start takes one place of its client's limit within the same call", () => {
    const out = decide(input([wo("ACM-9820"), wo("ACM-9821"), wo("ACM-9822")]));

    expect(starts(out.actions)).toHaveLength(2);
    expect(out.waiting).toEqual([expect.objectContaining({ reason: "limit" })]);
  });

  it("a live Lead whose work order is pr_open counts toward the limit: it still works on CI and reviews", () => {
    const states = [wo("ACM-9820", { status: "pr_open" }), wo("ACM-9821", { status: "implementing" }), wo("ACM-9822")];
    const out = decide(input(states, { sessions: [lead("ACM-9820"), lead("ACM-9821")] }));

    expect(starts(out.actions)).toEqual([]);
    expect(out.waiting).toEqual([{ ticket: "ACM-9822", reason: "limit" }]);
  });

  it("AC16: the limit is per client: another client's Leads and live Planners take no place", () => {
    const states = [
      wo("ACM-9830", { repo: BETA, status: "implementing" }),
      wo("ACM-9831", { repo: BETA, status: "implementing" }),
      wo("ACM-9832", { status: "planning" }),
      wo("ACM-9833"),
    ];
    const out = decide(
      input(states, {
        sessions: [lead("ACM-9830"), lead("ACM-9831"), planner("ACM-9832")],
        maxParallel: (client) => (client === "claude-acme" ? 1 : 2),
      }),
    );

    expect(starts(out.actions)).toEqual(["ACM-9833"]);
  });

  it("AC16: maxParallel is asked per client", () => {
    const states = [wo("ACM-9840"), wo("ACM-9841"), wo("ACM-9842", { repo: BETA }), wo("ACM-9843", { repo: BETA })];
    const out = decide(input(states, { maxParallel: (client) => (client === "claude-beta" ? 1 : 3) }));

    expect(starts(out.actions)).toEqual(["ACM-9840", "ACM-9841", "ACM-9842"]);
  });

  it("AC16: week use 100 holds the client's work orders with reason `account_limit`; below 100 or unknown (null) is allowed", () => {
    const full = decide(input([wo("ACM-9850")], { weekUsed: () => 100 }));
    expect(starts(full.actions)).toEqual([]);
    expect(full.waiting).toEqual([expect.objectContaining({ ticket: "ACM-9850", reason: "account_limit" })]);

    expect(starts(decide(input([wo("ACM-9850")], { weekUsed: () => 99.9 })).actions)).toEqual(["ACM-9850"]);
    expect(starts(decide(input([wo("ACM-9850")], { weekUsed: () => null })).actions)).toEqual(["ACM-9850"]);
  });

  it("AC16: week use is read per client", () => {
    const states = [wo("ACM-9851"), wo("ACM-9852", { repo: BETA })];
    const out = decide(input(states, { weekUsed: (client) => (client === "claude-beta" ? 100 : 20) }));

    expect(starts(out.actions)).toEqual(["ACM-9851"]);
    expect(out.waiting).toEqual([expect.objectContaining({ ticket: "ACM-9852", reason: "account_limit" })]);
  });

  it("AC16: a child of a parent on_hold waits with reason `parent_on_hold`", () => {
    const out = decide(input(family({ parent: "on_hold" })));

    expect(starts(out.actions)).toEqual([]);
    expect(out.waiting).toEqual(expect.arrayContaining([expect.objectContaining({ ticket: A, reason: "parent_on_hold" })]));
    expect(out.actions.filter((a) => a.type === "set_status")).toEqual([]);
  });

  it("AC16: a child of a cancelled or done parent never starts", () => {
    for (const parent of ["cancelled", "done"]) expect(starts(decide(input(family({ parent }))).actions)).toEqual([]);
  });

  // board-org-alarms AC6 changed ACM-9861: a work order with no repo now waits with `no_repo`, not `no_account`.
  it("AC16: a work order whose repo has no client waits with reason `no_account`; one with no repo with `no_repo` (AC6)", () => {
    const out = decide(input([wo("ACM-9860", { repo: "/Users/dev/www/app-gama" }), wo("ACM-9861", { repo: null })]));

    expect(starts(out.actions)).toEqual([]);
    expect(out.waiting.map((w) => [w.ticket, w.reason]).sort()).toEqual([
      ["ACM-9860", "no_account"],
      ["ACM-9861", "no_repo"],
    ]);
  });

  it("AC16: only a ready single or child of kind work_order starts", () => {
    const states = [
      wo("ACM-9870", { shape: "parent" }),
      wo("ACM-9871", { kind: null, shape: null }), // v1 state file
      wo("ACM-9872", { status: "waiting_approval" }),
      wo("ACM-9873", { status: "planning" }),
      wo("ACM-9874", { status: "blocked" }),
      wo("ACM-9875", { status: "done" }),
      wo("ACM-9877"),
    ];
    const out = decide(input(states, { maxParallel: () => 10 }));

    expect(starts(out.actions)).toEqual(["ACM-9877"]);
    expect(out.waiting).toEqual([]);
  });

  it("AC16: candidates go oldest updated first", () => {
    const states = [
      wo("ACM-9880", { updatedAt: new Date("2026-12-02T10:00:00-03:00") }),
      wo("ACM-9881", { updatedAt: new Date("2026-12-01T09:00:00-03:00") }),
    ];
    const out = decide(input(states, { maxParallel: () => 1 }));

    expect(starts(out.actions)).toEqual(["ACM-9881"]);
    expect(out.waiting).toEqual([expect.objectContaining({ ticket: "ACM-9880", reason: "limit" })]);
  });

  it("AC16: a work order without updated goes after every dated one", () => {
    const states = [wo("ACM-9882", { updatedAt: null }), wo("ACM-9883", { updatedAt: new Date("2026-12-05T10:00:00-03:00") })];
    expect(starts(decide(input(states, { maxParallel: () => 1 })).actions)).toEqual(["ACM-9883"]);
  });

  it("AC16: a tie on updated goes by ticket id in natural order (ACM-9 before ACM-10)", () => {
    const at = new Date("2026-12-01T10:00:00-03:00");
    const states = [wo("ACM-10", { updatedAt: at }), wo("ACM-9", { updatedAt: at })];
    expect(starts(decide(input(states, { maxParallel: () => 1 })).actions)).toEqual(["ACM-9"]);
  });
});

describe("decide: parent status", () => {
  it("AC16: a parent that is already running gets no set_status when another child starts", () => {
    const out = decide(input(family({ parent: "running" })));
    expect(out.actions.filter((a) => a.type === "set_status")).toEqual([]);
  });

  it("AC16: when every child is done or cancelled, the parent is set done", () => {
    const out = decide(input(family({ parent: "running", a: "done", b: "cancelled", c: "done" })));
    expect(out.actions).toEqual([{ type: "set_status", ticket: P, status: "done", log: "done: every child is done" }]);
  });

  it("AC16: a parent with one child not done, or already done or cancelled, is not set done", () => {
    expect(decide(input(family({ parent: "running", a: "done", b: "pr_open", c: "done" }), { sessions: [lead(B)] })).actions).toEqual([]);
    for (const parent of ["done", "cancelled"])
      expect(decide(input(family({ parent, a: "done", b: "done", c: "cancelled" }))).actions).toEqual([]);
  });

  it("AC16: a parent without any child state file is never set done", () => {
    expect(decide(input([wo(P, { shape: "parent", status: "ready" })])).actions).toEqual([]);
    expect(decide(input([wo(P, { shape: "parent", status: "running" })])).actions).toEqual([]);
  });
});

describe("decide: close sessions", () => {
  it("closes a Planner when its work order left planning, designing and waiting_approval", () => {
    for (const status of ["ready", "running", "cancelled", "done"]) {
      const out = decide(input([wo("ACM-9890", { shape: "parent", status })], { sessions: [planner("ACM-9890", "t3")] }));
      expect(out.actions).toEqual([{ type: "close_session", ticket: "ACM-9890", role: "planner", address: "t3", reason: "plan finished" }]);
    }
  });

  it("keeps a Planner while its work order is planning, designing or waiting_approval", () => {
    for (const status of ["planning", "designing", "waiting_approval"]) {
      const out = decide(input([wo("ACM-9890", { status })], { sessions: [planner("ACM-9890", "t3")] }));
      expect(out.actions).toEqual([]);
    }
  });

  it("AC18: a Lead whose work order is done with a MERGED PR is closed and its repo swept", () => {
    const pr = "https://github.com/example-org/app-alfa/pull/9901";
    const out = decide(input([wo("ACM-9901", { status: "done", pr })], { sessions: [lead("ACM-9901", "t7")], prs: { "ACM-9901": "MERGED" } }));

    expect(sorted(out.actions)).toEqual(
      sorted([
        { type: "close_session", ticket: "ACM-9901", role: "lead", address: "t7", reason: "done" },
        { type: "sweep_worktrees", repo: ALFA } as Action,
      ]),
    );
  });

  it("AC18: a Lead whose work order is done and names no PR is closed, with no sweep", () => {
    const out = decide(input([wo("ACM-9902", { status: "done", pr: null })], { sessions: [lead("ACM-9902", "t8")] }));
    expect(out.actions).toEqual([{ type: "close_session", ticket: "ACM-9902", role: "lead", address: "t8", reason: "done" }]);
  });

  it("AC18: a Lead whose work order is done with an OPEN PR, or a PR state not known, stays open", () => {
    const pr = "https://github.com/example-org/app-alfa/pull/9903";
    const cases: Input["prs"][] = [{ "ACM-9903": "OPEN" }, {}];
    for (const prs of cases) {
      const out = decide(input([wo("ACM-9903", { status: "done", pr })], { sessions: [lead("ACM-9903")], prs }));
      expect(out.actions).toEqual([]);
      expect(out.waiting).toEqual([]);
    }
  });

  it("AC18: a Lead whose work order is done with a PR CLOSED without a merge stays open and waits with reason `pr_closed`", () => {
    const pr = "https://github.com/example-org/app-alfa/pull/9903";
    const out = decide(input([wo("ACM-9903", { status: "done", pr })], { sessions: [lead("ACM-9903")], prs: { "ACM-9903": "CLOSED" } }));

    expect(out.actions).toEqual([]);
    expect(out.waiting).toEqual([{ ticket: "ACM-9903", reason: "pr_closed" }]);
  });

  it("AC18: a done work order with a CLOSED PR and no live Lead is not in waiting", () => {
    const pr = "https://github.com/example-org/app-alfa/pull/9903";
    const out = decide(input([wo("ACM-9903", { status: "done", pr })], { prs: { "ACM-9903": "CLOSED" } }));
    expect(out).toEqual({ actions: [], waiting: [] });
  });

  it("AC18: a cancelled work order's Lead is closed with reason cancelled and no sweep", () => {
    const pr = "https://github.com/example-org/app-alfa/pull/9904";
    const out = decide(input([wo("ACM-9904", { status: "cancelled", pr })], { sessions: [lead("ACM-9904", "t9")], prs: { "ACM-9904": "MERGED" } }));
    expect(out.actions).toEqual([{ type: "close_session", ticket: "ACM-9904", role: "lead", address: "t9", reason: "cancelled" }]);
  });

  it("AC18: two merged Leads on one repo sweep it once; another repo gets its own sweep", () => {
    const pr = (n: number, repo = "app-alfa") => `https://github.com/example-org/${repo}/pull/${n}`;
    const states = [
      wo("ACM-9905", { status: "done", pr: pr(9905) }),
      wo("ACM-9906", { status: "done", pr: pr(9906) }),
      wo("ACM-9907", { status: "done", pr: pr(9907, "app-beta"), repo: BETA }),
    ];
    const out = decide(
      input(states, {
        sessions: [lead("ACM-9905"), lead("ACM-9906"), lead("ACM-9907")],
        prs: { "ACM-9905": "MERGED", "ACM-9906": "MERGED", "ACM-9907": "MERGED" },
      }),
    );

    const sweeps = out.actions.filter((a) => a.type === "sweep_worktrees").map((a) => ("repo" in a ? a.repo : null));
    expect(sweeps.sort()).toEqual([ALFA, BETA]);
    expect(out.actions.filter((a) => a.type === "close_session")).toHaveLength(3);
  });

  it("a Lead in pr_open or at work stays open", () => {
    for (const status of ["pr_open", "implementing", "blocked", "on_hold"]) {
      const out = decide(input([wo("ACM-9908", { status })], { sessions: [lead("ACM-9908")] }));
      expect(out.actions).toEqual([]);
    }
  });

  it("chat sessions are never closed", () => {
    const states = [wo("ACM-9909", { status: "done" }), wo("ACM-9910", { status: "cancelled" })];
    const sessions: Session[] = [
      { address: "t11", role: "chat", ticket: "ACM-9909" },
      { address: "t12", role: "chat", ticket: "ACM-9910" },
    ];
    expect(decide(input(states, { sessions })).actions).toEqual([]);
  });
});

describe("decide: idempotent (AC17)", () => {
  it("AC17: a ready work order that already has a live Lead is never started again", () => {
    for (const status of ["ready", "running", "implementing"]) {
      const out = decide(input([wo("ACM-9920", { status })], { sessions: [lead("ACM-9920")] }));
      expect(starts(out.actions)).toEqual([]);
    }
  });

  it("AC17: the same input gives the same output, and the input is not changed", () => {
    const i = deepFreeze(input(family()));
    expect(decide(i)).toEqual(decide(i));
  });

  it("AC17: after its actions are applied, a second call starts nothing again", () => {
    const first = input(family());
    const out1 = decide(first);
    const second = applied(first, out1);
    const out2 = decide(second);

    expect(starts(out2.actions)).toEqual([]);
    expect(out2.actions.filter((a) => a.type === "set_status")).toEqual([]);
    expect(out2.waiting).toEqual([{ ticket: C, reason: "dependency", ids: [A] }]);
    // and once more: still nothing new
    expect(starts(decide(applied(second, out2)).actions)).toEqual([]);
  });

  it("AC17: a restart in the middle of the queue (A done and closed, B live) starts only C, once", () => {
    const mid = input(family({ parent: "running", a: "done", b: "implementing" }), { sessions: [lead(B)] });
    const out1 = decide(mid);
    expect(starts(out1.actions)).toEqual([C]);
    expect(starts(decide(applied(mid, out1)).actions)).toEqual([]);
  });
});

describe("a Lead stopped on its account's limit", () => {
  const states = [wo("ACM-1", { status: "implementing", repo: ALFA }), wo("ACM-2", { status: "implementing", repo: ALFA }), wo("ACM-3", { status: "ready", repo: ALFA })];
  const sessions = [lead("ACM-1"), lead("ACM-2")];
  it("takes a place by default, and none when it is in `stopped`", () => {
    expect(starts(decide(input(states, { sessions })).actions)).toEqual([]);
    expect(starts(decide(input(states, { sessions, stopped: new Set(["ACM-1"]) })).actions)).toEqual(["ACM-3"]);
  });
  it("frees at most maxParallel places: the board never has more than twice its limit of live Leads", () => {
    const live = ["ACM-1", "ACM-2", "ACM-4", "ACM-5"];
    const many = [...live.map((t) => wo(t, { status: "implementing", repo: ALFA })), wo("ACM-3", { status: "ready", repo: ALFA })];
    const out = decide(input(many, { sessions: live.map((t) => lead(t)), stopped: new Set(live) }));
    expect(starts(out.actions)).toEqual([]); // 4 stopped, 2 freed, 2 still count: the limit of 2 is full
  });
});

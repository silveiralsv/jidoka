// JIDOKA-NOW: the Work orders board and detail around "what is running now".
// - lib/data.ts `getBoard({ cto, days, now })`: every open work order in exactly one bucket, needs-you > running >
//   waiting; done apart. `{ counts, running, needsYou, waiting: { parents, items }, doneCount }`.
// - lib/data.ts `getWorkOrder({ ticket })`: gains `now` ({ state, reason, next }) and `groups` (a parent's children
//   by bucket).
// - lib/reply.ts `sendResumeParent({ ticket, headers })`: `hc send <CTO of the space> "<TICKET> RESUME"`.
// The modules are loaded per test, so each test fails on its own until its export exists.
// Own roots: fixtures/now/workflows (state files), fixtures/now/herdr (ls.json and the CTOs' get-<address>.json).
//
// The fixtures (NOW = 2026-12-01 18:00 -03:00, days = 14). Live terminals in ls.json, by name, with their `status`:
// lead-acm-9601 working, lead-acm-9602 idle, lead-acm-9603 working, planner-acm-9604 working, planner-acm-9605 done,
// lead-acm-9607 working, lead-acm-9621 idle, lead-acm-9627 blocked, planner-acm-9640 working, lead-acm-9640-old working,
// lead-acm-9650 working; the CTOs t13t (app-gama) and t148 (app-alfa).
// - ACM-9601 single implementing, Lead working -> running.
// - ACM-9602 single pr_open, Lead idle -> needs you (PR).
// - ACM-9603 single implementing, Lead working, open ask a1 -> needs you (ask), not running.
// - ACM-9604 single planning, Planner working -> running (who: planner).
// - ACM-9605 single waiting_approval, Planner done -> needs you (approval).
// - ACM-9606 single blocked, no live Lead -> needs you (blocked).
// - ACM-9607 single ready, Lead live and working -> running.
// - ACM-9610 parent on_hold: children ACM-9611 and ACM-9612 done, ACM-9613/9614/9615 ready (9615 depends on 9613)
//   -> one waiting parent row; the children are not waiting items.
// - ACM-9620 parent running: ACM-9621 implementing, Lead idle -> running; ACM-9622 on_hold; ACM-9623 depends on
//   ACM-9621 and is held by the CTO -> dependency; ACM-9624 held by the CTO; ACM-9625 depends on ACM-9626 (done)
//   -> queue; ACM-9626 done today; ACM-9627 implementing with open ask a1 -> needs you.
// - ACM-9630 parent running: ACM-9631 done; ACM-9632 depends on ACM-9633; ACM-9633 on_hold -> nothing runs.
// - ACM-9640 single implementing, no live lead-acm-9640 (its old Planner is live) -> waiting, no_session.
// - ACM-9650 a v1 file (no kind), implementing, Lead working, app-alfa space -> running.
// - ACM-9660 done today, ACM-9661 done in the period, ACM-9662 done before it, ACM-9670 cancelled.
// - CTO-app-gama a CTO asks file, never a work order.
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { setRunner as setHerdrRunner } from "../lib/sources/herdr";
import { FIXTURES, NOW, missing, type Run } from "./helpers";

const data = () => import("../lib/data");
const reply = () => import("../lib/reply");

const ROOT = `${FIXTURES}now/workflows`;
const q = { cto: "all", days: 14, now: NOW };
const at = (s: string) => new Date(`${s}-03:00`);
const LOCAL = { host: "127.0.0.1:4400" };

type Reason = { kind: string; text?: string | null; ids?: string[] };
type Running = {
  ticket: string;
  title: string | null;
  parentTitle: string | null;
  repo: string | null;
  who: string;
  phase: string;
  sessionState: string | null;
  last: { at: Date | null; text: string } | null;
};
type Need = { ticket: string; kind: string; text?: string | null; pr?: string | null; ref?: string };
type Waiting = { ticket: string; title: string | null; parentTitle: string | null; reason: Reason };
type ParentRow = { ticket: string; title: string | null; readyChildren: number; done: number; total: number; since: Date | null; reason: Reason };
type Board = {
  counts: { running: number; needsYou: number; waiting: number; done: number; doneToday: number; waitingByReason: Record<string, number> };
  running: Running[];
  needsYou: Need[];
  waiting: { parents: ParentRow[]; items: Waiting[] };
  doneCount: number;
};
const tickets = (list: { ticket: string }[]) => list.map((w) => w.ticket).sort();
const byTicket = <T extends { ticket: string }>(list: T[]) => Object.fromEntries(list.map((w) => [w.ticket, w]));

// A recorded hc: `ls` from fixtures/now/herdr/ls.json (minus the `drop` addresses), `get` from
// fixtures/now/herdr/get-<address>.json (a terminal without a fixture has no labels), `read` is empty, `send` resolves
// (or fails with `sendFails`). Every call is pushed to `calls` as [cmd, ...args].
function hc(calls: string[][], opts: { drop?: string[]; sendFails?: boolean } = {}): Run {
  const read = (p: string) => readFileSync(`${FIXTURES}now/herdr/${p}`, "utf8");
  return async (cmd, args) => {
    calls.push([cmd, ...args]);
    if (args[0] === "ls") {
      const ls = JSON.parse(read("ls.json")) as { terminals: { address: string }[] };
      ls.terminals = ls.terminals.filter((t) => !opts.drop?.includes(t.address));
      return JSON.stringify(ls);
    }
    if (args[0] === "get") {
      try {
        return read(`get-${args[1]}.json`);
      } catch {
        return JSON.stringify({ address: args[1], labels: {}, status: null });
      }
    }
    if (args[0] === "read") return "";
    if (args[0] === "send") {
      if (opts.sendFails) throw Object.assign(new Error("hc: terminal is waiting for a permission"), { code: 1 });
      return "";
    }
    throw new Error(`unexpected command: ${cmd} ${args.join(" ")}`);
  };
}
const sends = (calls: string[][]) => calls.filter((c) => c[1] === "send");

const savedRoot = process.env.JIDOKA_WORKFLOWS;
let calls: string[][];
const tmp = mkdtempSync(join(tmpdir(), "now-"));

beforeEach(() => {
  calls = [];
  process.env.JIDOKA_WORKFLOWS = ROOT;
  vi.stubEnv("JIDOKA_DASHBOARD_OWNER", "dev@example.com");
  vi.stubEnv("JIDOKA_HC", "");
  setHerdrRunner(hc(calls));
});
afterEach(() => {
  vi.unstubAllEnvs();
  setHerdrRunner(missing);
  if (savedRoot === undefined) delete process.env.JIDOKA_WORKFLOWS;
  else process.env.JIDOKA_WORKFLOWS = savedRoot;
});
afterAll(() => rmSync(tmp, { recursive: true, force: true }));

// A root with one single work order per status, each updated today, no live terminal: "<status>" -> ACM-97NN.
function statusRoot(statuses: string[]) {
  const root = join(tmp, `statuses-${Math.random().toString(36).slice(2)}`);
  statuses.forEach((status, i) => {
    const ticket = `ACM-97${String(i).padStart(2, "0")}`;
    mkdirSync(join(root, ticket), { recursive: true });
    writeFileSync(
      join(root, ticket, "state.md"),
      [
        "---",
        `ticket: ${ticket}`,
        `title: "Status ${status}"`,
        "kind: work_order",
        "shape: single",
        "parent: none",
        "depends_on: none",
        "score: none",
        `planner: planner-${ticket.toLowerCase()}`,
        `lead: lead-${ticket.toLowerCase()}`,
        "space: sp0a1b2c3d4e5f60718293a4b5c6d7e8f9",
        "repo: /Users/dev/www/app-gama",
        `status: ${status}`,
        "updated: 2026-12-01T12:00:00-0300",
        "---",
        "",
        "## Log",
        "",
        `- 2026-12-01T12:00:00-0300 ${status}: set by the test`,
        "",
      ].join("\n"),
    );
  });
  return root;
}

// Where each open work order of a board landed: "running", "needs:<kind>" or "waiting:<reason kind>" (a child of an
// on_hold parent is not a waiting item: it is counted in its parent row).
function placed(b: Board) {
  const out: Record<string, string[]> = {};
  const put = (t: string, where: string) => (out[t] ??= []).push(where);
  for (const r of b.running) put(r.ticket, "running");
  for (const n of b.needsYou) put(n.ticket, `needs:${n.kind}`);
  for (const w of b.waiting.items) put(w.ticket, `waiting:${w.reason.kind}`);
  return out;
}

describe("NOW1: needs you", () => {
  it("NOW1: one action item per open ask, plan to approve, PR to review and blocked work order", async () => {
    const { getBoard } = await data();
    const b = (await getBoard(q)) as Board;
    expect(b.needsYou.map((n) => `${n.ticket} ${n.kind}`).sort()).toEqual([
      "ACM-9602 pr",
      "ACM-9603 ask",
      "ACM-9605 approval",
      "ACM-9606 blocked",
      "ACM-9627 ask", // a child's ask, shown with the child's ticket
    ]);
    expect(b.counts.needsYou).toBe(5);
  });

  it("NOW1: the PR item carries the PR URL, the ask item its ref and text, the blocked item the reason from its Log", async () => {
    const { getBoard } = await data();
    const n = byTicket(((await getBoard(q)) as Board).needsYou);
    expect(n["ACM-9602"]).toMatchObject({ kind: "pr", pr: "https://github.com/example-org/app-gama/pull/7602" });
    expect(n["ACM-9603"]).toMatchObject({ kind: "ask", ref: "ACM-9603:a1", text: "only admins or every user creates the new line?" });
    expect(n["ACM-9627"]).toMatchObject({ kind: "ask", ref: "ACM-9627:a1", text: "keep the MailRelay webhook for one release?" });
    // The last Log line without its time and its "blocked:" prefix.
    expect(n["ACM-9606"]).toMatchObject({ kind: "blocked", text: "the staging database is down" });
  });

  it("NOW1: a work order that needs you is never running, even with a working Lead; a CTO asks file is not a work order", async () => {
    const { getBoard } = await data();
    const p = placed((await getBoard(q)) as Board);
    expect(p["ACM-9603"]).toEqual(["needs:ask"]); // lead-acm-9603 is working
    expect(p["ACM-9602"]).toEqual(["needs:pr"]);
    expect(p["CTO-app-gama"]).toBeUndefined();
  });
});

describe("NOW2: running", () => {
  it("NOW2: a live session of the work order with an active phase, or a working terminal; never a parent", async () => {
    const { getBoard } = await data();
    const b = (await getBoard(q)) as Board;
    // ACM-9621 implements with an idle Lead (active phase); ACM-9607 is ready with a working Lead (terminal working).
    expect(tickets(b.running)).toEqual(["ACM-9601", "ACM-9604", "ACM-9607", "ACM-9621", "ACM-9650"]);
    expect(b.counts.running).toBe(5);
  });

  it("NOW2: each item names who runs it, the phase, the session state and the last Log line", async () => {
    const { getBoard } = await data();
    const r = byTicket(((await getBoard(q)) as Board).running);
    expect(r["ACM-9601"]).toEqual({
      ticket: "ACM-9601",
      title: "Contracts: export as PDF",
      parentTitle: null,
      repo: "app-gama",
      who: "lead",
      phase: "implementing",
      sessionState: "working",
      last: { at: at("2026-12-01T17:55:00"), text: "implementing: step 5 of 7, 6 tests still fail" },
    });
    expect(r["ACM-9604"]).toMatchObject({ who: "planner", phase: "planning", sessionState: "working" });
    expect(r["ACM-9607"]).toMatchObject({ who: "lead", phase: "ready", sessionState: "working" });
    expect(r["ACM-9621"]).toMatchObject({
      who: "lead",
      phase: "implementing",
      sessionState: "idle",
      parentTitle: "Email: move every route to Herald",
      repo: "mail-service",
    });
    expect(r["ACM-9650"]).toMatchObject({ title: "Quotes: carrier line in the PDF", who: "lead", phase: "implementing", sessionState: "working", parentTitle: null });
  });

  it("NOW2: an active phase without a live terminal of that exact name is an orphan (no_session), not running", async () => {
    const { getBoard } = await data();
    const b = (await getBoard(q)) as Board;
    // lead-acm-9640-old and planner-acm-9640 are live; the Planner's name counts only while it plans.
    expect(placed(b)["ACM-9640"]).toEqual(["waiting:no_session"]);
  });

  it("NOW2: when the Lead's terminal closes, its work order leaves running", async () => {
    setHerdrRunner(hc(calls, { drop: ["t601"] }));
    const { getBoard } = await data();
    const p = placed((await getBoard(q)) as Board);
    expect(p["ACM-9601"]).toEqual(["waiting:no_session"]);
  });
});

describe("NOW3: waiting, with a reason", () => {
  it("NOW3: each waiting work order has one reason; the first that applies wins", async () => {
    const { getBoard } = await data();
    const w = byTicket(((await getBoard(q)) as Board).waiting.items);
    expect(tickets(Object.values(w))).toEqual(["ACM-9622", "ACM-9623", "ACM-9624", "ACM-9625", "ACM-9632", "ACM-9633", "ACM-9640"]);
    // The reason of its last Log line that mentions on_hold, without the time and the "on_hold:" prefix.
    expect(w["ACM-9622"].reason).toMatchObject({ kind: "on_hold", text: "waits for the billing team's sandbox keys" });
    expect(w["ACM-9633"].reason).toMatchObject({ kind: "on_hold", text: "starts 2026-12-05 13:42 if the email queue stays at 0 for 24 h" });
    // Held by the CTO too, but the open dependency comes first.
    expect(w["ACM-9623"].reason).toMatchObject({ kind: "dependency", ids: ["ACM-9621"] });
    expect(w["ACM-9632"].reason).toMatchObject({ kind: "dependency", ids: ["ACM-9633"] });
    expect(w["ACM-9624"].reason).toMatchObject({ kind: "cto_held", text: "shares routes/base.ts with ACM-9621" });
    // Its dependency ACM-9626 is done: it only waits for a Lead slot.
    expect(w["ACM-9625"].reason).toMatchObject({ kind: "queue" });
    expect(w["ACM-9640"].reason).toMatchObject({ kind: "no_session" });
    expect(w["ACM-9622"]).toMatchObject({ title: "Herald: invoice route", parentTitle: "Email: move every route to Herald" });
  });

  it("NOW3: a parent on hold is one row with its ready children, done / total, since and reason; its children are not items", async () => {
    const { getBoard } = await data();
    const b = (await getBoard(q)) as Board;
    expect(b.waiting.parents).toEqual([
      {
        ticket: "ACM-9610",
        title: "Sunset the legacy API",
        readyChildren: 3,
        done: 2,
        total: 5,
        since: at("2026-11-30T14:00:00"),
        reason: { kind: "project_on_hold", text: "paused by Alex until the email queue drains" },
      },
    ]);
    const p = placed(b);
    for (const t of ["ACM-9610", "ACM-9613", "ACM-9614", "ACM-9615"]) expect(p[t]).toBeUndefined();
  });

  it("NOW3: counts by reason kind; a child of a parent on hold counts as project_on_hold", async () => {
    const { getBoard } = await data();
    const b = (await getBoard(q)) as Board;
    expect(b.counts.waitingByReason).toEqual({ project_on_hold: 3, on_hold: 2, dependency: 2, cto_held: 1, queue: 1, no_session: 1 });
    expect(b.counts.waiting).toBe(10);
  });
});

describe("NOW4: one bucket per work order, and done", () => {
  it("NOW4: every open single, child and v1 file is in exactly one bucket; parents, done and cancelled are in none", async () => {
    const { getBoard } = await data();
    const p = placed((await getBoard(q)) as Board);
    for (const [t, where] of Object.entries(p)) expect(where, t).toHaveLength(1);
    expect(Object.keys(p).sort()).toEqual([
      "ACM-9601", "ACM-9602", "ACM-9603", "ACM-9604", "ACM-9605", "ACM-9606", "ACM-9607",
      "ACM-9621", "ACM-9622", "ACM-9623", "ACM-9624", "ACM-9625", "ACM-9627",
      "ACM-9632", "ACM-9633", "ACM-9640", "ACM-9650",
    ]);
  });

  it("NOW4: done counts singles, children and v1 files done within the period, and those done today", async () => {
    const { getBoard } = await data();
    // In 14 days: ACM-9611, ACM-9626 (today), ACM-9631, ACM-9660 (today), ACM-9661.
    const b = (await getBoard(q)) as Board;
    expect({ done: b.counts.done, doneToday: b.counts.doneToday, doneCount: b.doneCount }).toEqual({ done: 5, doneToday: 2, doneCount: 5 });
    // 60 days add ACM-9612 (2026-11-10) and ACM-9662 (2026-11-01).
    const month = (await getBoard({ ...q, days: 60 })) as Board;
    expect({ done: month.counts.done, doneToday: month.counts.doneToday }).toEqual({ done: 7, doneToday: 2 });
    const today = (await getBoard({ ...q, days: 1 })) as Board;
    expect(today.counts.done).toBe(2);
  });

  it("NOW4: status -> bucket when no session is live (replaces the old status -> stage test)", async () => {
    const statuses = [
      "queued", "planning", "designing", "waiting_approval", "ready", "testing", "implementing", "verifying",
      "publishing", "pr_open", "promoting", "blocked", "on_hold", "done", "cancelled", "failed",
    ];
    process.env.JIDOKA_WORKFLOWS = statusRoot(statuses);
    setHerdrRunner(missing); // hc missing: no live session at all
    const { getBoard } = await data();
    const b = (await getBoard(q)) as Board;
    const p = placed(b);
    const got = Object.fromEntries(statuses.map((s, i) => [s, p[`ACM-97${String(i).padStart(2, "0")}`] ?? []]));
    expect(got).toEqual({
      queued: ["waiting:queue"],
      planning: ["waiting:no_session"],
      designing: ["waiting:no_session"],
      waiting_approval: ["needs:approval"],
      ready: ["waiting:queue"],
      testing: ["waiting:no_session"],
      implementing: ["waiting:no_session"],
      verifying: ["waiting:no_session"],
      publishing: ["waiting:no_session"],
      pr_open: ["needs:pr"],
      promoting: ["waiting:no_session"],
      blocked: ["needs:blocked"],
      on_hold: ["waiting:on_hold"],
      done: [],
      cancelled: [],
      failed: [],
    });
    expect(b.running).toEqual([]); // never running with 0 live sessions
    expect(b.counts.done).toBe(1);
    expect(b.waiting.items.find((w) => w.ticket === "ACM-9712")!.reason).toMatchObject({ kind: "on_hold", text: "set by the test" });
  });
});

describe("NOW5: the board API", () => {
  it("NOW5: counts match the lists", async () => {
    const { getBoard } = await data();
    const b = (await getBoard(q)) as Board;
    expect(b.counts).toMatchObject({ running: b.running.length, needsYou: b.needsYou.length, done: b.doneCount });
    const byReason = Object.values(b.counts.waitingByReason).reduce((a, n) => a + n, 0);
    expect(b.counts.waiting).toBe(byReason);
  });

  it("NOW5: the cto filter keeps only that space", async () => {
    const { getBoard } = await data();
    const b = (await getBoard({ ...q, cto: "app-alfa" })) as Board;
    expect(tickets(b.running)).toEqual(["ACM-9650"]);
    expect(b.needsYou).toEqual([]);
    expect(b.waiting).toEqual({ parents: [], items: [] });
    expect(b.counts).toEqual({
      running: 1,
      needsYou: 0,
      waiting: 0,
      done: 0,
      doneToday: 0,
      waitingByReason: { project_on_hold: 0, on_hold: 0, dependency: 0, cto_held: 0, queue: 0, no_session: 0 },
    });
  });

  it("NOW5: the board only reads hc (ls and get), it never sends", async () => {
    const { getBoard } = await data();
    await getBoard(q);
    expect(calls.length).toBeGreaterThan(0);
    expect(calls.every((c) => c[1] === "ls" || c[1] === "get")).toBe(true);
  });
});

describe("NOW6: the detail says what runs now", () => {
  type Now = { state: string; reason: Reason | null; next: { ticket: string; reason: Reason } | null };
  type Groups = { running: Running[]; needsYou: Need[]; waiting: Waiting[]; done: { ticket: string }[] };
  const detail = async (ticket: string) => {
    const { getWorkOrder } = await data();
    return (await getWorkOrder({ ticket })) as unknown as { now: Now; groups: Groups | null };
  };

  it("NOW6: a single is running, needs_you, waiting (with its reason) or done", async () => {
    expect((await detail("ACM-9601")).now).toMatchObject({ state: "running", next: null });
    expect((await detail("ACM-9603")).now).toMatchObject({ state: "needs_you", next: null });
    expect((await detail("ACM-9602")).now).toMatchObject({ state: "needs_you", next: null });
    expect((await detail("ACM-9640")).now).toMatchObject({ state: "waiting", reason: { kind: "no_session" }, next: null });
    expect((await detail("ACM-9622")).now).toMatchObject({ state: "waiting", reason: { kind: "on_hold", text: "waits for the billing team's sandbox keys" } });
    expect((await detail("ACM-9660")).now).toMatchObject({ state: "done", next: null });
    expect((await detail("ACM-9650")).now).toMatchObject({ state: "running" }); // a v1 file
    expect((await detail("ACM-9601")).groups).toBeNull();
  });

  it("NOW6: a parent groups its children by bucket, each waiting child with its reason", async () => {
    const d = await detail("ACM-9620");
    const g = d.groups!;
    expect(tickets(g.running)).toEqual(["ACM-9621"]);
    expect(g.needsYou.map((n) => `${n.ticket} ${n.kind}`)).toEqual(["ACM-9627 ask"]);
    expect(Object.fromEntries(g.waiting.map((w) => [w.ticket, w.reason.kind]))).toEqual({
      "ACM-9622": "on_hold",
      "ACM-9623": "dependency",
      "ACM-9624": "cto_held",
      "ACM-9625": "queue",
    });
    expect(tickets(g.done)).toEqual(["ACM-9626"]);
    // A child that needs you puts the parent in needs_you; next is the first waiting child not blocked by another
    // waiting child.
    expect(d.now).toMatchObject({ state: "needs_you", next: { ticket: "ACM-9622", reason: { kind: "on_hold" } } });
  });

  it("NOW6: a parent with nothing running is waiting; next skips a child that waits for another waiting child", async () => {
    const d = await detail("ACM-9630");
    expect(d.now).toEqual({
      state: "waiting",
      reason: null,
      next: { ticket: "ACM-9633", reason: { kind: "on_hold", text: "starts 2026-12-05 13:42 if the email queue stays at 0 for 24 h" } },
    });
    expect(d.groups!.running).toEqual([]);
    expect(Object.fromEntries(d.groups!.waiting.map((w) => [w.ticket, w.reason]))).toMatchObject({
      "ACM-9632": { kind: "dependency", ids: ["ACM-9633"] },
      "ACM-9633": { kind: "on_hold" },
    });
    expect(tickets(d.groups!.done)).toEqual(["ACM-9631"]);
  });

  it("NOW6: a parent on hold is waiting with reason project_on_hold; its ready children wait for it", async () => {
    const d = await detail("ACM-9610");
    expect(d.now).toMatchObject({
      state: "waiting",
      reason: { kind: "project_on_hold", text: "paused by Alex until the email queue drains" },
      next: { ticket: "ACM-9613" },
    });
    expect(Object.fromEntries(d.groups!.waiting.map((w) => [w.ticket, w.reason.kind]))).toEqual({
      "ACM-9613": "project_on_hold",
      "ACM-9614": "project_on_hold",
      "ACM-9615": "project_on_hold",
    });
    expect(tickets(d.groups!.done)).toEqual(["ACM-9611", "ACM-9612"]);
  });

  it("NOW6: never running with 0 live sessions", async () => {
    setHerdrRunner(missing);
    for (const t of ["ACM-9601", "ACM-9604", "ACM-9620", "ACM-9650"]) expect((await detail(t)).now.state, t).not.toBe("running");
    expect((await detail("ACM-9620")).groups!.running).toEqual([]);
  });
});

describe("NOW7: resume a parent on hold", () => {
  it("NOW7: sends '<TICKET> RESUME' to the live CTO of the parent's space", async () => {
    const { sendResumeParent } = await reply();
    expect(await sendResumeParent({ ticket: "ACM-9610", headers: LOCAL })).toEqual({ ok: true });
    expect(sends(calls)).toEqual([["hc", "send", "t13t", "ACM-9610 RESUME"]]);
  });

  it("NOW7: only the owner, before any hc call", async () => {
    const { sendResumeParent } = await reply();
    const other = { "Tailscale-User-Login": "someone@example.com", host: "127.0.0.1:4400" };
    expect(await sendResumeParent({ ticket: "ACM-9610", headers: other })).toEqual({ error: "forbidden" });
    expect(calls).toEqual([]);
  });

  it("NOW7: not_found for an unknown ticket or a CTO asks file; not_allowed when it is not a parent on hold", async () => {
    const { sendResumeParent } = await reply();
    for (const ticket of ["ACM-9699", "CTO-app-gama"]) expect(await sendResumeParent({ ticket, headers: LOCAL })).toEqual({ error: "not_found" });
    // A running parent, a child on hold, a single, a done child.
    for (const ticket of ["ACM-9620", "ACM-9622", "ACM-9601", "ACM-9611"])
      expect(await sendResumeParent({ ticket, headers: LOCAL }), ticket).toEqual({ error: "not_allowed" });
    expect(sends(calls)).toEqual([]);
  });

  it("NOW7: no_terminal when the space has no live CTO; hc_failed when the send fails", async () => {
    setHerdrRunner(hc(calls, { drop: ["t13t"] }));
    const { sendResumeParent } = await reply();
    expect(await sendResumeParent({ ticket: "ACM-9610", headers: LOCAL })).toEqual({ error: "no_terminal" });
    expect(sends(calls)).toEqual([]);
    setHerdrRunner(hc(calls, { sendFails: true }));
    expect(await sendResumeParent({ ticket: "ACM-9610", headers: LOCAL })).toEqual({ error: "hc_failed" });
    expect(sends(calls)).toHaveLength(1);
  });
});

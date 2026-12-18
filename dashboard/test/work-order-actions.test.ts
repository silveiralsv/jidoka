// JIDOKA-ENXUTO P8b · lib/work-order-actions.ts: what the work order page does for the user, without a CTO.
// - approvePlan({ id, headers }): `hc send -- <Planner> APPROVED` for a v2 work order in `waiting_approval`.
// - stopPlan({ id, headers }): `hc send -- <Planner> STOP` while `planning` with a `veto window open` Log line.
// - requestChanges({ id, text, headers }): `hc send -- <Planner> "CHANGES: <text>"` while `waiting_approval`.
// - answerAsk({ id, ask, text, headers }): `hc send -- <Planner or Lead> "Re: <id> · <item>: <text>"` for an open ask.
// - PLANO-SEM-PAI P2: pauseParent and resumeParent are gone; pauseTickets, resumeTickets and planOnlyThisTicket are
//   in work-order-actions-pause.test.ts (here: only their identity check). A plan record (`kind: plan`) is not a work
//   order: not_found for every function.
// Every function: `forbidden` first; every other refusal before any hc call or file write; the id is a work order
// FOLDER name, anything else is `not_found`. The target session is the live LOCAL Claude terminal whose labels are
// `role=planner|lead` and `ticket=<the state's ticket>`: never one found by a name from the state file alone, never
// one of another machine (`mac-two/t3y`). One send, never --force (goal: obstacle `hc send --force`).
// The phase 1 safety net of the reference replyPrefix (lib/reply.ts before P13, now lib/work-order-actions.ts) is at the end.
// The module is loaded per test, so each test fails on its own until lib/work-order-actions.ts exists.
import { mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { replyPrefix as oldReplyPrefix } from "../lib/work-order-actions";
import { setRunner } from "../lib/sources/herdr";
import { missing, snapshot } from "./helpers";
import { LOCAL, OTHER, OWNER, fakeHc, lead, planFile, planner, sends, stateFile, write, type Term } from "./work-order-actions-fixtures";

type H = Record<string, string>;
type R = { ok: true } | { error: string };
type Mod = {
  approvePlan(i: { id: string; headers: H }): Promise<R>;
  stopPlan(i: { id: string; headers: H }): Promise<R>;
  requestChanges(i: { id: string; text: string; headers: H }): Promise<R>;
  answerAsk(i: { id: string; ask: string; text: string; headers: H }): Promise<R>;
  pauseTickets(i: { ids: string[]; headers: H }): Promise<unknown>;
  resumeTickets(i: { ids: string[]; headers: H }): Promise<unknown>;
  planOnlyThisTicket(i: { id: string; headers: H }): Promise<unknown>;
};
const mod = async () => (await import("../lib/work-order-actions")) as unknown as Mod;

const LIB = fileURLToPath(new URL("../lib/", import.meta.url));
const NOW = new Date("2026-12-01T18:00:00-03:00");
const VETO = "2026-12-01T17:50:00-0300 veto window open until 2026-12-01T18:00:00-0300";

// The open ask a1 of ACM-9810, with every sub-bullet, and a link at the end of its item.
const A1 = [
  "- 2026-12-01T16:30:00-0300 · a1 · decision · keep the old XLSX export next to the CSV, or drop it? · https://linear.app/acme/issue/ACM-9810/billing-export",
  "  - Why: the finance team still opens the XLSX every month",
  "  - Recommendation: keep it for one more release",
  "  - After your answer: the Planner writes the choice into plan.md",
];
const A2_ANSWERED = ["- 2026-12-01T16:00:00-0300 · a2 · access · read access to the SendHub sandbox", "  - Answer: 2026-12-01T16:10:00-0300 · granted"];
const A3_LEAD = [
  "- 2026-12-01T17:30:00-0300 · a3 · deviation · the invoice route also needs the reply-to header, outside the plan · https://github.com/example-org/app-alfa/pull/9820",
];

// Every state file of a test, in a fresh temp root.
function world(root: string) {
  // PLANO-SEM-PAI: a plan record (with a stray live Planner labeled with its id) and two ready tickets of it.
  planFile(root, "ACM-9800");
  stateFile(root, "ACM-9801", { plan: "ACM-9800", status: "ready" });
  stateFile(root, "ACM-9802", { plan: "ACM-9800", status: "ready" });
  // AC20: a single plan that waits (score 6), with two open asks and one answered.
  stateFile(root, "ACM-9810", {
    status: "waiting_approval",
    score: "6",
    asks: [...A1, "- 2026-12-01T16:40:00-0300 · a4 · decision · name the CSV column of the tax id"],
    answered: A2_ANSWERED,
  });
  // A folder named apart from its ticket (a second try).
  stateFile(root, "ACM-9811-plan", { ticket: "ACM-9811", status: "waiting_approval", score: "5" });
  // Asks for a Lead, a blocked work order without a live Lead, and a plan in design.
  stateFile(root, "ACM-9820", { status: "implementing", lead: "lead-acm-9820", asks: A3_LEAD });
  stateFile(root, "ACM-9821", { status: "blocked", lead: "lead-acm-9821", asks: ["- 2026-12-01T17:40:00-0300 · a1 · ci · the e2e job fails on main too"] });
  stateFile(root, "ACM-9822", { status: "designing", asks: ["- 2026-12-01T17:20:00-0300 · a1 · decision · one page or two for the export?"] });
  // Planners that cannot be reached: a terminal with the state's `planner:` name and no labels; one on another
  // machine; one that is not live.
  stateFile(root, "ACM-9830", { status: "waiting_approval", planner: "plan-acm-9830" });
  stateFile(root, "ACM-9840", { status: "waiting_approval" });
  stateFile(root, "ACM-9841", { status: "waiting_approval" });
  // The veto window: open; planning without it; stopped (waiting_approval, with the old line).
  stateFile(root, "ACM-9850", { status: "planning", score: "9", log: [VETO] });
  stateFile(root, "ACM-9851", { status: "planning", score: "9" });
  stateFile(root, "ACM-9852", { status: "waiting_approval", score: "9", log: [VETO, "2026-12-01T17:55:00-0300 stopped by the user"] });
  // v1 files (no kind), a running ticket, and a ticket whose plan has no record (P-ACM-9890).
  stateFile(root, "ACM-9860", { kind: null, status: "waiting_approval" });
  stateFile(root, "ACM-9861", { kind: null, status: "planning", log: [VETO] });
  stateFile(root, "ACM-9870", { status: "implementing", lead: "lead-acm-9870" });
  stateFile(root, "ACM-9891", { plan: "P-ACM-9890", status: "ready" });
  // A paused ready ticket and a done one.
  stateFile(root, "ACM-9940", { status: "ready", paused: "2026-12-01T17:00:00-0300" });
  stateFile(root, "ACM-9942", { status: "done" });
  // A CTO asks file: not a work order.
  write(
    join(root, "CTO-app-alfa", "state.md"),
    ["---", "type: cto", "ticket: CTO-app-alfa", "updated: 2026-12-01T16:00:00-0300", "---", "", "## Needs you", "", "- 2026-12-01T16:00:00-0300 · a1 · deploy · approve the mail-service release", ""].join("\n"),
  );
}

const TERMS: Term[] = [
  planner("t800", "ACM-9800"),
  planner("t801", "ACM-9801"),
  planner("t802", "ACM-9802"),
  planner("t810", "ACM-9810"),
  planner("t811", "ACM-9811"),
  lead("t148", "ACM-9820"),
  planner("t820", "ACM-9820"),
  planner("t821", "ACM-9821"),
  planner("t822", "ACM-9822"),
  { address: "t830", name: "plan-acm-9830", labels: {} },
  planner("mac-two/t3y", "ACM-9840"),
  { ...planner("t841", "ACM-9841"), state: "exited" },
  planner("t850", "ACM-9850"),
  planner("t851", "ACM-9851"),
  planner("t852", "ACM-9852"),
  planner("t860", "ACM-9860"),
  planner("t861", "ACM-9861"),
  lead("t870", "ACM-9870"),
];

const tmp = mkdtempSync(join(tmpdir(), "enxuto-wo-actions-"));
afterAll(() => rmSync(tmp, { recursive: true, force: true }));
let n = 0;
let R = "";
let WF = "";
let calls: string[][] = [];

beforeEach(() => {
  R = join(tmp, `t-${++n}`);
  WF = join(R, "claude-workflows");
  world(WF);
  vi.stubEnv("HOME", "/Users/dev");
  vi.stubEnv("JIDOKA_WORKFLOWS", WF);
  vi.stubEnv("JIDOKA_VAULT", join(R, "vault"));
  vi.stubEnv("JIDOKA_CLAUDE_HOMES", join(R, "Users/dev/.claude"));
  vi.stubEnv("JIDOKA_DASHBOARD_OWNER", OWNER);
  vi.stubEnv("JIDOKA_HC", "");
  vi.stubEnv("JIDOKA_HERDR_APP", "");
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(NOW);
  calls = [];
  setRunner(fakeHc(TERMS, calls));
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
  setRunner(missing);
});

const file = (folder: string) => join(WF, folder, "state.md");
const read = (folder: string) => readFileSync(file(folder), "utf8");
const ids = (calls: string[][]) => calls.flat();

// ---------- the identity, the id ----------

describe("RNF1: forbidden first, before anything else", () => {
  const SHAPES: [string, H][] = [
    ["a Tailscale login that is not the owner's", OTHER],
    ["a non-local host without Tailscale headers", { host: "dashboard-host.tail00000.ts.net" }],
  ];
  for (const [shape, headers] of SHAPES)
    it(`AC29: ${shape}: every function returns forbidden for a valid, an unknown and a refused id, with zero hc calls and no file written`, async () => {
      const m = await mod();
      const before = snapshot(R);
      const runs: [string, () => Promise<R>][] = [];
      for (const id of ["ACM-9810", "ACM-9999", "ACM-9870", "../ACM-9810"]) {
        runs.push(["approvePlan", () => m.approvePlan({ id, headers })]);
        runs.push(["stopPlan", () => m.stopPlan({ id, headers })]);
        runs.push(["requestChanges", () => m.requestChanges({ id, text: "Split T3 in two.", headers })]);
        runs.push(["requestChanges empty", () => m.requestChanges({ id, text: "  ", headers })]);
        runs.push(["answerAsk", () => m.answerAsk({ id, ask: "a1", text: "Keep it", headers })]);
        runs.push(["answerAsk stale", () => m.answerAsk({ id, ask: "a9", text: "", headers })]);
      }
      for (const id of ["ACM-9870", "ACM-9999", "ACM-9940", "ACM-9891"]) {
        runs.push(["pauseTickets", () => m.pauseTickets({ ids: [id], headers }) as Promise<R>]);
        runs.push(["resumeTickets", () => m.resumeTickets({ ids: [id], headers }) as Promise<R>]);
        runs.push(["planOnlyThisTicket", () => m.planOnlyThisTicket({ id, headers }) as Promise<R>]);
      }
      for (const [name, run] of runs) expect(await run(), name).toEqual({ error: "forbidden" });
      expect(calls).toEqual([]);
      expect(snapshot(R)).toEqual(before);
    });
});

describe("RNF1: the id is a work order folder; anything else is not_found, before any hc call", () => {
  const BAD = ["", ".", "..", "../ACM-9810", "ACM-9810/state.md", "ACM-9801/../ACM-9810", "ACM-9999", "ACM-9811", "CTO-app-alfa", "P-ACM-9890", "ACM-9800"];

  it("RF11: unknown ids, paths, the bare ticket of a folder named apart, a CTO asks file, a plan with no record and a plan record are not_found for every function", async () => {
    const m = await mod();
    const before = snapshot(R);
    for (const id of BAD) {
      expect(await m.approvePlan({ id, headers: LOCAL }), `approvePlan ${id}`).toEqual({ error: "not_found" });
      expect(await m.stopPlan({ id, headers: LOCAL }), `stopPlan ${id}`).toEqual({ error: "not_found" });
      expect(await m.requestChanges({ id, text: "Split T3 in two.", headers: LOCAL }), `requestChanges ${id}`).toEqual({ error: "not_found" });
      expect(await m.answerAsk({ id, ask: "a1", text: "Keep it", headers: LOCAL }), `answerAsk ${id}`).toEqual({ error: "not_found" });
    }
    expect(calls).toEqual([]);
    expect(snapshot(R)).toEqual(before);
  });
});

// ---------- approve ----------

describe("approvePlan: APPROVED to the Planner of a plan that waits", () => {
  it("AC20: a plan that waits (waiting_approval, score 6) is approved with exactly one `hc send -- t810 APPROVED`, without --force", async () => {
    const before = snapshot(R);
    expect(await (await mod()).approvePlan({ id: "ACM-9810", headers: LOCAL })).toEqual({ ok: true });
    expect(sends(calls)).toEqual([["hc", "send", "--", "t810", "APPROVED"]]);
    expect(ids(calls)).not.toContain("--force");
    expect(snapshot(R)).toEqual(before); // approving writes no file: the Planner does
  });

  it("RF11: the id is the folder: ACM-9811-plan reaches the Planner labeled ticket=ACM-9811 (the state's ticket)", async () => {
    expect(await (await mod()).approvePlan({ id: "ACM-9811-plan", headers: LOCAL })).toEqual({ ok: true });
    expect(sends(calls)).toEqual([["hc", "send", "--", "t811", "APPROVED"]]);
  });

  it("AC20: only waiting_approval is approvable: a plan in its veto window, still planning, in design, running, v1, a paused ticket or a done one is not_waiting; a stopped plan waits again", async () => {
    const m = await mod();
    for (const id of ["ACM-9850", "ACM-9851", "ACM-9822", "ACM-9870", "ACM-9860", "ACM-9940", "ACM-9942"])
      expect(await m.approvePlan({ id, headers: LOCAL }), id).toEqual({ error: "not_waiting" });
    expect(sends(calls)).toEqual([]);
    // A plan the user stopped in its veto window waits for the approval again.
    expect(await m.approvePlan({ id: "ACM-9852", headers: LOCAL })).toEqual({ ok: true });
    expect(sends(calls)).toEqual([["hc", "send", "--", "t852", "APPROVED"]]);
  });

  it("RF11: no session: a terminal found only by the state's `planner:` name, a Planner on another machine, a Planner that is not live", async () => {
    const m = await mod();
    for (const id of ["ACM-9830", "ACM-9840", "ACM-9841"]) expect(await m.approvePlan({ id, headers: LOCAL }), id).toEqual({ error: "no_session" });
    expect(sends(calls)).toEqual([]);
    // No command ever names a terminal of another machine.
    expect(calls.filter((c) => c.some((a) => a.includes("mac-two/")))).toEqual([]);
  });

  it("RF11: a Planner whose `hc get` fails has no labels: no_session", async () => {
    setRunner(fakeHc([...TERMS.filter((t) => t.address !== "t810"), { address: "t810", name: "plan-acm-9810", labels: null }], calls));
    expect(await (await mod()).approvePlan({ id: "ACM-9810", headers: LOCAL })).toEqual({ error: "no_session" });
    expect(sends(calls)).toEqual([]);
  });

  it("RF11: a failing send is hc_failed (one send, never retried with --force); hc ls failing is hc_failed without a send", async () => {
    setRunner(fakeHc(TERMS, calls, { sendFails: true }));
    expect(await (await mod()).approvePlan({ id: "ACM-9810", headers: LOCAL })).toEqual({ error: "hc_failed" });
    expect(sends(calls)).toEqual([["hc", "send", "--", "t810", "APPROVED"]]);
    calls.length = 0;
    setRunner(fakeHc(TERMS, calls, { lsFails: true }));
    expect(await (await mod()).approvePlan({ id: "ACM-9810", headers: LOCAL })).toEqual({ error: "hc_failed" });
    expect(sends(calls)).toEqual([]);
  });
});

// ---------- stop ----------

describe("stopPlan: STOP during the veto window", () => {
  it("AC20: planning with a `veto window open` Log line sends exactly `hc send -- t850 STOP`", async () => {
    const before = snapshot(R);
    expect(await (await mod()).stopPlan({ id: "ACM-9850", headers: LOCAL })).toEqual({ ok: true });
    expect(sends(calls)).toEqual([["hc", "send", "--", "t850", "STOP"]]);
    expect(snapshot(R)).toEqual(before);
  });

  it("AC20: no veto window is not_waiting: planning without the line, a stopped plan, a plan that waits, a running one, a v1 file", async () => {
    const m = await mod();
    for (const id of ["ACM-9851", "ACM-9852", "ACM-9810", "ACM-9870", "ACM-9861"]) expect(await m.stopPlan({ id, headers: LOCAL }), id).toEqual({ error: "not_waiting" });
    expect(sends(calls)).toEqual([]);
  });

  it("RF11: the same lookup: no live labeled Planner is no_session", async () => {
    setRunner(fakeHc(TERMS.filter((t) => t.address !== "t850"), calls));
    expect(await (await mod()).stopPlan({ id: "ACM-9850", headers: LOCAL })).toEqual({ error: "no_session" });
    expect(sends(calls)).toEqual([]);
  });
});

// ---------- changes ----------

describe("requestChanges: CHANGES: <text> to the Planner of a plan that waits", () => {
  it("AC20: the trimmed text goes as `CHANGES: <text>` in ONE argument, lines kept", async () => {
    expect(await (await mod()).requestChanges({ id: "ACM-9810", text: "  Split T3 in two.\nKeep the CSV export.\n ", headers: LOCAL })).toEqual({ ok: true });
    expect(sends(calls)).toEqual([["hc", "send", "--", "t810", "CHANGES: Split T3 in two.\nKeep the CSV export."]]);
  });

  it("RF11: empty and too long are refused before any hc call; 2000 characters is the limit", async () => {
    const m = await mod();
    expect(await m.requestChanges({ id: "ACM-9810", text: " \n\t ", headers: LOCAL })).toEqual({ error: "empty" });
    expect(await m.requestChanges({ id: "ACM-9810", text: "x".repeat(2001), headers: LOCAL })).toEqual({ error: "too_long" });
    expect(calls).toEqual([]);
    expect(await m.requestChanges({ id: "ACM-9810", text: ` ${"x".repeat(2000)} `, headers: LOCAL })).toEqual({ ok: true });
    expect(sends(calls)).toEqual([["hc", "send", "--", "t810", `CHANGES: ${"x".repeat(2000)}`]]);
  });

  it("RF11: outside waiting_approval it is not_waiting, before any hc call", async () => {
    const m = await mod();
    for (const id of ["ACM-9850", "ACM-9870", "ACM-9860", "ACM-9801"])
      expect(await m.requestChanges({ id, text: "Split T3 in two.", headers: LOCAL }), id).toEqual({ error: "not_waiting" });
    expect(calls).toEqual([]);
  });
});

// ---------- answers ----------

describe("answerAsk: `Re: <id> · <item>: <text>` to the session that asked", () => {
  it("RF11: an ask of a plan that waits goes to its Planner, the item's link dropped, the text trimmed", async () => {
    expect(await (await mod()).answerAsk({ id: "ACM-9810", ask: "a1", text: "  Keep it for one more release \n", headers: LOCAL })).toEqual({ ok: true });
    expect(sends(calls)).toEqual([["hc", "send", "--", "t810", "Re: a1 · decision · keep the old XLSX export next to the CSV, or drop it?: Keep it for one more release"]]);
  });

  it("RF11: the message is the old replyPrefix(item, id) + text, exactly", async () => {
    const item = "decision · keep the old XLSX export next to the CSV, or drop it? · https://linear.app/acme/issue/ACM-9810/billing-export";
    await (await mod()).answerAsk({ id: "ACM-9810", ask: "a1", text: "Drop it", headers: LOCAL });
    expect(sends(calls)[0]?.[4]).toBe(oldReplyPrefix(item, "a1") + "Drop it");
  });

  it("RF11: an ask of a plan in design goes to its Planner", async () => {
    expect(await (await mod()).answerAsk({ id: "ACM-9822", ask: "a1", text: "One page", headers: LOCAL })).toEqual({ ok: true });
    expect(sends(calls)).toEqual([["hc", "send", "--", "t822", "Re: a1 · decision · one page or two for the export?: One page"]]);
  });

  it("RF11: an ask of a running work order goes to its Lead (labels role=lead), never to a Planner of the same ticket", async () => {
    expect(await (await mod()).answerAsk({ id: "ACM-9820", ask: "a3", text: "Add it in this ticket", headers: LOCAL })).toEqual({ ok: true });
    expect(sends(calls)).toEqual([
      ["hc", "send", "--", "t148", "Re: a3 · deviation · the invoice route also needs the reply-to header, outside the plan: Add it in this ticket"],
    ]);
  });

  it("RF11: a blocked work order without a live Lead is no_session, even with its Planner live", async () => {
    expect(await (await mod()).answerAsk({ id: "ACM-9821", ask: "a1", text: "Retry the job", headers: LOCAL })).toEqual({ error: "no_session" });
    expect(sends(calls)).toEqual([]);
  });

  it("RF11: an answered ask, one that was never there and a malformed ask id are stale, before any hc call", async () => {
    const m = await mod();
    for (const ask of ["a2", "a9", "a", "1", "a1x", "", "a1 "])
      expect(await m.answerAsk({ id: "ACM-9810", ask, text: "Yes", headers: LOCAL }), JSON.stringify(ask)).toEqual({ error: "stale" });
    expect(calls).toEqual([]);
  });

  it("RF11: an ask answered meanwhile (moved to Answered in the file) is stale on the next try", async () => {
    const m = await mod();
    const text = read("ACM-9810").replace(A1.join("\n") + "\n", "");
    writeFileSync(file("ACM-9810"), text.replace("## Answered\n", `## Answered\n\n${A1[0]}\n  - Answer: 2026-12-01T17:59:00-0300 · keep it\n`));
    expect(await m.answerAsk({ id: "ACM-9810", ask: "a1", text: "Keep it", headers: LOCAL })).toEqual({ error: "stale" });
    expect(calls).toEqual([]);
  });

  it("RF11: empty and too long are refused before any hc call; 2000 characters is the limit", async () => {
    const m = await mod();
    expect(await m.answerAsk({ id: "ACM-9810", ask: "a4", text: " \n ", headers: LOCAL })).toEqual({ error: "empty" });
    expect(await m.answerAsk({ id: "ACM-9810", ask: "a4", text: "y".repeat(2001), headers: LOCAL })).toEqual({ error: "too_long" });
    expect(calls).toEqual([]);
    expect(await m.answerAsk({ id: "ACM-9810", ask: "a4", text: "y".repeat(2000), headers: LOCAL })).toEqual({ ok: true });
    expect(sends(calls)).toEqual([["hc", "send", "--", "t810", `Re: a4 · decision · name the CSV column of the tax id: ${"y".repeat(2000)}`]]);
  });

  it("RF11: a failing send is hc_failed, one send", async () => {
    setRunner(fakeHc(TERMS, calls, { sendFails: true }));
    expect(await (await mod()).answerAsk({ id: "ACM-9820", ask: "a3", text: "Yes", headers: LOCAL })).toEqual({ error: "hc_failed" });
    expect(sends(calls)).toHaveLength(1);
  });
});

// ---------- pause and resume: work-order-actions-pause.test.ts ----------

describe("P2: the parent pause is gone", () => {
  it("AC4: lib/work-order-actions.ts exports neither pauseParent nor resumeParent", async () => {
    const m = (await mod()) as unknown as Record<string, unknown>;
    expect(m.pauseParent).toBeUndefined();
    expect(m.resumeParent).toBeUndefined();
  });
});

// ---------- one lookup, one send, one replyPrefix ----------

describe("RF11: the new module reuses lib/chats.ts and the reference's replyPrefix", () => {
  const src = (name: string) => readFileSync(join(LIB, name), "utf8");
  const libFiles = (dir = LIB): string[] =>
    (readdirSync(dir, { recursive: true }) as string[]).filter((f) => f.endsWith(".ts")).map((f) => join(dir, f));

  it("RF11: lib/work-order-actions.ts runs no hc of its own: it sends through lib/chats.ts sendToSession, not sources/herdr", () => {
    const s = src("work-order-actions.ts");
    expect(s).toMatch(/import\s*\{[^}]*\bsendToSession\b[^}]*\}\s*from\s+["']\.\/chats["']/);
    expect(s).not.toMatch(/sources\/herdr/);
    expect(s).not.toMatch(/runCommand|execFile|spawn\(/);
    // lib/chats.ts keeps a single `hc send` form for every sender.
    expect(src("chats.ts").match(/["']send["']/g)).toHaveLength(1);
  });

  it("RF11: replyPrefix has exactly one implementation under lib/, and the new module uses it", () => {
    const defs = libFiles().flatMap((f) => (readFileSync(f, "utf8").match(/(?:const|function)\s+replyPrefix\b/g) ?? []).map(() => f));
    expect(defs).toHaveLength(1);
    expect(src("work-order-actions.ts")).toMatch(/\breplyPrefix\b/);
  });
});

// Phase 1 safety net: the reference format the new module must keep (it came from lib/reply.ts, deleted in P13).
describe("safety net: replyPrefix, the reference format", () => {
  it("drops a trailing ` · https://…` link and puts the id first", () => {
    expect(oldReplyPrefix("deviation · the reply-to header · https://github.com/example-org/app-alfa/pull/9820", "a3")).toBe(
      "Re: a3 · deviation · the reply-to header: ",
    );
    expect(oldReplyPrefix("decision · keep the XLSX? · http://tracker.example.com/acme/ACM-9810", "a1")).toBe("Re: a1 · decision · keep the XLSX?: ");
  });

  it("keeps a link that is not at the end, and an item without id has no id", () => {
    expect(oldReplyPrefix("access · open https://example.com/sandbox for the Lead", "a12")).toBe("Re: a12 · access · open https://example.com/sandbox for the Lead: ");
    expect(oldReplyPrefix("deploy · approve the mail-service release")).toBe("Re: deploy · approve the mail-service release: ");
  });
});

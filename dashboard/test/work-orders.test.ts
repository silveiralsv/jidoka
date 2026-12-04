// WORK-ORDERS: the Work orders tab (jidoka v2, docs/jidoka-v2.md sections 2, 4, 5, 6, 7).
// - lib/data.ts `getWorkOrders({ cto, days, now, filter? })`: the board, `{ counts, workOrders }`.
// - lib/data.ts `getWorkOrder({ ticket })`: one work order's detail, null when unknown.
// - lib/reply.ts `sendWorkOrderReply({ ref, text, headers })`: an answer to a work-order ask, to its Lead or Planner.
// - lib/reply.ts `sendPlannerAction({ ticket, action, headers })`: "approve" sends APPROVED, "stop" sends STOP.
// The modules are loaded per test, so each test fails on its own until its export exists.
// Own roots: fixtures/work-orders/workflows (state files), fixtures/work-orders/vault (plans),
// fixtures/work-orders/herdr/ls.json (terminals by name).
//
// The fixtures (NOW = 2026-12-01 18:00 -03:00, days = 14):
// - ACM-9401 single, implementing, score 9 (green), Lead lead-acm-9401, plan in the vault.
// - ACM-9410 parent, running, score 8 (yellow), one answered ask of its own (a1), plan in the vault. Children:
//   ACM-9411 done; ACM-9412 implementing; ACM-9413 implementing with open ask a3 (deviation) and answered a2;
//   ACM-9414 ready, depends on ACM-9412, held by the CTO.
// - ACM-9420 single, waiting_approval, score 6 (yellow), open product decision a1, Planner planner-acm-9420.
// - ACM-9430 single, planning, score 9 (green): in its veto window, Planner planner-acm-9430.
// - ACM-9440 single, pr_open, score 8 but red blast radius.
// - ACM-9450 single, done in the period; ACM-9460 done before the period; ACM-9470 cancelled.
// - ACM-9480 a v1 state file (no kind), implementing, in the app-alfa space.
// - CTO-app-gama a CTO asks file (type: cto), not a work order.
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { setRunner as setHerdrRunner } from "../lib/sources/herdr";
import { FIXTURES, NOW, missing, type Run } from "./helpers";

const data = () => import("../lib/data");
const reply = () => import("../lib/reply");

const ROOT = `${FIXTURES}work-orders/workflows`;
const VAULT = `${FIXTURES}work-orders/vault`;
const q = { cto: "all", days: 14, now: NOW };
const at = (s: string) => new Date(`${s}-03:00`);
const obsidian = (path: string) => `obsidian://open?path=${encodeURIComponent(path)}`;
const LOCAL = { host: "127.0.0.1:4400" };

type Criterion = { key: string; points: number; text: string; blast: string | null };
type Score = { value: number; blast: string | null; autoRuns: boolean; criteria: Criterion[] };
type Active = { ticket: string; status: string; state: string; held: string | null };
type Card = {
  ticket: string;
  title: string | null;
  shape: string;
  status: string;
  stage: string;
  needsYou: number;
  readOnly: boolean;
  cto: string | null;
  score: Score | null;
  progress: { done: number; total: number; active: Active[] } | null;
};
const byTicket = (list: Card[]) => Object.fromEntries(list.map((w) => [w.ticket, w]));
const tickets = (list: { ticket: string }[]) => list.map((w) => w.ticket).sort();

// A recorded hc: `ls` from fixtures/work-orders/herdr (minus the `drop` addresses), `get` from fixtures/herdr
// (a terminal without a fixture has no labels), `read` is empty, `send` resolves (or fails with `sendFails`).
// Every call is pushed to `calls` as [cmd, ...args].
function hc(calls: string[][], opts: { drop?: string[]; sendFails?: boolean } = {}): Run {
  const read = (p: string) => readFileSync(FIXTURES + p, "utf8");
  return async (cmd, args) => {
    calls.push([cmd, ...args]);
    if (args[0] === "ls") {
      const ls = JSON.parse(read("work-orders/herdr/ls.json")) as { terminals: { address: string }[] };
      ls.terminals = ls.terminals.filter((t) => !opts.drop?.includes(t.address));
      return JSON.stringify(ls);
    }
    if (args[0] === "get") {
      try {
        return read(`herdr/get-${args[1]}.json`);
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
const savedVault = process.env.JIDOKA_VAULT;
let calls: string[][];
const tmp = mkdtempSync(join(tmpdir(), "work-orders-"));

beforeEach(() => {
  calls = [];
  process.env.JIDOKA_WORKFLOWS = ROOT;
  process.env.JIDOKA_VAULT = VAULT;
  vi.stubEnv("JIDOKA_DASHBOARD_OWNER", "dev@example.com");
  vi.stubEnv("JIDOKA_HC", "");
  setHerdrRunner(missing); // CTO names come from the most common repo of each space
});
afterEach(() => {
  vi.unstubAllEnvs();
  setHerdrRunner(missing);
  if (savedRoot === undefined) delete process.env.JIDOKA_WORKFLOWS;
  else process.env.JIDOKA_WORKFLOWS = savedRoot;
  if (savedVault === undefined) delete process.env.JIDOKA_VAULT;
  else process.env.JIDOKA_VAULT = savedVault;
});
afterAll(() => rmSync(tmp, { recursive: true, force: true }));

// A root with one single work order per status, each updated today: "<status>" -> ACM-95NN.
function statusRoot(statuses: string[]) {
  const root = join(tmp, `statuses-${Math.random().toString(36).slice(2)}`);
  statuses.forEach((status, i) => {
    const ticket = `ACM-95${String(i).padStart(2, "0")}`;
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
        "lead: none",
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

describe("WO1: the board", () => {
  it("WO1: one entry per top-level work order, with its stage; children nest, the CTO asks file is not a work order", async () => {
    const { getWorkOrders } = await data();
    const { workOrders } = await getWorkOrders(q);
    const stages = Object.fromEntries((workOrders as Card[]).map((w) => [w.ticket, w.stage]));
    // Children ACM-9411..9414 are not top-level; ACM-9460 is done before the period; ACM-9470 is cancelled.
    expect(stages).toEqual({
      "ACM-9401": "running",
      "ACM-9410": "running",
      "ACM-9420": "approval",
      "ACM-9430": "planning",
      "ACM-9440": "review",
      "ACM-9450": "done",
      "ACM-9480": "running",
    });
    const w = byTicket(workOrders as Card[]);
    expect(w["ACM-9410"].shape).toBe("parent");
    for (const t of ["ACM-9401", "ACM-9420", "ACM-9430", "ACM-9440", "ACM-9450", "ACM-9480"]) expect(w[t].shape).toBe("single");
    expect(w["ACM-9401"]).toMatchObject({ title: "Billing: round the invoice totals", status: "implementing", cto: "app-gama", readOnly: false });
  });

  it("WO1: status -> stage; cancelled and failed work orders are not on the board", async () => {
    const statuses = [
      "planning", "designing", "waiting_approval", "ready", "testing", "implementing", "verifying", "publishing",
      "blocked", "on_hold", "pr_open", "promoting", "done", "cancelled", "failed",
    ];
    process.env.JIDOKA_WORKFLOWS = statusRoot(statuses);
    const { getWorkOrders } = await data();
    const { workOrders } = await getWorkOrders(q);
    const got = Object.fromEntries((workOrders as Card[]).map((w) => [w.status, w.stage]));
    expect(got).toEqual({
      planning: "planning",
      designing: "planning",
      waiting_approval: "approval",
      ready: "running",
      testing: "running",
      implementing: "running",
      verifying: "running",
      publishing: "running",
      blocked: "running",
      on_hold: "running",
      pr_open: "review",
      promoting: "review",
      done: "done",
    });
  });

  it("WO1: a done work order shows only within the selected period", async () => {
    const { getWorkOrders } = await data();
    const month = byTicket((await getWorkOrders({ ...q, days: 60 })).workOrders as Card[]);
    expect(month["ACM-9460"]).toMatchObject({ stage: "done" }); // done 2026-11-01
    expect(month["ACM-9470"]).toBeUndefined(); // cancelled, whatever the period
    const week = byTicket((await getWorkOrders(q)).workOrders as Card[]);
    expect(week["ACM-9460"]).toBeUndefined();
  });

  it("WO1: a v1 state file (no kind) is a read-only single work order without a score, even with a parent field", async () => {
    const { getWorkOrders } = await data();
    const w = byTicket((await getWorkOrders(q)).workOrders as Card[]);
    expect(w["ACM-9480"]).toMatchObject({ shape: "single", stage: "running", readOnly: true, score: null, needsYou: 0, cto: "app-alfa" });
  });

  it("WO1: the cto filter keeps only that space", async () => {
    const { getWorkOrders } = await data();
    const alfa = await getWorkOrders({ ...q, cto: "app-alfa" });
    expect(tickets(alfa.workOrders)).toEqual(["ACM-9480"]);
    expect(alfa.counts).toEqual({ all: 1, needsYou: 0, parents: 0, singles: 1 });
  });
});

describe("WO2: needs you and the board filters", () => {
  it("WO2: needsYou = own open asks + open asks of the children + 1 when waiting_approval + 1 when pr_open", async () => {
    const { getWorkOrders } = await data();
    const w = byTicket((await getWorkOrders(q)).workOrders as Card[]);
    const needs = Object.fromEntries(Object.values(w).map((c) => [c.ticket, c.needsYou]));
    expect(needs).toEqual({
      "ACM-9401": 0,
      "ACM-9410": 1, // ACM-9413 a3; its own a1 and ACM-9413 a2 are answered
      "ACM-9420": 2, // a1 + waiting_approval
      "ACM-9430": 0,
      "ACM-9440": 1, // pr_open
      "ACM-9450": 0,
      "ACM-9480": 0,
    });
  });

  it("WO2: counts for all, needs-you, parents and singles; the filter keeps the counts and narrows the list", async () => {
    const { getWorkOrders } = await data();
    const counts = { all: 7, needsYou: 3, parents: 1, singles: 6 };
    const all = await getWorkOrders(q);
    expect(all.counts).toEqual(counts);
    expect(all.workOrders).toHaveLength(7);

    const needs = await getWorkOrders({ ...q, filter: "needs-you" });
    expect(needs.counts).toEqual(counts);
    expect(tickets(needs.workOrders)).toEqual(["ACM-9410", "ACM-9420", "ACM-9440"]);

    expect(tickets((await getWorkOrders({ ...q, filter: "parents" })).workOrders)).toEqual(["ACM-9410"]);
    expect(tickets((await getWorkOrders({ ...q, filter: "singles" })).workOrders)).toEqual([
      "ACM-9401", "ACM-9420", "ACM-9430", "ACM-9440", "ACM-9450", "ACM-9480",
    ]);
    expect(tickets((await getWorkOrders({ ...q, filter: "all" })).workOrders)).toHaveLength(7);
  });
});

describe("WO3: parent progress", () => {
  it("WO3: children done / total, and every child not done with its state and its held reason", async () => {
    const { getWorkOrders } = await data();
    const w = byTicket((await getWorkOrders(q)).workOrders as Card[]);
    const p = w["ACM-9410"].progress!;
    expect({ done: p.done, total: p.total }).toEqual({ done: 1, total: 4 });
    // state: the type of the child's first open ask, else its status. held: the text after "held by CTO:" when the
    // last Log line starts with it, else null.
    expect(p.active.map(({ ticket, status, state, held }) => ({ ticket, status, state, held }))).toEqual([
      { ticket: "ACM-9412", status: "implementing", state: "implementing", held: null },
      { ticket: "ACM-9413", status: "implementing", state: "deviation", held: null },
      { ticket: "ACM-9414", status: "ready", state: "ready", held: "waits for ACM-9412 (depends_on)" },
    ]);
  });

  it("WO3: a single work order has no progress", async () => {
    const { getWorkOrders } = await data();
    const w = byTicket((await getWorkOrders(q)).workOrders as Card[]);
    expect(w["ACM-9401"].progress).toBeNull();
    expect(w["ACM-9480"].progress).toBeNull();
  });
});

describe("WO4: the score", () => {
  const criteria = (s: Score) => s.criteria.map(({ key, points, text, blast }) => ({ key, points, text, blast }));

  it("WO4: the number and the five criteria in file order; the blast class comes out of the blast-radius text", async () => {
    const { getWorkOrders } = await data();
    const w = byTicket((await getWorkOrders(q)).workOrders as Card[]);
    const s = w["ACM-9401"].score!;
    expect(s).toMatchObject({ value: 9, blast: "green", autoRuns: true });
    expect(criteria(s)).toEqual([
      { key: "clear-goal", points: 2, text: "the ticket names the wrong total and the expected one", blast: null },
      { key: "finish-line", points: 2, text: "every AC has a value and an owner", blast: null },
      { key: "bounded-impact", points: 1, text: "callers of the invoice total listed, not run", blast: null },
      { key: "blast-radius", points: 2, text: "one function, no schema change", blast: "green" },
      { key: "no-product-decision", points: 2, text: "none", blast: null },
    ]);
  });

  it("WO4: autoRuns = score >= 8 and a blast radius that is not red", async () => {
    const { getWorkOrders } = await data();
    const w = byTicket((await getWorkOrders(q)).workOrders as Card[]);
    expect(w["ACM-9410"].score).toMatchObject({ value: 8, blast: "yellow", autoRuns: true });
    expect(w["ACM-9420"].score).toMatchObject({ value: 6, blast: "yellow", autoRuns: false });
    expect(w["ACM-9430"].score).toMatchObject({ value: 9, blast: "green", autoRuns: true });
    expect(w["ACM-9440"].score).toMatchObject({ value: 8, blast: "red", autoRuns: false }); // red never runs on its own
    expect(criteria(w["ACM-9420"].score!).at(-1)).toEqual({
      key: "no-product-decision",
      points: 0,
      text: "open decision on the old XLSX export",
      blast: null,
    });
  });
});

describe("WO5: the work order detail", () => {
  type Ask = {
    ref: string;
    owner: string;
    id: string;
    kind: string;
    text: string;
    status: string;
    at: Date | null;
    why: string | null;
    recommendation: string | null;
    after: string | null;
    answer: { at: Date | null; text: string } | null;
  };
  type Child = { ticket: string; status: string; lead: string | null; dependsOn: string[]; held: string | null; needsYou: number };

  it("WO5: a single: fields, links (goal and plan from the vault), planned files, its Log newest first", async () => {
    const { getWorkOrder } = await data();
    const d = await getWorkOrder({ ticket: "ACM-9401" });
    const dir = `${VAULT}/app-gama/Tickets/ACM-9401-billing-round-invoice-totals`;
    expect(d).toMatchObject({
      ticket: "ACM-9401",
      title: "Billing: round the invoice totals",
      shape: "single",
      status: "implementing",
      stage: "running",
      parent: null,
      dependsOn: [],
      planner: "planner-acm-9401",
      lead: "lead-acm-9401",
      readOnly: false,
      needsYou: 0,
      score: { value: 9, autoRuns: true },
      links: {
        url: "https://linear.app/example/issue/ACM-9401/billing-round-the-invoice-totals",
        pr: null,
        goal: obsidian(`${dir}/goal.md`),
        plan: obsidian(`${dir}/plan.md`),
      },
      plannedFiles: ["services/billing/src/invoice/total.ts", "services/billing/src/invoice/total.spec.ts"],
      asks: [],
      children: [],
      progress: null,
    });
    expect(d!.log.map((l: { ticket: string; text: string }) => [l.ticket, l.text])).toEqual([
      ["ACM-9401", "implementing: tests accepted (3 new)"],
      ["ACM-9401", "testing: Lead started, TDD expert next"],
      ["ACM-9401", "ready: auto-approved after the veto window"],
      ["ACM-9401", "score 9: auto-intake veto window open"],
      ["ACM-9401", "planning: Planner started"],
    ]);
  });

  it("WO5: links without a plan in the vault are null; the PR link comes from the state file", async () => {
    const { getWorkOrder } = await data();
    expect((await getWorkOrder({ ticket: "ACM-9420" }))!.links).toMatchObject({ pr: null, goal: null, plan: null });
    expect((await getWorkOrder({ ticket: "ACM-9440" }))!.links).toMatchObject({
      url: "https://linear.app/example/issue/ACM-9440/login-lock-the-account-after-five-failed-attempts",
      pr: "https://github.com/example-org/app-gama/pull/7440",
    });
  });

  it("WO5: a parent: its asks and its children's, open and answered, each with its owner ticket", async () => {
    const { getWorkOrder } = await data();
    const d = await getWorkOrder({ ticket: "ACM-9410" });
    expect(d).toMatchObject({ shape: "parent", lead: null, planner: "planner-acm-9410", needsYou: 1, progress: { done: 1, total: 4 } });
    const asks = Object.fromEntries((d!.asks as Ask[]).map((a) => [a.ref, a]));
    expect(Object.keys(asks).sort()).toEqual(["ACM-9410:a1", "ACM-9413:a2", "ACM-9413:a3"]);
    expect(asks["ACM-9413:a3"]).toMatchObject({
      owner: "ACM-9413",
      id: "a3",
      kind: "deviation",
      text: "the invoice route also needs the reply-to header, outside the plan",
      status: "open",
      at: at("2026-12-01T15:30:00"),
      why: "MailRelay drops the reply-to that SendHub set by default.",
      recommendation: "add the header in this ticket.",
      after: "I add it and update the finish line.",
      answer: null,
    });
    expect(asks["ACM-9413:a2"]).toMatchObject({
      owner: "ACM-9413",
      kind: "question",
      text: "keep the SendHub fallback for one release?",
      status: "answered",
      answer: { at: at("2026-11-30T10:20:00"), text: "no fallback" },
    });
    expect(asks["ACM-9410:a1"]).toMatchObject({
      owner: "ACM-9410",
      kind: "decision",
      text: "split the project into four child tickets?",
      status: "answered",
      answer: { at: at("2026-11-28T11:00:00"), text: "yes, one child per route" },
    });
  });

  it("WO5: a parent: the children table and the planned files", async () => {
    const { getWorkOrder } = await data();
    const d = await getWorkOrder({ ticket: "ACM-9410" });
    expect((d!.children as Child[]).map(({ ticket, status, lead, dependsOn, held, needsYou }) => ({ ticket, status, lead, dependsOn, held, needsYou }))).toEqual([
      { ticket: "ACM-9411", status: "done", lead: "lead-acm-9411", dependsOn: [], held: null, needsYou: 0 },
      { ticket: "ACM-9412", status: "implementing", lead: "lead-acm-9412", dependsOn: [], held: null, needsYou: 0 },
      { ticket: "ACM-9413", status: "implementing", lead: "lead-acm-9413", dependsOn: [], held: null, needsYou: 1 },
      { ticket: "ACM-9414", status: "ready", lead: null, dependsOn: ["ACM-9412"], held: "waits for ACM-9412 (depends_on)", needsYou: 0 },
    ]);
    expect(d!.plannedFiles).toEqual([
      "services/mail-service/src/routes/base.ts",
      "services/mail-service/src/routes/signup.ts",
      "services/mail-service/src/routes/invoice.ts",
    ]);
    const dir = `${VAULT}/app-gama/Projetos/acm-9410-email-move-routes-to-mailrelay`;
    expect(d!.links).toMatchObject({ goal: obsidian(`${dir}/goal.md`), plan: obsidian(`${dir}/plan.md`) });
  });

  it("WO5: a parent: the Log lines of itself and its children, merged newest first", async () => {
    const { getWorkOrder } = await data();
    const log = (await getWorkOrder({ ticket: "ACM-9410" }))!.log as { at: Date; ticket: string; text: string }[];
    // 5 (ACM-9410) + 3 (ACM-9411) + 2 (ACM-9412) + 5 (ACM-9413) + 2 (ACM-9414).
    expect(log).toHaveLength(17);
    const times = log.map((l) => new Date(l.at).getTime());
    expect(times).toEqual([...times].sort((a, b) => b - a));
    expect(log[0]).toMatchObject({ ticket: "ACM-9413", text: "needs_you a3: reply-to header outside the plan" });
    expect(log.at(-1)).toMatchObject({ ticket: "ACM-9410", text: "planning: Planner started" });
    expect(new Set(log.map((l) => l.ticket))).toEqual(new Set(["ACM-9410", "ACM-9411", "ACM-9412", "ACM-9413", "ACM-9414"]));
  });

  it("WO5: a child names its parent and has only its own asks", async () => {
    const { getWorkOrder } = await data();
    const d = await getWorkOrder({ ticket: "ACM-9413" });
    expect(d).toMatchObject({ shape: "child", parent: "ACM-9410", lead: "lead-acm-9413", needsYou: 1, children: [] });
    expect((d!.asks as Ask[]).map((a) => a.ref).sort()).toEqual(["ACM-9413:a2", "ACM-9413:a3"]);
  });

  it("WO5: a v1 file opens read-only without a score; an unknown ticket and a CTO asks file are null", async () => {
    const { getWorkOrder } = await data();
    expect(await getWorkOrder({ ticket: "ACM-9480" })).toMatchObject({ shape: "single", readOnly: true, score: null, asks: [], children: [] });
    expect(await getWorkOrder({ ticket: "ACM-9499" })).toBeNull();
    expect(await getWorkOrder({ ticket: "CTO-app-gama" })).toBeNull();
  });
});

describe("WO6: reply to a work-order ask", () => {
  beforeEach(() => setHerdrRunner(hc(calls)));

  it("WO6: an ask of a running work order goes to its Lead terminal, found by name in hc ls; never to an address from the browser", async () => {
    const { sendWorkOrderReply } = await reply();
    // t499 is "lead-acm-9413-old", listed before t413 "lead-acm-9413": only the exact name counts.
    const input = { ref: "ACM-9413:a3", text: "  Add it in this ticket \n", headers: LOCAL, address: "t13t" };
    expect(await sendWorkOrderReply(input)).toEqual({ ok: true });
    expect(sends(calls)).toEqual([
      ["hc", "send", "t413", "Re: a3 · deviation · the invoice route also needs the reply-to header, outside the plan: Add it in this ticket"],
    ]);
    expect(calls.some((c) => c[1] === "ls")).toBe(true);
  });

  it("WO6: an ask of a work order still in planning (waiting_approval) goes to its Planner", async () => {
    const { sendWorkOrderReply } = await reply();
    const headers = new Headers({ "Tailscale-User-Login": "dev@example.com", host: "dashboard.example.ts.net" });
    expect(await sendWorkOrderReply({ ref: "ACM-9420:a1", text: "Keep it for one more release", headers })).toEqual({ ok: true });
    expect(sends(calls)).toEqual([
      ["hc", "send", "t420", "Re: a1 · decision · keep the old XLSX export next to the CSV, or drop it?: Keep it for one more release"],
    ]);
  });

  it("WO6: forbidden, empty and too long are refused before any hc call; 2000 characters is the limit", async () => {
    const { sendWorkOrderReply } = await reply();
    const other = { "Tailscale-User-Login": "someone@example.com", host: "127.0.0.1:4400" };
    expect(await sendWorkOrderReply({ ref: "ACM-9413:a3", text: "Yes", headers: other })).toEqual({ error: "forbidden" });
    expect(await sendWorkOrderReply({ ref: "ACM-9413:a3", text: " \n\t ", headers: LOCAL })).toEqual({ error: "empty" });
    expect(await sendWorkOrderReply({ ref: "ACM-9413:a3", text: "x".repeat(2001), headers: LOCAL })).toEqual({ error: "too_long" });
    expect(calls).toEqual([]);
    expect(await sendWorkOrderReply({ ref: "ACM-9413:a3", text: "x".repeat(2000), headers: LOCAL })).toEqual({ ok: true });
  });

  it("WO6: an answered ask, an unknown ref and a CTO ask are not_found, before any hc call", async () => {
    const { sendWorkOrderReply } = await reply();
    for (const ref of ["ACM-9413:a2", "ACM-9410:a1", "ACM-9413:a9", "ACM-9499:a1", "ACM-9413", "ACM-9413:0", "../ACM-9413:a3", "CTO-app-gama:a1"])
      expect(await sendWorkOrderReply({ ref, text: "Yes", headers: LOCAL })).toEqual({ error: "not_found" });
    expect(calls).toEqual([]);
  });

  it("WO6: a Lead with no live terminal of that name is refused without a send", async () => {
    setHerdrRunner(hc(calls, { drop: ["t413"] }));
    const { sendWorkOrderReply } = await reply();
    expect(await sendWorkOrderReply({ ref: "ACM-9413:a3", text: "Yes", headers: LOCAL })).toEqual({ error: "no_terminal" });
    expect(sends(calls)).toEqual([]);
  });

  it("WO6: a failing hc send returns hc_failed; a send never has flags", async () => {
    setHerdrRunner(hc(calls, { sendFails: true }));
    const { sendWorkOrderReply } = await reply();
    expect(await sendWorkOrderReply({ ref: "ACM-9413:a3", text: "--force", headers: LOCAL })).toEqual({ error: "hc_failed" });
    expect(sends(calls)).toHaveLength(1);
    expect(sends(calls)[0]).toHaveLength(4); // cmd, "send", address, message
  });
});

describe("WO6: Planner actions", () => {
  beforeEach(() => setHerdrRunner(hc(calls)));

  it("WO6: approve sends APPROVED to the Planner of a waiting_approval work order", async () => {
    const { sendPlannerAction } = await reply();
    expect(await sendPlannerAction({ ticket: "ACM-9420", action: "approve", headers: LOCAL })).toEqual({ ok: true });
    expect(sends(calls)).toEqual([["hc", "send", "t420", "APPROVED"]]);
  });

  it("WO6: stop sends STOP to the Planner during the veto window (planning, score >= 8, blast not red)", async () => {
    const { sendPlannerAction } = await reply();
    expect(await sendPlannerAction({ ticket: "ACM-9430", action: "stop", headers: LOCAL })).toEqual({ ok: true });
    expect(sends(calls)).toEqual([["hc", "send", "t430", "STOP"]]);
  });

  it("WO6: outside those states the action is not_allowed, without a send", async () => {
    const { sendPlannerAction } = await reply();
    for (const [ticket, action] of [
      ["ACM-9430", "approve"], // planning: nothing to approve yet
      ["ACM-9420", "stop"], // waiting_approval with score 6: no veto window
      ["ACM-9401", "approve"], // implementing
      ["ACM-9401", "stop"],
      ["ACM-9440", "stop"], // pr_open
      ["ACM-9480", "approve"], // v1, read-only
    ] as const)
      expect(await sendPlannerAction({ ticket, action, headers: LOCAL })).toEqual({ error: "not_allowed" });
    expect(sends(calls)).toEqual([]);
  });

  it("WO6: a planning work order with a score under 8 has no veto window: stop is not_allowed", async () => {
    const root = join(tmp, "low-score");
    cpSync(ROOT, root, { recursive: true });
    const file = join(root, "ACM-9430", "state.md");
    writeFileSync(file, readFileSync(file, "utf8").replace("score: 9", "score: 7").replace("bounded-impact 2:", "bounded-impact 0:"));
    process.env.JIDOKA_WORKFLOWS = root;
    const { sendPlannerAction } = await reply();
    expect(await sendPlannerAction({ ticket: "ACM-9430", action: "stop", headers: LOCAL })).toEqual({ error: "not_allowed" });
    expect(sends(calls)).toEqual([]);
  });

  it("WO6: forbidden before any hc call; unknown ticket not_found; a Planner with no live terminal no_terminal", async () => {
    const { sendPlannerAction } = await reply();
    const other = { "Tailscale-User-Login": "someone@example.com", host: "127.0.0.1:4400" };
    expect(await sendPlannerAction({ ticket: "ACM-9420", action: "approve", headers: other })).toEqual({ error: "forbidden" });
    expect(calls).toEqual([]);
    expect(await sendPlannerAction({ ticket: "ACM-9499", action: "approve", headers: LOCAL })).toEqual({ error: "not_found" });
    expect(await sendPlannerAction({ ticket: "CTO-app-gama", action: "approve", headers: LOCAL })).toEqual({ error: "not_found" });
    setHerdrRunner(hc(calls, { drop: ["t420"] }));
    expect(await sendPlannerAction({ ticket: "ACM-9420", action: "approve", headers: LOCAL })).toEqual({ error: "no_terminal" });
    expect(sends(calls)).toEqual([]);
  });
});

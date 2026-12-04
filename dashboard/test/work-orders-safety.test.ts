// WORK-ORDERS safety net: current behavior the Work orders change touches and keeps.
// - getOverview waiting counts and the per-CTO row (default root, fixtures/workflows).
// - getLog "you" filter: one row per waiting ticket (default root).
// - CTO asks next to work-order state files (root fixtures/work-orders/workflows): they still count in Overview and
//   in the "you" Log filter, and sendReply still sends them to the CTO. sendReply never answers a work-order ask
//   (that goes through the work-order reply, to the Lead or the Planner).
import { readFileSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { getLog, getOverview } from "../lib/data";
import { sendReply } from "../lib/reply";
import { setRunner as setHerdrRunner } from "../lib/sources/herdr";
import { setRunner as setGithubRunner } from "../lib/sources/github";
import { FIXTURES, NOW, ghRecorded, missing, type Run } from "./helpers";

const q = { cto: "all", days: 14, now: NOW };
const WO_ROOT = `${FIXTURES}work-orders/workflows`;
const saved = process.env.JIDOKA_WORKFLOWS;

type Row = { at: Date; text: string; ticket: string; ask?: string | null; ref?: string | null };

// A recorded hc: `ls` from fixtures/work-orders/herdr, `get` from fixtures/herdr (a terminal without a fixture has no
// labels), `send` resolves. Every call is pushed to `calls`.
function hc(calls: string[][]): Run {
  const read = (p: string) => readFileSync(FIXTURES + p, "utf8");
  return async (cmd, args) => {
    calls.push([cmd, ...args]);
    if (args[0] === "ls") return read("work-orders/herdr/ls.json");
    if (args[0] === "get") {
      try {
        return read(`herdr/get-${args[1]}.json`);
      } catch {
        return JSON.stringify({ address: args[1], labels: {}, status: null });
      }
    }
    if (args[0] === "read") return "";
    if (args[0] === "send") return "";
    throw new Error(`unexpected command: ${cmd} ${args.join(" ")}`);
  };
}
const sends = (calls: string[][]) => calls.filter((c) => c[1] === "send");

afterEach(() => {
  vi.unstubAllEnvs();
  setHerdrRunner(missing);
  if (saved === undefined) delete process.env.JIDOKA_WORKFLOWS;
  else process.env.JIDOKA_WORKFLOWS = saved;
});

describe("safety net: Overview waiting counts (default root)", () => {
  beforeEach(() => {
    setHerdrRunner(missing);
    setGithubRunner(ghRecorded());
  });

  it("waiting splits into plans (plan_ready) and blocked tickets; no asks file means no asks", async () => {
    const o = await getOverview(q);
    // ACM-9003 is plan_ready, ACM-9005 is blocked.
    expect(o).toMatchObject({ waiting: 2, waitingPlans: 1, waitingBlocked: 1, waitingAsks: 0 });
    expect(o.oldestWaiting).toEqual(new Date("2026-11-25T16:30:00-03:00"));
  });

  it("per CTO: live Leads skip done, queued and on_hold; queue and PR counts; needs-you tickets newest first", async () => {
    const o = await getOverview(q);
    const gama = o.byCto.find((r) => r.cto === "app-gama")!;
    // Leads: ACM-9002 (pr_open), ACM-9003 (plan_ready), ACM-9005 (blocked); ACM-9001 and ACM-9004 are done.
    expect(gama).toMatchObject({ waiting: 2, leads: 3, queue: 0, prs: 1, state: "waiting" });
    expect(gama.needsYou.map((n) => [n.ticket, n.status, n.text, n.ref])).toEqual([
      ["ACM-9003", "plan_ready", null, null],
      ["ACM-9005", "blocked", null, null],
    ]);
    const alfa = o.byCto.find((r) => r.cto === "app-alfa")!;
    // Leads: sc-20001 (monitoring), sc-20002 (pr_open); sc-20003 is queued, sc-20004 done.
    expect(alfa).toMatchObject({ waiting: 0, leads: 2, queue: 1, prs: 1, state: "working", needsYou: [] });
  });
});

describe("safety net: the 'you' Log filter (default root)", () => {
  beforeEach(() => setHerdrRunner(missing));

  it("a ticket that waits for you (plan_ready or blocked) is one row, its latest line, newest first", async () => {
    const you = (await getLog({ ...q, kind: "you" })) as Row[];
    expect(you.map((e) => [e.ticket, e.text])).toEqual([
      ["ACM-9003", "plan_ready: plan.md (2 decisions for Alex)"],
      ["ACM-9005", "blocked: waiting for staging credentials"],
    ]);
  });
});

describe("safety net: CTO asks next to work-order state files", () => {
  const LOCAL = { host: "127.0.0.1:4400" };
  let calls: string[][];

  beforeEach(() => {
    calls = [];
    process.env.JIDOKA_WORKFLOWS = WO_ROOT;
    vi.stubEnv("JIDOKA_DASHBOARD_OWNER", "dev@example.com");
    vi.stubEnv("JIDOKA_HC", "");
    setHerdrRunner(hc(calls));
    setGithubRunner(ghRecorded());
  });

  it("the open CTO ask counts in Overview and is in the needs-you list of its CTO with its ref", async () => {
    setHerdrRunner(missing);
    const o = await getOverview(q);
    expect(o.waitingAsks).toBe(1);
    const gama = o.byCto.find((r) => r.cto === "app-gama")!;
    expect(gama.needsYou).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          ticket: "CTO-app-gama",
          ref: "CTO-app-gama:a1",
          text: "deploy · approve the mail-service 0.0.40 release in CircleCI · https://app.circleci.com/pipelines/github/example-org/mail-service/40",
        }),
      ]),
    );
  });

  it("the 'you' Log filter keeps the open needs_you line of the CTO asks file", async () => {
    setHerdrRunner(missing);
    const you = (await getLog({ ...q, kind: "you" })) as Row[];
    expect(you.filter((e) => e.ticket === "CTO-app-gama").map((e) => [e.text, e.ask, e.ref])).toEqual([
      ["needs_you a1: approve the mail-service 0.0.40 release", "open", "CTO-app-gama:a1"],
    ]);
  });

  it("sendReply still sends a CTO ask to the CTO of its space", async () => {
    expect(await sendReply({ ref: "CTO-app-gama:a1", text: "Approved", headers: LOCAL })).toEqual({ ok: true });
    expect(sends(calls)).toEqual([["hc", "send", "t13t", "Re: a1 · deploy · approve the mail-service 0.0.40 release in CircleCI: Approved"]]);
  });

  it("sendReply never sends a work-order ask to the CTO", async () => {
    for (const ref of ["ACM-9413:a3", "ACM-9420:a1", "ACM-9413:0"])
      expect(await sendReply({ ref, text: "Approved", headers: LOCAL })).toEqual({ error: "not_found" });
    expect(sends(calls)).toEqual([]);
  });
});

// JIDOKA-ENXUTO P13 · the Costs page's numbers, after the move of getCosts from lib/data.ts (removed) to lib/costs.ts.
// Ported with the same numbers from usage.test.ts ("AC6: costs by agent, CTO, skill, model and ticket") and from
// data.test.ts ("AC3: cto filter keeps only that space", its cost part). The contract, renamed in P13 (RF16, RNF6):
// getCosts({ days, now }) -> { total, byAgent, bySpace, bySkill, byModel, byTicket, byDay }. A `bySpace` bucket is the
// name of a Herdr space: the basename of the most common repo of its state files ("" for a session outside every
// space); it was `byCto`. A byTicket row names its space in `space` (it was `cto`). The ?cto= filter is gone with the
// CTO pages: no control sets it. The name no longer comes from a live CTO terminal, so getCosts runs no hc at all.
// Fixtures: the default roots of vitest.config.ts (workflows, claude-home-a, claude-home-b).
import { afterEach, beforeEach, expect, it } from "vitest";
import { getCosts, getWeekly } from "../lib/costs";
import { setRunner as setHerdrRunner } from "../lib/sources/herdr";
import { NOW, type Run } from "./helpers";

type Bucket = { key: string; cost: number; tokens: number };
const bucket = (list: Bucket[], key: string) => list.find((b) => b.key === key)!;

// Every hc call is recorded; hc is missing, as on a machine without Herdr.
let calls: string[][] = [];
const recordMissing: Run = async (cmd, args) => {
  calls.push([cmd, ...args]);
  throw Object.assign(new Error(`spawn ${cmd} ENOENT`), { code: "ENOENT" });
};
beforeEach(() => {
  calls = [];
  setHerdrRunner(recordMissing);
});
afterEach(() => setHerdrRunner(recordMissing));

// Prices (US$ per MTok, input/output/cache read): opus 4/20/0.2, sonnet 2/10/0.1, haiku 0.1/0.5/0.01, fable 8/40/0.2.
it("AC6: costs by agent, space, skill, model and ticket over the period", async () => {
  const c = await getCosts({ days: 14, now: NOW });

  // msg_G (2026-10-01) is outside 14 days.
  expect(c.total.cost).toBeCloseTo(0.162, 9);
  expect(c.total.tokens).toBe(205615); // in + out + cache read + cache writes

  expect(bucket(c.byTicket, "ACM-9001")).toMatchObject({ tokens: 94515 });
  expect(bucket(c.byTicket, "ACM-9001").cost).toBeCloseTo(0.135, 9);

  expect(bucket(c.byAgent, "lead").cost).toBeCloseTo(0.116, 9);
  expect(bucket(c.byAgent, "opus-xhigh-tdd-expert").cost).toBeCloseTo(0.019, 9);
  // A session of the old coordinator (`<command-name>/jidoka`) that ran before the cutover keeps its own row.
  expect(bucket(c.byAgent, "cto").cost).toBeCloseTo(0.015, 9);
  expect(bucket(c.byAgent, "other").cost).toBeCloseTo(0.012, 9);

  expect(bucket(c.bySpace, "app-gama").cost).toBeCloseTo(0.135, 9);
  // That session has no ticket: its cwd is the repo of the app-alfa state.md files.
  expect(bucket(c.bySpace, "app-alfa").cost).toBeCloseTo(0.015, 9);

  expect(bucket(c.bySkill, "orchestrated-development").cost).toBeCloseTo(0.066, 9);
  expect(bucket(c.byModel, "claude-opus-5-5").cost).toBeCloseTo(0.116, 9);
  expect(bucket(c.byModel, "<synthetic>")).toMatchObject({ cost: 0, tokens: 15 });

  // 90 days reach msg_G: 1,000,000 opus input tokens = US$ 4.
  expect((await getCosts({ days: 90, now: NOW })).total.cost).toBeCloseTo(4.162, 9);
});

it("AC6: the 14 days of the period, oldest first, and their costs add up to the total", async () => {
  const c = await getCosts({ days: 14, now: NOW });
  expect(c.byDay).toHaveLength(14);
  expect(c.byDay[0].date).toBe("2026-11-18");
  expect(c.byDay.at(-1)!.date).toBe("2026-12-01");
  expect(c.byDay.reduce((n: number, d: { cost: number }) => n + d.cost, 0)).toBeCloseTo(c.total.cost, 9);
});

it("AC6: the spaces add up to the total; a session outside every space is the \"\" bucket", async () => {
  const c = await getCosts({ days: 14, now: NOW });
  expect(c.bySpace.map((b: Bucket) => b.key)).toEqual(["app-gama", "app-alfa", ""]);
  expect(bucket(c.bySpace, "").cost).toBeCloseTo(0.012, 9);
  expect(c.bySpace.reduce((n: number, b: Bucket) => n + b.cost, 0)).toBeCloseTo(c.total.cost, 9);
});

it("RNF6: the old filter and names are gone: no byCto, and a cto in the query changes nothing", async () => {
  const c = await getCosts({ days: 14, now: NOW });
  expect(c).not.toHaveProperty("byCto");
  const odd = await getCosts({ days: 14, now: NOW, cto: "app-gama" } as { days: number; now: Date });
  expect(odd.total.cost).toBeCloseTo(c.total.cost, 9);
});

it("AC6: a ticket row names its space and its Lead's share", async () => {
  const t = bucket((await getCosts({ days: 14, now: NOW })).byTicket, "ACM-9001") as Bucket & { space: string | null; leadCost: number };
  expect(t.space).toBe("app-gama");
  expect(t).not.toHaveProperty("cto");
  expect(t.leadCost).toBeCloseTo(0.116, 9);
});

it("RF16: getCosts reads no terminal: zero hc calls", async () => {
  await getCosts({ days: 14, now: NOW });
  await getCosts({ days: 90, now: NOW });
  expect(calls).toEqual([]);
});

it("weekly: the two weeks of every agent add up to the 14 days, and a project keeps only its rows", async () => {
  const sum = (w: Awaited<ReturnType<typeof getWeekly>>) => w.agents.reduce((n, a) => n + a.current + a.previous, 0);
  const all = await getWeekly({ now: NOW });
  expect(sum(all)).toBeCloseTo(0.162, 9);
  expect(all.projects).toEqual(["app-alfa", "app-gama"]);
  expect(sum(await getWeekly({ now: NOW, project: "app-gama" }))).toBeCloseTo(0.135, 9);
  // The Lead of ACM-9001 ran in one of the two weeks.
  const lead = all.agents.find((a) => a.key === "lead")!;
  expect(lead.currentTickets + lead.previousTickets).toBeGreaterThan(0);
});

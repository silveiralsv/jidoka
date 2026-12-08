// JIDOKA-ENXUTO CLIENT-FILTER · RF1: the Custos page by client.
// - lib/sources/usage.ts: every UsageRow says its account: `account: string`, the name of its Claude home folder without
//   the leading dot (the name listAccounts gives), set where the transcripts are listed. A subagent's row is the account
//   of its home too.
// - lib/costs.ts: getCosts({ days, now, client? }). An account: only the usage of that account's home. null (no
//   client): nothing matches (totals zero, empty lists, every day zero). "all" or missing: as today.
// ("all" or missing as today, and the `since` guard of the cheap read, are in client-filter-safety.test.ts: they hold
// already.)
// Fixtures: the default roots of vitest.config.ts. claude-home-a holds the app-gama ACM-9001 Lead session and its
// subagent (US$ 0.135, 94,515 tokens in 14 days); claude-home-b the app-alfa CTO session (0.015) and the misc session
// (0.012 in 14 days, plus msg_G, US$ 4, 2026-10-01, only in 90 days).
import { beforeAll, describe, expect, it } from "vitest";
import { setRunner as setHerdrRunner } from "../lib/sources/herdr";
import { NOW, missing } from "./helpers";

beforeAll(() => setHerdrRunner(missing));

type Bucket = { key: string; cost: number; tokens: number };
type Costs = {
  total: { cost: number; tokens: number };
  byAgent: Bucket[];
  bySpace: Bucket[];
  bySkill: Bucket[];
  byModel: Bucket[];
  byTicket: Bucket[];
  byDay: { date: string; cost: number; tokens: number }[];
};
const costs = async (o: { days: number; client?: string | null }) =>
  ((await import("../lib/costs")).getCosts as unknown as (o: { days: number; now: Date; client?: string | null }) => Promise<Costs>)({ ...o, now: NOW });
const keys = (list: Bucket[]) => list.map((b) => b.key);

describe("RF1: every usage row names its account", () => {
  it("RF1: rows of claude-home-a are claude-home-a, rows of claude-home-b are claude-home-b, the subagent's included", async () => {
    const { readUsage } = await import("../lib/sources/usage");
    const rows = (await readUsage()) as (Awaited<ReturnType<typeof readUsage>>[number] & { account?: string })[];
    const byModel = (model: string) => rows.filter((r) => r.model === model).map((r) => r.account);
    expect(byModel("claude-sonnet-5-5")).toEqual(["claude-home-a"]); // the subagent of the ACM-9001 Lead
    expect(byModel("claude-haiku-5-5")).toEqual(["claude-home-b"]); // the app-alfa session
    expect(byModel("claude-fable-5-2")).toEqual(["claude-home-b"]); // the misc session
    expect(rows.filter((r) => r.ticket === "ACM-9001").every((r) => r.account === "claude-home-a")).toBe(true);
  });

  it("RF1: the account names of the rows are exactly the names listAccounts gives", async () => {
    const { readUsage } = await import("../lib/sources/usage");
    const { listAccounts } = await import("../lib/accounts");
    const rows = (await readUsage()) as { account?: string }[];
    expect([...new Set(rows.map((r) => r.account))].sort()).toEqual((await listAccounts()).map((a) => a.name));
  });
});

describe("RF1: getCosts by client", () => {
  it("RF1: one account gives exactly its home's share", async () => {
    const a = await costs({ days: 14, client: "claude-home-a" });
    expect(a.total.cost).toBeCloseTo(0.135, 9);
    expect(a.total.tokens).toBe(94515);
    expect(keys(a.byTicket)).toEqual(["ACM-9001"]);
    expect(keys(a.bySpace)).toEqual(["app-gama"]);
    expect(keys(a.byAgent).sort()).toEqual(["lead", "opus-xhigh-tdd-expert"]);

    const b = await costs({ days: 14, client: "claude-home-b" });
    expect(b.total.cost).toBeCloseTo(0.027, 9);
    expect(b.total.tokens).toBe(205615 - 94515);
    expect(b.byTicket).toEqual([]);
    expect(keys(b.bySpace)).toEqual(["app-alfa", ""]);
    expect(keys(b.byAgent)).toEqual(["cto", "other"]);
  });

  it("RF1: the two shares add up to the unfiltered total, in cost, tokens and every day", async () => {
    const all = await costs({ days: 14 });
    const a = await costs({ days: 14, client: "claude-home-a" });
    const b = await costs({ days: 14, client: "claude-home-b" });
    expect(a.total.cost + b.total.cost).toBeCloseTo(all.total.cost, 9);
    expect(a.total.tokens + b.total.tokens).toBe(all.total.tokens);
    all.byDay.forEach((d, i) => {
      expect(a.byDay[i].date).toBe(d.date);
      expect(a.byDay[i].cost + b.byDay[i].cost).toBeCloseTo(d.cost, 9);
      expect(a.byDay[i].tokens + b.byDay[i].tokens).toBe(d.tokens);
    });
  });

  it("RF1: the period still applies: 90 days of claude-home-b reach msg_G (US$ 4)", async () => {
    expect((await costs({ days: 90, client: "claude-home-b" })).total.cost).toBeCloseTo(4.027, 9);
    expect((await costs({ days: 90, client: "claude-home-a" })).total.cost).toBeCloseTo(0.135, 9);
  });

  it("RF1: null (no client) matches nothing: zero totals, empty lists, every day zero", async () => {
    const c = await costs({ days: 14, client: null });
    expect(c.total).toEqual({ cost: 0, tokens: 0 });
    for (const list of [c.byAgent, c.bySpace, c.bySkill, c.byModel, c.byTicket]) expect(list).toEqual([]);
    expect(c.byDay).toHaveLength(14);
    expect(c.byDay.every((d) => d.cost === 0 && d.tokens === 0)).toBe(true);
  });

  it("RF1: an account without usage matches nothing", async () => {
    const c = await costs({ days: 14, client: "claude-acme" });
    expect(c.total).toEqual({ cost: 0, tokens: 0 });
    expect(c.byTicket).toEqual([]);
  });
});

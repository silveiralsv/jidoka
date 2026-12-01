import { beforeAll, describe, expect, it } from "vitest";
import { getCosts, getCtos, getLog, getOverview, getPlans, getPrs } from "../lib/data";
import { setRunner as setHerdrRunner } from "../lib/sources/herdr";
import { setRunner as setGithubRunner } from "../lib/sources/github";
import { NOW, SP_AFFINITY, SP_OLYMPUS, ghRecorded, missing } from "./helpers";

// No hc: CTOs are the spaces of the state.md files, named by their most common repo.
beforeAll(() => {
  setHerdrRunner(missing);
  setGithubRunner(ghRecorded());
});

const counts = (o: { autoIntake: number; stopped: number; delivered: number; waiting: number }) => ({
  autoIntake: o.autoIntake,
  stopped: o.stopped,
  delivered: o.delivered,
  waiting: o.waiting,
});

describe("overview", () => {
  it("AC1: overview counts auto-intake, stopped, delivered and per-day series", async () => {
    const o = await getOverview({ cto: "all", days: 14, now: NOW });

    // auto-intake: APO-9001, APO-9002, sc-20004 (APO-9004 is before the period; sc-20003 has no plan yet).
    // stopped: APO-9003 (gate 4 said no), APO-9005, sc-20001; sc-20002 is a child of an approved parent.
    // delivered: APO-9001, sc-20004 (APO-9004 is done before the period). waiting: APO-9003, APO-9005.
    expect(counts(o)).toEqual({ autoIntake: 3, stopped: 3, delivered: 2, waiting: 2 });

    expect(o.series).toHaveLength(14);
    expect(o.series[0].date).toBe("2026-11-18");
    expect(o.series.at(-1)!.date).toBe("2026-12-01");
    const days = o.series
      .filter((d: { auto: number; stopped: number }) => d.auto || d.stopped)
      .map(({ date, auto, stopped }: { date: string; auto: number; stopped: number }) => ({ date, auto, stopped }));
    expect(days).toEqual([
      { date: "2026-11-19", auto: 1, stopped: 0 },
      { date: "2026-11-25", auto: 0, stopped: 1 },
      { date: "2026-11-26", auto: 0, stopped: 1 },
      { date: "2026-11-28", auto: 1, stopped: 0 },
      { date: "2026-11-30", auto: 1, stopped: 0 },
      { date: "2026-12-01", auto: 0, stopped: 1 },
    ]);

    expect(o.cost).toBeCloseTo(0.162, 9);

    expect(o.byCto).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ cto: "olympus", autoIntake: 2, stopped: 2, delivered: 1, waiting: 2 }),
        expect.objectContaining({ cto: "affinity-platform", autoIntake: 1, stopped: 1, delivered: 1, waiting: 0 }),
      ]),
    );

    const month = await getOverview({ cto: "all", days: 30, now: NOW });
    expect(month.series).toHaveLength(30);
    expect(month.series[0].date).toBe("2026-11-02");
  });
});

describe("cto filter", () => {
  it("AC3: CTOs come from the state.md spaces, named by repo when hc is missing", async () => {
    const ctos = await getCtos();
    const named = ctos.map(({ name, space }: { name: string; space: string }) => ({ name, space }));
    expect(named.sort((a: { name: string }, b: { name: string }) => a.name.localeCompare(b.name))).toEqual([
      { name: "affinity-platform", space: SP_AFFINITY },
      { name: "olympus", space: SP_OLYMPUS },
    ]);
  });

  it("AC3: cto filter keeps only that space", async () => {
    const q = { cto: "olympus", days: 14, now: NOW };
    const [o, log, plans, costs, prs] = await Promise.all([getOverview(q), getLog(q), getPlans(q), getCosts(q), getPrs(q)]);

    expect(counts(o)).toEqual({ autoIntake: 2, stopped: 2, delivered: 1, waiting: 2 });
    expect(o.series.reduce((n: number, d: { auto: number }) => n + d.auto, 0)).toBe(2);

    expect(log).toHaveLength(17);
    expect(log.every((e: { cto: string }) => e.cto === "olympus")).toBe(true);

    expect(plans.plans.map((p: { ticket: string }) => p.ticket).sort()).toEqual(["APO-9001", "APO-9003"]);

    expect(costs.total.cost).toBeCloseTo(0.135, 9);
    expect(prs.prs.map((p: { number: number }) => p.number)).toEqual([7001]);

    const other = { cto: "affinity-platform", days: 14, now: NOW };
    expect(counts(await getOverview(other))).toEqual({ autoIntake: 1, stopped: 1, delivered: 1, waiting: 0 });
    expect((await getCosts(other)).total.cost).toBeCloseTo(0.015, 9);
    expect(await getLog(other)).toHaveLength(11);
  });
});

describe("log", () => {
  it("AC8: log merged newest first, text filter", async () => {
    const log = await getLog({ cto: "all", days: 14, now: NOW });

    // 28 timed lines in the period; APO-9004 is before it and "- see blocked.md" has no time.
    expect(log).toHaveLength(28);
    const times = log.map((e: { at: Date | string }) => new Date(e.at).getTime());
    expect(times).toEqual([...times].sort((a, b) => b - a));
    expect(log[0]).toMatchObject({ ticket: "sc-20003", cto: "affinity-platform", text: "queued by the CTO (auto-intake watch)" });
    expect(log[1]).toMatchObject({ ticket: "APO-9003", cto: "olympus", text: "plan_ready: plan.md (2 decisions for Lucas)" });
    expect(log.some((e: { ticket: string }) => e.ticket === "APO-9004")).toBe(false);

    // The filter ignores case.
    const approved = await getLog({ cto: "all", days: 14, now: NOW, q: "AUTO-APPROVED" });
    expect(approved.map((e: { ticket: string }) => e.ticket).sort()).toEqual(["APO-9001", "APO-9002", "sc-20004"]);
    expect(approved.length).toBeLessThan(log.length);
  });
});

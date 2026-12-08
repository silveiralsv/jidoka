// JIDOKA-FLUXO "planejar vários" · the pure module lib/plan-many.ts (no Node built-in, no server import: the selection
// component on Notificações imports it). Contracts (plan.md):
// - `type Pick = { key: string; account: string; kind: "assigned" | "notification"; joins: string | null }`, key
//   `assigned:<account>:<tracker>:<identifier>` or `notification:<account>:<id>`.
// - `summary(picks)` -> `{ total, plans, joins, parent, accounts }`: plans = picks with no `joins`, joins = picks with
//   one; parent = the one parent every join shares, else null (null too with no join); accounts sorted, unique.
// - `allState(keys, selected)` -> "none" | "some" | "all" (the select-all of an account's assigned block).
// - `prune(selected, present)` -> a new Set of the selected keys still on the page; the input is not changed.
// - `runMany(picks, planOne, onStep)`: planOne(pick) strictly in the given order, never two at once. A thrown planOne
//   is a failure with error "failed"; a result `{ error }` a failure with that code; anything else is done. onStep gets
//   `{ index, total, done, failed, running }` before each pick (index = picks finished so far, 0-based; running = the
//   pick's key) and once after the last (index = total, running = null); each step is a snapshot (a later step does
//   not change an earlier one). Returns `{ done: string[], failed: { key, error }[] }`.
import { describe, expect, it, vi } from "vitest";

type Pick = { key: string; account: string; kind: "assigned" | "notification"; joins: string | null };
type Step = { index: number; total: number; done: string[]; failed: { key: string; error: string }[]; running: string | null };
type Mod = {
  summary: (picks: Pick[]) => { total: number; plans: number; joins: number; parent: string | null; accounts: string[] };
  allState: (keys: string[], selected: Set<string>) => "none" | "some" | "all";
  prune: (selected: Set<string>, present: string[]) => Set<string>;
  runMany: (
    picks: Pick[],
    planOne: (pick: Pick) => Promise<unknown>,
    onStep: (step: Step) => void,
  ) => Promise<{ done: string[]; failed: { key: string; error: string }[] }>;
};
const mod = async () => (await import("../lib/plan-many")) as unknown as Mod;

const assigned = (account: string, id: string, joins: string | null = null): Pick => ({ key: `assigned:${account}:linear:${id}`, account, kind: "assigned", joins });
const note = (account: string, id: string): Pick => ({ key: `notification:${account}:${id}`, account, kind: "notification", joins: null });

const N461 = note("claude-acme", "n-461");
const A452 = assigned("claude-acme", "ACM-452");
const A453 = assigned("claude-acme", "ACM-453", "ACM-414");
const A455 = assigned("claude-acme", "ACM-455");
const B95 = assigned("claude-beta", "BET-95");
const B96 = assigned("claude-beta", "BET-96", "BET-90");

// A promise the test settles by hand.
function deferred<T>() {
  let resolve!: (v: T) => void;
  let reject!: (e: unknown) => void;
  const promise = new Promise<T>((res, rej) => ((resolve = res), (reject = rej)));
  return { promise, resolve, reject };
}
const flush = () => new Promise((r) => setTimeout(r, 0));

describe("summary: the bar's counts", () => {
  it("the design's case: 3 picks, 2 get a plan, 1 joins ACM-414, one account", async () => {
    expect((await mod()).summary([N461, A452, A453])).toEqual({ total: 3, plans: 2, joins: 1, parent: "ACM-414", accounts: ["claude-acme"] });
  });

  it("no join: parent null", async () => {
    expect((await mod()).summary([A452, A455])).toEqual({ total: 2, plans: 2, joins: 0, parent: null, accounts: ["claude-acme"] });
  });

  it("joins of two different parents: parent null, joins counts both", async () => {
    expect((await mod()).summary([A453, B96])).toMatchObject({ total: 2, plans: 0, joins: 2, parent: null });
  });

  it("every join shares one parent: that parent", async () => {
    const other = assigned("claude-acme", "ACM-454", "ACM-414");
    expect((await mod()).summary([A453, other, A452])).toMatchObject({ joins: 2, parent: "ACM-414" });
  });

  it("accounts: sorted and unique, whatever the pick order", async () => {
    expect((await mod()).summary([B95, A452, B96, N461]).accounts).toEqual(["claude-acme", "claude-beta"]);
  });

  it("no pick: all zero, parent null, no account", async () => {
    expect((await mod()).summary([])).toEqual({ total: 0, plans: 0, joins: 0, parent: null, accounts: [] });
  });
});

describe("allState: the select-all of an account's assigned block", () => {
  const keys = [A452.key, A453.key, A455.key];

  it("none selected: none", async () => {
    expect((await mod()).allState(keys, new Set())).toBe("none");
  });

  it("some selected (the design's 2 of 3): some", async () => {
    expect((await mod()).allState(keys, new Set([A452.key, A453.key]))).toBe("some");
  });

  it("all selected: all, even with keys of other blocks selected too", async () => {
    expect((await mod()).allState(keys, new Set([...keys, N461.key, B95.key]))).toBe("all");
  });

  it("only keys of other blocks selected: none", async () => {
    expect((await mod()).allState(keys, new Set([N461.key, B95.key]))).toBe("none");
  });

  it("an empty block: none", async () => {
    expect((await mod()).allState([], new Set([A452.key]))).toBe("none");
  });
});

describe("prune: a row that left the list leaves the selection", () => {
  it("keeps only the selected keys still present", async () => {
    const selected = new Set([N461.key, A452.key, A453.key]);
    expect([...(await mod()).prune(selected, [A452.key, A455.key, A453.key])].sort()).toEqual([A452.key, A453.key].sort());
  });

  it("returns a new Set and leaves the input as it was", async () => {
    const selected = new Set([N461.key, A452.key]);
    const out = (await mod()).prune(selected, [A452.key]);
    expect(out).not.toBe(selected);
    expect([...selected]).toEqual([N461.key, A452.key]);
  });

  it("nothing present: empty", async () => {
    expect((await mod()).prune(new Set([A452.key]), []).size).toBe(0);
  });
});

describe("runMany: one at a time, top to bottom", () => {
  it("strict order and never two at once: the next planOne starts only after the previous one settles", async () => {
    const { runMany } = await mod();
    const gates = [deferred<unknown>(), deferred<unknown>(), deferred<unknown>()];
    let active = 0;
    let most = 0;
    const planOne = vi.fn(async (p: Pick) => {
      active++;
      most = Math.max(most, active);
      const i = planOne.mock.calls.length - 1;
      try {
        return await gates[i].promise;
      } finally {
        active--;
        void p;
      }
    });
    const run = runMany([N461, A452, A453], planOne, () => {});

    await flush();
    expect(planOne.mock.calls.map(([p]) => p.key)).toEqual([N461.key]);
    gates[0].resolve({ ok: true, id: "ACM-461", address: "t50" });
    await flush();
    expect(planOne.mock.calls.map(([p]) => p.key)).toEqual([N461.key, A452.key]);
    gates[1].reject(new Error("socket hang up"));
    await flush();
    expect(planOne.mock.calls.map(([p]) => p.key)).toEqual([N461.key, A452.key, A453.key]);
    gates[2].resolve({ ok: true, id: "ACM-453", joined: "ACM-414" });

    expect(await run).toEqual({ done: [N461.key, A453.key], failed: [{ key: A452.key, error: "failed" }] });
    expect(most).toBe(1);
  });

  it("a thrown planOne is a failure with error \"failed\"; a { error } result a failure with that code; the run goes on", async () => {
    const { runMany } = await mod();
    const answers: Record<string, () => Promise<unknown>> = {
      [N461.key]: async () => ({ error: "not_found" }),
      [A452.key]: async () => {
        throw new Error("Linear: timeout");
      },
      [A453.key]: async () => ({ ok: true, id: "ACM-453", joined: "ACM-414" }),
      [B95.key]: async () => ({ error: "unknown_repo" }),
    };
    const out = await runMany([N461, A452, A453, B95], (p) => answers[p.key](), () => {});
    expect(out).toEqual({
      done: [A453.key],
      failed: [
        { key: N461.key, error: "not_found" },
        { key: A452.key, error: "failed" },
        { key: B95.key, error: "unknown_repo" },
      ],
    });
  });

  it("onStep: before each pick and once after the last, each a snapshot", async () => {
    const { runMany } = await mod();
    const steps: Step[] = [];
    const planOne = async (p: Pick) => (p.key === A452.key ? { error: "exists" } : { ok: true, id: p.key, address: "t1" });
    await runMany([N461, A452, A453], planOne, (s) => steps.push(s));
    expect(steps).toEqual([
      { index: 0, total: 3, done: [], failed: [], running: N461.key },
      { index: 1, total: 3, done: [N461.key], failed: [], running: A452.key },
      { index: 2, total: 3, done: [N461.key], failed: [{ key: A452.key, error: "exists" }], running: A453.key },
      { index: 3, total: 3, done: [N461.key, A453.key], failed: [{ key: A452.key, error: "exists" }], running: null },
    ]);
  });

  it("onStep is called before planOne of that pick starts", async () => {
    const { runMany } = await mod();
    const log: string[] = [];
    await runMany(
      [A452, A455],
      async (p) => {
        log.push(`plan ${p.key}`);
        return { ok: true };
      },
      (s) => log.push(`step ${s.running}`),
    );
    expect(log).toEqual([`step ${A452.key}`, `plan ${A452.key}`, `step ${A455.key}`, `plan ${A455.key}`, "step null"]);
  });

  it("each pick goes to planOne as it is (its own account and kind)", async () => {
    const { runMany } = await mod();
    const planOne = vi.fn(async (p: Pick) => (void p, { ok: true }));
    await runMany([N461, B95], planOne, () => {});
    expect(planOne.mock.calls.map(([p]) => p)).toEqual([N461, B95]);
  });

  it("a retry runs only the failed picks, in their order", async () => {
    const { runMany } = await mod();
    const picks = [N461, A452, A453, A455];
    const first = await runMany(picks, async (p) => (p === A452 || p === A455 ? { error: "hc_failed" } : { ok: true }), () => {});
    const failed = new Set(first.failed.map((f) => f.key));
    const planOne = vi.fn(async (p: Pick) => (void p, { ok: true }));
    const again = await runMany(picks.filter((p) => failed.has(p.key)), planOne, () => {});
    expect(planOne.mock.calls.map(([p]) => p.key)).toEqual([A452.key, A455.key]);
    expect(again).toEqual({ done: [A452.key, A455.key], failed: [] });
  });

  it("no pick: no planOne call, nothing done or failed", async () => {
    const { runMany } = await mod();
    const planOne = vi.fn();
    expect(await runMany([], planOne, () => {})).toEqual({ done: [], failed: [] });
    expect(planOne).not.toHaveBeenCalled();
  });
});

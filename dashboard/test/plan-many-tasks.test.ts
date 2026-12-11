// JIDOKA-TASKS B4 · AC11 (RF9): "Planejar vários" on the Tasks screen, the pure part (lib/plan-many.ts).
// - `Pick.kind` gains "task"; a task's key is `task:<id>`. The run calls planTaskAction({ id }) for it (wiring:
//   tasks-screens.test.ts).
// - runMany: a result `{ needs: "repo", options: string[] }` (planTask asks which repo) is neither done nor failed: it
//   is its own outcome, `asked: { key, options }[]`, next to `done` and `failed`, and the run goes on with the next
//   pick. `options` is the result's string options, in their order ([] when it has none). Each step snapshot carries
//   `asked` too, and its `index` counts the asked picks with the finished ones.
// - So that every result and step without a question reads exactly as before (plan-many.test.ts), `asked` is left
//   out of the result and of a step while it is empty.
import { describe, expect, it, vi } from "vitest";

type Pick = { key: string; account: string; kind: "notification" | "task" | "assigned"; joins: string | null };
type Asked = { key: string; options: string[] };
type Step = { index: number; total: number; done: string[]; failed: { key: string; error: string }[]; asked?: Asked[]; running: string | null };
type Mod = {
  runMany: (picks: Pick[], planOne: (p: Pick) => Promise<unknown>, onStep: (s: Step) => void) => Promise<{ done: string[]; failed: { key: string; error: string }[]; asked?: Asked[] }>;
};
const mod = async () => (await import("../lib/plan-many")) as unknown as Mod;

const task = (id: string, joins: string | null = null): Pick => ({ key: `task:${id}`, account: "", kind: "task", joins });
const T452 = task("ACM-452");
const T455 = task("ACM-455");
const S2231 = task("sc-2231");
const OPTIONS = ["/Users/dev/www/app-alfa", "/Users/dev/www/app-beta"];

describe("AC11: runMany with task picks and the repo question", () => {
  it("AC11: a needs-repo result is asked, not done and not failed; the run goes on with the next pick", async () => {
    const { runMany } = await mod();
    const planOne = vi.fn(async (p: Pick) => (p === T455 ? { needs: "repo", options: OPTIONS } : p === S2231 ? { error: "hc_failed" } : { ok: true, id: "ACM-452", address: "t50" }));
    const out = await runMany([T452, T455, S2231], planOne, () => {});
    expect(planOne.mock.calls.map(([p]) => p.key)).toEqual([T452.key, T455.key, S2231.key]);
    expect(out).toEqual({
      done: [T452.key],
      failed: [{ key: S2231.key, error: "hc_failed" }],
      asked: [{ key: T455.key, options: OPTIONS }],
    });
  });

  it("AC11: each step carries the asked picks, and its index counts them", async () => {
    const { runMany } = await mod();
    const steps: Step[] = [];
    await runMany([T455, T452], async (p) => (p === T455 ? { needs: "repo", options: OPTIONS } : { ok: true }), (s) => steps.push(s));
    expect(steps).toEqual([
      { index: 0, total: 2, done: [], failed: [], running: T455.key },
      { index: 1, total: 2, done: [], failed: [], asked: [{ key: T455.key, options: OPTIONS }], running: T452.key },
      { index: 2, total: 2, done: [T452.key], failed: [], asked: [{ key: T455.key, options: OPTIONS }], running: null },
    ]);
  });

  it("the steps are snapshots: a later question does not change an earlier step", async () => {
    const { runMany } = await mod();
    const steps: Step[] = [];
    await runMany([T452, T455, S2231], async () => ({ needs: "repo", options: [] }), (s) => steps.push(s));
    expect(steps.map((s) => (s.asked ?? []).length)).toEqual([0, 1, 2, 3]);
  });

  it("options: the result's strings in their order; none or not a list gives []", async () => {
    const { runMany } = await mod();
    const answers: Record<string, unknown> = {
      [T452.key]: { needs: "repo", options: ["/Users/dev/www/app-gama", 7, "/Users/dev/www/app-alfa"] },
      [T455.key]: { needs: "repo" },
      [S2231.key]: { needs: "repo", options: "app-alfa" },
    };
    const out = await runMany([T452, T455, S2231], async (p) => answers[p.key], () => {});
    expect(out.asked).toEqual([
      { key: T452.key, options: ["/Users/dev/www/app-gama", "/Users/dev/www/app-alfa"] },
      { key: T455.key, options: [] },
      { key: S2231.key, options: [] },
    ]);
  });

  it("a result with an error is a failure even when it also says needs", async () => {
    const { runMany } = await mod();
    const out = await runMany([T452], async () => ({ error: "not_found", needs: "repo", options: OPTIONS }), () => {});
    expect(out).toEqual({ done: [], failed: [{ key: T452.key, error: "not_found" }] });
  });

  it("no question in the run: `asked` is left out of the result and of every step (the old shape)", async () => {
    const { runMany } = await mod();
    const steps: Step[] = [];
    const out = await runMany([T452, T455], async () => ({ ok: true }), (s) => steps.push(s));
    expect("asked" in out).toBe(false);
    expect(steps.some((s) => "asked" in s)).toBe(false);
  });

  it("a retry of the asked pick with its repo: planOne gets the same pick and the run marks it done", async () => {
    const { runMany } = await mod();
    const first = await runMany([T455], async () => ({ needs: "repo", options: OPTIONS }), () => {});
    const again = await runMany(
      (first.asked ?? []).map((a) => [T452, T455, S2231].find((p) => p.key === a.key)!),
      async () => ({ ok: true, id: "ACM-455", address: "t51" }),
      () => {},
    );
    expect(again).toEqual({ done: [T455.key], failed: [] });
  });
});

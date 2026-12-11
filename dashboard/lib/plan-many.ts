// "Planejar vários" on Tasks and Notificações: the selected rows, the bar's counts and the run that plans them one at a
// time. Pure: the selection component (components/plan-many.tsx) imports it, so no Node built-in and no server module.

// One row that can be planned. `key`: `task:<id>` or `notification:<account>:<id>` (`assigned:...`: the former assigned
// block). `joins`: the parent the row joins instead of getting a plan of its own.
export type Pick = { key: string; account: string; kind: "assigned" | "notification" | "task"; joins: string | null };
// A pick whose plan asked which repo (planTask's `{ needs: "repo", options }`): the user picks one of `options`.
export type Asked = { key: string; options: string[] };
export type Step = { index: number; total: number; done: string[]; failed: { key: string; error: string }[]; asked?: Asked[]; running: string | null };

// The bar's text: how many get a plan, how many join a parent (the parent when they all share one), on which accounts.
export function summary(picks: Pick[]) {
  const parents = [...new Set(picks.flatMap((p) => (p.joins ? [p.joins] : [])))];
  const joins = picks.filter((p) => p.joins).length;
  return { total: picks.length, plans: picks.length - joins, joins, parent: parents.length === 1 ? parents[0] : null, accounts: [...new Set(picks.map((p) => p.account))].sort() };
}

// The select-all of an account's assigned block.
export function allState(keys: string[], selected: Set<string>): "none" | "some" | "all" {
  const n = keys.filter((k) => selected.has(k)).length;
  return n === 0 ? "none" : n === keys.length ? "all" : "some";
}

// A row that left the list leaves the selection.
export function prune(selected: Set<string>, present: string[]): Set<string> {
  const here = new Set(present);
  return new Set([...selected].filter((k) => here.has(k)));
}

// Plans the picks strictly one after the other, in their order. A thrown planOne is a failure "failed"; a result with an
// `error` a failure with that code; `{ needs: "repo", options }` is asked; anything else is done. onStep gets a snapshot
// before each pick and after the last. `asked` is left out of a step and of the result while it is empty.
export async function runMany<P extends Pick>(picks: P[], planOne: (pick: P) => Promise<unknown>, onStep: (step: Step) => void) {
  const done: string[] = [];
  const failed: { key: string; error: string }[] = [];
  const asked: Asked[] = [];
  const more = () => (asked.length ? { asked: asked.map((a) => ({ ...a, options: [...a.options] })) } : {});
  const step = (running: string | null) =>
    onStep({ index: done.length + failed.length + asked.length, total: picks.length, done: [...done], failed: [...failed], ...more(), running });
  for (const pick of picks) {
    step(pick.key);
    try {
      const r = await planOne(pick);
      if (r && typeof r === "object" && "error" in r) failed.push({ key: pick.key, error: String(r.error) });
      else if (r && typeof r === "object" && "needs" in r && r.needs === "repo") {
        const options = "options" in r && Array.isArray(r.options) ? r.options.filter((o): o is string => typeof o === "string") : [];
        asked.push({ key: pick.key, options });
      } else done.push(pick.key);
    } catch {
      failed.push({ key: pick.key, error: "failed" });
    }
  }
  step(null);
  return { done, failed, ...more() };
}

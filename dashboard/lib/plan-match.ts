// The plan of a ticket that has a project: a plan record (`kind: plan`, registered from outside jidoka) whose ticket is
// the ticket's parent issue or story, else its Linear project (P-<PROJECT>), else its Shortcut epic. Two folders with
// one ticket: the stateByTicket rule. Pure.
import { projectTicket } from "./plan-link";
import { stateByTicket, type State } from "./sources/states";

// Linear: the parent issue's identifier and the project name. Shortcut: `sc-<parent_story_id>` and `sc-epic-<epic_id>`.
export type PlanRef = { parent?: string | null; project?: string | null; epic?: string | null };

const idsOf = (ref: PlanRef) => [ref.parent, ref.project && projectTicket(ref.project), ref.epic].filter((t): t is string => !!t);
const plansOf = (states: State[]) => stateByTicket(states.filter((s) => s.kind === "plan"));

// The plan id the ticket would have, matched or not: its parent issue, else P-<PROJECT>, else its epic; null for none.
export const planIdOf = (ref: PlanRef): string | null => idsOf(ref)[0] ?? null;

// The first OPEN plan record in planIdOf's order; a closed one does not match.
export function findPlan(ref: PlanRef, states: State[]): State | null {
  const plans = plansOf(states);
  for (const id of idsOf(ref)) {
    const s = plans.get(id);
    if (s && !s.closed) return s;
  }
  return null;
}

// The plan a new ticket joins: the open record's id; else, when no record exists for any of its ids, the id it would
// have (the scheduler holds it until the plan is registered); null (a Planner of its own) for no project, or a project
// whose plan record is closed.
export function planOf(ref: PlanRef, states: State[]): string | null {
  const open = findPlan(ref, states);
  if (open) return open.ticket;
  const plans = plansOf(states);
  return idsOf(ref).some((id) => plans.has(id)) ? null : planIdOf(ref);
}

// The work order a new ticket joins instead of getting a plan of its own (RF3): a parent work order that is not finished
// (statusOf done: done, cancelled), whose ticket is the ticket's parent issue or story, else its Linear project
// (P-<PROJECT>), else its Shortcut epic. Two folders with one ticket: the stateByTicket rule. Pure.
import { projectTicket } from "./plan-link";
import { stateByTicket, type State } from "./sources/states";
import { statusOf } from "./status";

// Linear: the parent issue's identifier and the project name. Shortcut: `sc-<parent_story_id>` and `sc-epic-<epic_id>`.
export type ParentRef = { parent?: string | null; project?: string | null; epic?: string | null };

export function findParent(ticket: ParentRef, states: State[]): State | null {
  const byTicket = stateByTicket(states);
  for (const t of [ticket.parent, ticket.project && projectTicket(ticket.project), ticket.epic]) {
    const s = t ? byTicket.get(t) : undefined;
    if (s?.kind === "work_order" && s.shape === "parent" && statusOf(s.status) !== "done") return s;
  }
  return null;
}

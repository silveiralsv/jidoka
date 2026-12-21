// Board lifecycle · runner/board.ts: the board step of a scheduler pass. The board always wins (a ticket the board
// finished, closed or gave away ends its work order; one moved back pauses it), and, for a board with `moveBoard`,
// jidoka moves the ticket forward as the work advances, each step once. Everything here is a fake: the state files are
// in memory, the tracker records its `move` calls, `updateState` records its changes.
import { beforeEach, describe, expect, it } from "vitest";
import type { Column } from "../lib/board-columns";
import type { Board } from "../lib/boards";
import type { State } from "../lib/sources/states";
import { stamp, type StateChange } from "../lib/state-write";
import type { Task } from "../lib/tasks";
import { boardPass, forget, stepOf, type BoardDeps, type Found } from "../runner/board";
import { planRecord, wo } from "./runner-fixtures";

const W = "/Users/dev/claude-workflows";
const NOW = new Date("2026-12-10T12:00:00-03:00");
const ON = new Date("2026-12-05T09:00:00-03:00"); // when the board's `moveBoard` was turned on
const PR = "https://github.com/example-org/app-alfa/pull/7";

const COLUMNS: Column[] = [
  { ref: "c-backlog", name: "Backlog", type: "backlog" },
  { ref: "c-todo", name: "Todo", type: "todo" },
  { ref: "c-progress", name: "In Progress", type: "started" },
  { ref: "c-review", name: "In Review", type: "started" },
  { ref: "c-test", name: "Ready To Test", type: "started" },
  { ref: "c-done", name: "Done", type: "done" },
  { ref: "c-canceled", name: "Canceled", type: "canceled" },
];
const typeOf = (column: string) => COLUMNS.find((c) => c.name === column)!.type;

// A ticket as the tracker has it now. `listed: false`: the task list did not get it from the tracker (the trackers
// return only the user's open tickets), so its task has no column and no source. `missing`: the tracker does not find it.
type Card = { id: string; column: string; mine?: boolean; listed?: boolean; missing?: boolean };

function world(o: { states: State[]; cards?: Card[]; moveBoard?: Date; columns?: Board["columns"]; down?: string[]; dryRun?: boolean; now?: Date; moveError?: Error; lookupError?: Error; noToken?: boolean }) {
  const cards = o.cards ?? [];
  const updates: { file: string; change: StateChange }[] = [];
  const moves: { ref: string; column: string }[] = [];
  const lookups: string[][] = [];
  const asked: { board: string; ticket: string }[] = [];
  const log: string[] = [];
  const tracker = {
    lookup: async (ids: string[]): Promise<Found[]> => {
      lookups.push(ids);
      if (o.lookupError) throw o.lookupError;
      return cards
        .filter((c) => ids.includes(c.id) && !c.missing)
        .map((c) => ({ ref: `i-${c.id}`, identifier: c.id, team: "ACM", column: c.column, type: typeOf(c.column), mine: c.mine ?? true }));
    },
    columns: async () => COLUMNS,
    move: async (ref: string, column: string) => {
      moves.push({ ref, column });
      if (o.moveError) throw o.moveError;
    },
  };
  const tasks = o.states.map((s) => {
    const card = cards.find((c) => c.id === s.ticket);
    const listed = card && card.listed !== false && !card.missing;
    return { id: s.ticket, workOrder: s.folder, board: "acme", source: listed ? "linear:acme" : null, column: listed ? { name: card.column, type: typeOf(card.column), order: 0 } : null } as unknown as Task;
  });
  const board = { id: "acme", name: "Acme", accounts: ["claude-acme"], ...(o.moveBoard ? { moveBoard: o.moveBoard } : {}), ...(o.columns ? { columns: o.columns } : {}) } as unknown as Board;
  const deps: BoardDeps = {
    workflows: W,
    now: o.now ?? NOW,
    dryRun: o.dryRun,
    readStates: async () => o.states,
    listBoards: async () => [board],
    listTasks: async () => ({ tasks, errors: (o.down ?? []).map((b) => ({ board: b })) }),
    tracker: async (b, ticket) => {
      asked.push({ board: b, ticket });
      return o.noToken ? null : tracker;
    },
    updateState: async (file, change) => {
      updates.push({ file, change });
    },
    log: (line) => log.push(line),
  };
  return { deps, updates, moves, lookups, asked, log };
}

// A work order the tracker already showed as the user's (`board_mine: yes`), so a pass writes only what a test is about.
const mine = (ticket: string, o: Partial<State> = {}) => wo(ticket, { status: "running", boardMine: true, boardMoved: [], ...o });
const file = (folder: string) => `${W}/${folder}/state.md`;
const nothing = (w: ReturnType<typeof world>, r: { actions: unknown[]; errors: string[] }) => {
  expect(r).toEqual({ actions: [], errors: [] });
  expect(w.updates).toEqual([]);
  expect(w.moves).toEqual([]);
};

beforeEach(() => forget());

describe("stepOf: the step a work order's status asks of the board", () => {
  it("start while it executes, review with a pull request open or merging, merged when done with a pull request", () => {
    for (const status of ["running", "implementing", "testing", "verifying", "publishing"]) expect(stepOf(wo("ACM-1", { status })), status).toBe("start");
    for (const status of ["pr_open", "monitoring", "merging"]) expect(stepOf(wo("ACM-1", { status, pr: PR })), status).toBe("review");
    expect(stepOf(wo("ACM-1", { status: "done", pr: PR }))).toBe("merged");
  });

  it("none while it plans, waits in the queue, is stopped or closed, or is done without a pull request", () => {
    for (const status of ["", "planning", "waiting_approval", "approved", "ready", "blocked", "failed", "on_hold", "cancelled", "closed", "done"]) expect(stepOf(wo("ACM-1", { status })), status).toBeNull();
    expect(stepOf(wo("ACM-1", { status: "blocked", pr: PR }))).toBeNull();
    expect(stepOf(wo("ACM-1", { status: "cancelled", pr: PR }))).toBeNull();
  });
});

describe("the board wins: it closes a work order", () => {
  it("a ticket on a done column ends its work order as done", async () => {
    const w = world({ states: [mine("ACM-1")], cards: [{ id: "ACM-1", column: "Done" }] });
    const r = await boardPass(w.deps);
    expect(r).toEqual({ actions: [{ type: "board_close", ticket: "ACM-1", status: "done", why: "done", column: "Done" }], errors: [] });
    expect(w.updates).toEqual([{ file: file("ACM-1"), change: { fields: { status: "done" }, log: "done: the board moved the ticket to Done" } }]);
    expect(w.moves).toEqual([]);
    expect(w.log).toEqual(["applied board_close ACM-1 done"]);
  });

  it("a ticket the board canceled ends its work order as cancelled", async () => {
    const w = world({ states: [mine("ACM-1", { status: "pr_open", pr: PR })], cards: [{ id: "ACM-1", column: "Canceled", listed: false }] });
    const r = await boardPass(w.deps);
    expect(r.actions).toEqual([{ type: "board_close", ticket: "ACM-1", status: "cancelled", why: "canceled", column: "Canceled" }]);
    expect(w.updates).toEqual([{ file: file("ACM-1"), change: { fields: { status: "cancelled" }, log: "cancelled: the board closed the ticket (Canceled)" } }]);
  });

  it("a ticket given to another person, that was the user's while the work order lived, ends it as cancelled (reassigned)", async () => {
    const w = world({ states: [mine("ACM-1")], cards: [{ id: "ACM-1", column: "In Progress", mine: false, listed: false }] });
    const r = await boardPass(w.deps);
    expect(r.actions).toEqual([{ type: "board_close", ticket: "ACM-1", status: "cancelled", why: "reassigned", column: "In Progress" }]);
    expect(w.updates).toEqual([{ file: file("ACM-1"), change: { fields: { status: "cancelled" }, log: "cancelled: the ticket is assigned to another person" } }]);
  });

  it("a ticket of another person WITHOUT `board_mine` (planned from its link) is left alone", async () => {
    const w = world({ states: [mine("ACM-1", { boardMine: false })], cards: [{ id: "ACM-1", column: "In Progress", mine: false, listed: false }], moveBoard: ON });
    nothing(w, await boardPass(w.deps));
    expect(w.lookups).toEqual([["ACM-1"]]);
  });

  it("the state file is the one of the work order's folder, not of its ticket", async () => {
    const w = world({ states: [mine("ACM-1", { folder: "ACM-1-v2" })], cards: [{ id: "ACM-1", column: "Done" }] });
    await boardPass(w.deps);
    expect(w.updates.map((u) => u.file)).toEqual([file("ACM-1-v2")]);
  });

  it("an ended work order is not closed again, and a plan record is never looked at", async () => {
    const w = world({
      states: [mine("ACM-1", { status: "done" }), mine("ACM-2", { status: "cancelled" }), planRecord("ACM-3")],
      cards: [{ id: "ACM-1", column: "Done" }, { id: "ACM-2", column: "Canceled", listed: false }, { id: "ACM-3", column: "Done" }],
      moveBoard: ON,
    });
    nothing(w, await boardPass(w.deps));
    expect(w.lookups).toEqual([]);
  });
});

describe("a ticket the tracker cannot answer for", () => {
  it("a ticket the tracker does not find: no action, and it is not asked again on the next pass; forget() asks again", async () => {
    const w = world({ states: [mine("ACM-1")], cards: [{ id: "ACM-1", column: "Todo", missing: true }] });
    nothing(w, await boardPass(w.deps));
    expect(w.lookups).toEqual([["ACM-1"]]);
    nothing(w, await boardPass(w.deps));
    expect(w.lookups).toHaveLength(1);
    forget();
    nothing(w, await boardPass(w.deps));
    expect(w.lookups).toHaveLength(2);
  });

  it("it is asked again 15 minutes later, not before", async () => {
    const pass = (minutes: number) => boardPass({ ...w.deps, now: new Date(NOW.getTime() + minutes * 60_000) });
    const w = world({ states: [mine("ACM-1")], cards: [{ id: "ACM-1", column: "Todo", missing: true }] });
    await pass(0);
    await pass(14);
    expect(w.lookups).toHaveLength(1);
    await pass(15);
    expect(w.lookups).toHaveLength(2);
  });

  it("a board whose tracker failed in the task list is untouched: no lookup, no change", async () => {
    const w = world({ states: [mine("ACM-1"), mine("ACM-2", { boardMine: false })], cards: [{ id: "ACM-1", column: "Done" }, { id: "ACM-2", column: "Todo" }], moveBoard: ON, down: ["acme"] });
    nothing(w, await boardPass(w.deps));
    expect(w.asked).toEqual([]);
    expect(w.lookups).toEqual([]);
  });

  it("a lookup that throws: one error line for the board (its first line only), nothing changed", async () => {
    const w = world({ states: [mine("ACM-1")], cards: [{ id: "ACM-1", column: "Done" }], lookupError: new Error("Linear: HTTP 500\nat somewhere") });
    const r = await boardPass(w.deps);
    expect(r).toEqual({ actions: [], errors: ["board acme: Linear: HTTP 500"] });
    expect(w.updates).toEqual([]);
    expect(w.log).toEqual(["error board acme: Linear: HTTP 500"]);
  });

  it("a board with no token for the tracker: nothing", async () => {
    const w = world({ states: [mine("ACM-1")], cards: [{ id: "ACM-1", column: "Done" }], noToken: true });
    nothing(w, await boardPass(w.deps));
    expect(w.lookups).toEqual([]);
  });

  it("a work order with no task (its board is unknown): nothing, no request", async () => {
    const w = world({ states: [mine("ACM-1")], cards: [{ id: "ACM-1", column: "Done" }] });
    nothing(w, await boardPass({ ...w.deps, listTasks: async () => ({ tasks: [], errors: [] }) }));
    expect(w.asked).toEqual([]);
  });

  it("one lookup per tracker of the board: `sc-<n>` tickets go to Shortcut, the others to Linear", async () => {
    const w = world({ states: [mine("ACM-1"), mine("ACM-2"), mine("sc-12")], cards: [{ id: "ACM-1", column: "Done" }, { id: "ACM-2", column: "Done" }, { id: "sc-12", column: "Done" }] });
    const r = await boardPass(w.deps);
    expect(w.lookups).toEqual([["ACM-1", "ACM-2"], ["sc-12"]]);
    expect(w.asked).toEqual([{ board: "acme", ticket: "ACM-1" }, { board: "acme", ticket: "sc-12" }]);
    expect(r.actions.map((a) => a.ticket)).toEqual(["ACM-1", "ACM-2", "sc-12"]);
  });
});

describe("jidoka moves the board, only with `moveBoard`", () => {
  it("moveBoard off: never a move, and no request for a ticket that is in its place", async () => {
    const w = world({
      states: [mine("ACM-1"), mine("ACM-2", { status: "pr_open", pr: PR }), mine("ACM-3", { status: "done", pr: PR, updatedAt: NOW })],
      cards: [{ id: "ACM-1", column: "Todo" }, { id: "ACM-2", column: "In Progress" }, { id: "ACM-3", column: "In Review" }],
    });
    nothing(w, await boardPass(w.deps));
    expect(w.lookups).toEqual([]);
  });

  it("a Lead at work on a ticket in Todo: the ticket moves to In Progress, and the step start is recorded", async () => {
    const w = world({ states: [mine("ACM-1")], cards: [{ id: "ACM-1", column: "Todo" }], moveBoard: ON });
    const r = await boardPass(w.deps);
    expect(r).toEqual({ actions: [{ type: "board_move", ticket: "ACM-1", step: "start", from: "Todo", to: "In Progress" }], errors: [] });
    expect(w.moves).toEqual([{ ref: "i-ACM-1", column: "c-progress" }]);
    expect(w.updates).toEqual([{ file: file("ACM-1"), change: { fields: { board_moved: "start" }, log: "board: Todo -> In Progress", keepUpdated: true } }]);
    expect(w.log).toEqual(["applied board_move ACM-1 Todo -> In Progress"]);
  });

  it("a pull request open on a ticket in In Progress: it moves to In Review, and start and review are recorded", async () => {
    const w = world({ states: [mine("ACM-1", { status: "pr_open", pr: PR, boardMoved: ["start"] })], cards: [{ id: "ACM-1", column: "In Progress" }], moveBoard: ON });
    const r = await boardPass(w.deps);
    expect(r.actions).toEqual([{ type: "board_move", ticket: "ACM-1", step: "review", from: "In Progress", to: "In Review" }]);
    expect(w.moves).toEqual([{ ref: "i-ACM-1", column: "c-review" }]);
    expect(w.updates).toEqual([{ file: file("ACM-1"), change: { fields: { board_moved: "start,review" }, log: "board: In Progress -> In Review", keepUpdated: true } }]);
  });

  it("a pull request open with no step recorded yet: one move to In Review records start too", async () => {
    const w = world({ states: [mine("ACM-1", { status: "pr_open", pr: PR })], cards: [{ id: "ACM-1", column: "Todo" }], moveBoard: ON });
    await boardPass(w.deps);
    expect(w.moves).toEqual([{ ref: "i-ACM-1", column: "c-review" }]);
    expect(w.updates[0].change.fields).toEqual({ board_moved: "start,review" });
  });

  it("done with a pull request, after the board was turned on: the ticket moves to the column after review", async () => {
    const w = world({
      states: [mine("ACM-1", { status: "done", pr: PR, boardMoved: ["start", "review"], updatedAt: new Date(ON.getTime() + 60_000) })],
      cards: [{ id: "ACM-1", column: "In Review" }],
      moveBoard: ON,
    });
    const r = await boardPass(w.deps);
    expect(r.actions).toEqual([{ type: "board_move", ticket: "ACM-1", step: "merged", from: "In Review", to: "Ready To Test" }]);
    expect(w.moves).toEqual([{ ref: "i-ACM-1", column: "c-test" }]);
    expect(w.updates).toEqual([{ file: file("ACM-1"), change: { fields: { board_moved: "start,review,merged" }, log: "board: In Review -> Ready To Test", keepUpdated: true } }]);
  });

  it("done with a pull request BEFORE the board was turned on, or done without a pull request: nothing, no request", async () => {
    const w = world({
      states: [mine("ACM-1", { status: "done", pr: PR, updatedAt: new Date(ON.getTime() - 60_000) }), mine("ACM-2", { status: "done", updatedAt: NOW }), mine("ACM-3", { status: "done", pr: PR, updatedAt: null })],
      cards: [{ id: "ACM-1", column: "In Review" }, { id: "ACM-2", column: "In Review" }, { id: "ACM-3", column: "In Review" }],
      moveBoard: ON,
    });
    nothing(w, await boardPass(w.deps));
    expect(w.lookups).toEqual([]);
  });

  it("a column the board names for the team (settings `columns`) wins over the default", async () => {
    const w = world({ states: [mine("ACM-1", { status: "done", pr: PR, updatedAt: NOW })], cards: [{ id: "ACM-1", column: "In Review" }], moveBoard: ON, columns: { ACM: { merged: "done" } } });
    const r = await boardPass(w.deps);
    expect(r.actions).toEqual([{ type: "board_move", ticket: "ACM-1", step: "merged", from: "In Review", to: "Done" }]);
    expect(w.moves).toEqual([{ ref: "i-ACM-1", column: "c-done" }]);
  });

  it("a ticket already at its column, or past it: board_at, the step is recorded and nothing moves", async () => {
    const w = world({ states: [mine("ACM-1"), mine("ACM-2")], cards: [{ id: "ACM-1", column: "In Progress" }, { id: "ACM-2", column: "In Review" }], moveBoard: ON });
    const r = await boardPass(w.deps);
    expect(r).toEqual({
      actions: [
        { type: "board_at", ticket: "ACM-1", step: "start", column: "In Progress" },
        { type: "board_at", ticket: "ACM-2", step: "start", column: "In Review" },
      ],
      errors: [],
    });
    expect(w.moves).toEqual([]);
    expect(w.updates).toEqual([
      { file: file("ACM-1"), change: { fields: { board_moved: "start" }, keepUpdated: true } },
      { file: file("ACM-2"), change: { fields: { board_moved: "start" }, keepUpdated: true } },
    ]);
  });

  it("a ticket that is not the user's now is never moved", async () => {
    const w = world({ states: [mine("ACM-1", { boardMine: false })], cards: [{ id: "ACM-1", column: "Todo", mine: false }], moveBoard: ON });
    const r = await boardPass(w.deps);
    expect(r.actions).toEqual([]);
    expect(w.moves).toEqual([]);
  });

  it("a move that throws: an error line `board_move <ticket>: <first line>`, and no state change", async () => {
    const w = world({ states: [mine("ACM-1")], cards: [{ id: "ACM-1", column: "Todo" }], moveBoard: ON, moveError: new Error("Linear: the ticket did not move\n  at move") });
    const r = await boardPass(w.deps);
    expect(r.errors).toEqual(["board_move ACM-1: Linear: the ticket did not move"]);
    expect(w.moves).toHaveLength(1);
    expect(w.updates).toEqual([]);
    expect(w.log).toEqual(["error board_move ACM-1: Linear: the ticket did not move"]);
  });

  it("a failed move does not stop the other tickets of the pass", async () => {
    const w = world({ states: [mine("ACM-1"), mine("ACM-2")], cards: [{ id: "ACM-1", column: "Todo" }, { id: "ACM-2", column: "Done" }], moveBoard: ON, moveError: new Error("boom") });
    const r = await boardPass(w.deps);
    expect(r.errors).toEqual(["board_move ACM-1: boom"]);
    expect(w.updates).toEqual([{ file: file("ACM-2"), change: { fields: { status: "done" }, log: "done: the board moved the ticket to Done" } }]);
  });
});

describe("each step once: a person who moves the ticket is never undone", () => {
  it("a step already taken is not taken again, even when the column is behind it", async () => {
    const w = world({
      states: [mine("ACM-1", { status: "pr_open", pr: PR, boardMoved: ["start", "review"] }), mine("ACM-2", { status: "done", pr: PR, boardMoved: ["start", "review", "merged"], updatedAt: NOW })],
      cards: [{ id: "ACM-1", column: "In Progress" }, { id: "ACM-2", column: "In Review" }],
      moveBoard: ON,
    });
    nothing(w, await boardPass(w.deps));
    expect(w.lookups).toEqual([]);
  });

  for (const column of ["Todo", "Backlog"])
    it(`a live work order whose ticket a person moved back to ${column}: board_pause, the state gets \`paused\`, no move`, async () => {
      const w = world({ states: [mine("ACM-1", { boardMoved: ["start"] })], cards: [{ id: "ACM-1", column }], moveBoard: ON });
      const r = await boardPass(w.deps);
      expect(r).toEqual({ actions: [{ type: "board_pause", ticket: "ACM-1", column }], errors: [] });
      expect(w.moves).toEqual([]);
      expect(w.updates).toEqual([{ file: file("ACM-1"), change: { fields: { paused: stamp(NOW) }, log: `paused: the board moved the ticket back to ${column}`, keepUpdated: true } }]);
    });

  it("the pause needs no `moveBoard`: the board wins on every board", async () => {
    const w = world({ states: [mine("ACM-1", { status: "pr_open", pr: PR, boardMoved: ["start", "review"] })], cards: [{ id: "ACM-1", column: "Todo" }] });
    expect((await boardPass(w.deps)).actions).toEqual([{ type: "board_pause", ticket: "ACM-1", column: "Todo" }]);
  });

  it("no pause for a work order already paused, for one jidoka never moved, or for one that asks no step", async () => {
    const w = world({
      states: [mine("ACM-1", { boardMoved: ["start"], paused: new Date("2026-12-09T10:00:00-03:00") }), mine("ACM-2"), mine("ACM-3", { status: "blocked", boardMoved: ["start"] })],
      cards: [{ id: "ACM-1", column: "Todo" }, { id: "ACM-2", column: "Todo" }, { id: "ACM-3", column: "Todo" }],
    });
    nothing(w, await boardPass(w.deps));
  });
});

describe("a dry run", () => {
  it("returns the actions it would take, writes nothing and moves nothing", async () => {
    const w = world({
      states: [mine("ACM-1"), mine("ACM-2"), mine("ACM-3", { boardMoved: ["start"] }), mine("ACM-4"), mine("ACM-5", { boardMine: false })],
      cards: [{ id: "ACM-1", column: "Todo" }, { id: "ACM-2", column: "Done" }, { id: "ACM-3", column: "Backlog" }, { id: "ACM-4", column: "In Review" }, { id: "ACM-5", column: "In Progress" }],
      moveBoard: ON,
      dryRun: true,
    });
    const r = await boardPass(w.deps);
    expect(r).toEqual({
      actions: [
        { type: "board_move", ticket: "ACM-1", step: "start", from: "Todo", to: "In Progress" },
        { type: "board_close", ticket: "ACM-2", status: "done", why: "done", column: "Done" },
        { type: "board_pause", ticket: "ACM-3", column: "Backlog" },
        { type: "board_at", ticket: "ACM-4", step: "start", column: "In Review" },
        { type: "board_at", ticket: "ACM-5", step: "start", column: "In Progress" },
      ],
      errors: [],
    });
    expect(w.updates).toEqual([]);
    expect(w.moves).toEqual([]);
    expect(w.log).toEqual([]);
  });
});

describe("`board_mine`: the ticket was the user's while the work order lived", () => {
  it("the first time the task list shows the ticket of a live work order, `board_mine: yes` is written", async () => {
    const w = world({ states: [wo("ACM-1", { status: "planning" })], cards: [{ id: "ACM-1", column: "Todo" }] });
    expect(await boardPass(w.deps)).toEqual({ actions: [], errors: [] });
    expect(w.updates).toEqual([{ file: file("ACM-1"), change: { fields: { board_mine: "yes" }, keepUpdated: true } }]);
  });

  it("it is written on a board whose tracker answered, with or without `moveBoard`, before the move of the same pass", async () => {
    const w = world({ states: [wo("ACM-1", { status: "running" })], cards: [{ id: "ACM-1", column: "Todo" }], moveBoard: ON });
    await boardPass(w.deps);
    expect(w.updates.map((u) => u.change.fields)).toEqual([{ board_mine: "yes" }, { board_moved: "start" }]);
  });

  it("not written again, not for an ended work order, not for a ticket the tracker did not return, and not in a dry run", async () => {
    const states = [mine("ACM-1", { status: "planning" }), wo("ACM-2", { status: "done" }), wo("ACM-3", { status: "cancelled" }), wo("ACM-4", { status: "planning" })];
    const cards: Card[] = [{ id: "ACM-1", column: "Todo" }, { id: "ACM-2", column: "In Review" }, { id: "ACM-3", column: "Todo" }, { id: "ACM-4", column: "Todo", listed: false }];
    const w = world({ states, cards });
    await boardPass(w.deps);
    expect(w.updates).toEqual([]);

    const dry = world({ states: [wo("ACM-5", { status: "planning" })], cards: [{ id: "ACM-5", column: "Todo" }], dryRun: true });
    await boardPass(dry.deps);
    expect(dry.updates).toEqual([]);
  });

  it("not written for a board whose tracker failed", async () => {
    const w = world({ states: [wo("ACM-1", { status: "planning" })], cards: [{ id: "ACM-1", column: "Todo" }], down: ["acme"] });
    await boardPass(w.deps);
    expect(w.updates).toEqual([]);
  });
});

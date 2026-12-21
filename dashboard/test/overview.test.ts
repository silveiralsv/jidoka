// lib/overview.ts (pure): the numbers of the Overview page and of `pnpm jidoka status`, from the task list alone.
// `summarize(tasks, boards)`: per board, its open tickets by column, its work orders by stage, its queue and places.
// `donePerDay(tasks, now, days)`: the tickets each board finished per local day. `boardEvents(log, now)`: what the
// scheduler did on the boards today, from its log's text.
import { describe, expect, it } from "vitest";
import { boardEvents, donePerDay, summarize } from "../lib/overview";
import { stageOf, type Mark } from "../lib/stage";
import type { Task } from "../lib/tasks";

const COLUMNS = { Backlog: ["backlog", 0], Todo: ["todo", 1000], "In Progress": ["started", 2000], "In Review": ["started", 2001], Done: ["done", 3000] } as const;
// A task of a board: on a column (null: a work order no tracker has), with the raw status of its work order (null: none).
function task(id: string, column: keyof typeof COLUMNS | null, raw: string | null = null, o: { board?: string; marks?: Mark[]; need?: boolean; status?: string; updatedAt?: Date } = {}): Task {
  const c = column ? { name: column, type: COLUMNS[column][0], order: COLUMNS[column][1] } : null;
  const jidoka = raw === null ? null : stageOf(raw);
  return {
    id,
    board: o.board ?? "acme",
    status: o.status ?? (column === "Done" ? "done" : "todo"),
    column: c,
    jidoka: jidoka && { ...jidoka, marks: [...jidoka.marks, ...(o.marks ?? [])] },
    need: o.need ? { reason: "blocked" } : null,
    updatedAt: o.updatedAt ?? null,
  } as unknown as Task;
}
const BOARDS = [
  { id: "acme", name: "Acme", maxParallel: 4 },
  { id: "beta", name: "Beta", maxParallel: 2 },
];

describe("summarize", () => {
  const TASKS = [
    task("ACM-1", "Backlog"),
    task("ACM-2", "Todo"),
    task("ACM-3", "Todo", "planning"),
    task("ACM-4", "Todo", "waiting_approval", { need: true }),
    task("ACM-5", "Todo", "ready"),
    task("ACM-6", "Todo", "ready", { marks: ["paused"] }),
    task("ACM-7", "In Progress", "running"),
    task("ACM-8", "In Progress", "blocked", { need: true }),
    task("ACM-9", "In Progress", "running", { marks: ["paused"] }),
    task("ACM-10", "In Review", "pr_open"),
    task("ACM-11", "In Review", "merging"),
    task("ACM-12", "In Review", "on_hold"),
    task("ACM-13", "In Review", "done"), // delivered, the board has not closed it
    task("ACM-14", "Todo", "cancelled"),
    task("ACM-15", "Todo", ""), // a work order not started
    task("ACM-16", null, "implementing", { status: "in_progress" }), // no ticket in a tracker
    task("ACM-17", "Done", "done"),
    task("ACM-18", "Done"),
    task("BET-1", "In Progress", "running", { board: "beta" }),
  ];

  it("one summary per board, in the boards' order, with its id and name", () => {
    expect(summarize(TASKS, BOARDS).map((b) => [b.id, b.name])).toEqual([
      ["acme", "Acme"],
      ["beta", "Beta"],
    ]);
    expect(summarize(TASKS, [])).toEqual([]);
  });

  it("open: the board's tickets that are not done; columns: in board order with their count, done columns left out", () => {
    const [acme, beta] = summarize(TASKS, BOARDS);
    expect(acme.open).toBe(16);
    expect(acme.columns).toEqual([
      { name: "Backlog", type: "backlog", count: 1 },
      { name: "Todo", type: "todo", count: 7 },
      { name: "In Progress", type: "started", count: 3 },
      { name: "In Review", type: "started", count: 4 },
    ]);
    expect(beta).toMatchObject({ open: 1, columns: [{ name: "In Progress", type: "started", count: 1 }] });
  });

  it("stages: the live work orders of open tickets by stage, the queued ones apart", () => {
    const [acme] = summarize(TASKS, BOARDS);
    // plan ACM-3; review ACM-4; execute ACM-7, 8, 9, 12 (on hold, no pull request), 16; pr ACM-10; merge ACM-11.
    expect(acme.stages).toEqual({ plan: 1, review: 1, execute: 5, pr: 1, merge: 1 });
    expect(acme.inQueue).toBe(1); // ACM-5; ACM-6 is queued but paused
  });

  it("places: the work orders at work (execute, pr, merge; not queued, paused or waiting for another) of the board's maxParallel", () => {
    const [acme, beta] = summarize(TASKS, BOARDS);
    expect(acme.places).toEqual({ used: 5, max: 4 }); // ACM-7, 8, 10, 11, 16
    expect(beta.places).toEqual({ used: 1, max: 2 });
  });

  it("needs, delivered and without", () => {
    const [acme, beta] = summarize(TASKS, BOARDS);
    expect(acme.needs).toBe(2); // ACM-4, ACM-8
    expect(acme.delivered).toBe(1); // ACM-13
    expect(acme.without).toBe(4); // ACM-1, ACM-2 (no work order), ACM-14 (closed), ACM-15 (not started)
    expect(beta).toMatchObject({ needs: 0, delivered: 0, without: 0, inQueue: 0 });
  });

  it("a board with no task: zeros", () => {
    expect(summarize([], [BOARDS[0]])).toEqual([
      { id: "acme", name: "Acme", open: 0, columns: [], stages: { plan: 0, review: 0, execute: 0, pr: 0, merge: 0 }, inQueue: 0, places: { used: 0, max: 4 }, needs: 0, delivered: 0, without: 0 },
    ]);
  });
});

describe("donePerDay", () => {
  const NOW = new Date(2026, 11, 21, 15, 0);
  const day = (d: number, h = 10) => new Date(2026, 11, d, h, 0);
  const done = (id: string, at: Date | undefined, board = "acme") => task(id, "Done", null, { board, updatedAt: at });

  it("one entry per local day, the oldest first and today last", () => {
    const out = donePerDay([], NOW, 3);
    expect(out).toEqual([
      { day: "2026-12-19", counts: {}, total: 0 },
      { day: "2026-12-20", counts: {}, total: 0 },
      { day: "2026-12-21", counts: {}, total: 0 },
    ]);
    expect(donePerDay([], NOW)).toHaveLength(14);
    expect(donePerDay([], NOW)[0].day).toBe("2026-12-08");
  });

  it("counts the done tickets per board on the day they last changed", () => {
    const out = donePerDay([done("ACM-1", day(21, 0)), done("ACM-2", day(21, 23)), done("BET-1", day(21), "beta"), done("ACM-3", day(20)), done("ACM-4", day(19, 23))], NOW, 2);
    expect(out).toEqual([
      { day: "2026-12-20", counts: { acme: 1 }, total: 1 },
      { day: "2026-12-21", counts: { acme: 2, beta: 1 }, total: 3 },
    ]);
  });

  it("a ticket that is not done, has no board or no time is not counted", () => {
    const out = donePerDay([task("ACM-1", "In Review", "done", { updatedAt: day(21) }), { ...done("ACM-2", day(21)), board: null } as Task, done("ACM-3", undefined)], NOW, 2);
    expect(out.map((d) => d.total)).toEqual([0, 0]);
  });

  it("the days cross a month", () => {
    expect(donePerDay([], new Date(2027, 0, 1, 9, 0), 2).map((d) => d.day)).toEqual(["2026-12-31", "2027-01-01"]);
  });
});

describe("boardEvents", () => {
  const NOW = new Date(2026, 11, 21, 15, 0);
  const at = (d: number, h: number, m = 0) => new Date(2026, 11, d, h, m);
  const line = (when: Date, text: string) => `${when.toISOString()} ${text}`;

  it("the board lines of today, newest first: move, close and pause, with the ticket and the rest of the line", () => {
    const log = [
      line(at(21, 9), "applied board_move ACM-1 Todo -> In Progress"),
      line(at(21, 10), "applied start ACM-2"),
      line(at(21, 11), "applied board_close ACM-3 done"),
      line(at(21, 12), "applied board_pause ACM-4"),
      line(at(21, 13), "error board_move ACM-5: Linear: HTTP 500"),
      "",
    ].join("\n");
    expect(boardEvents(log, NOW)).toEqual([
      { at: at(21, 12), ticket: "ACM-4", kind: "pause", text: "" },
      { at: at(21, 11), ticket: "ACM-3", kind: "close", text: "done" },
      { at: at(21, 9), ticket: "ACM-1", kind: "move", text: "Todo -> In Progress" },
    ]);
  });

  it("only since the start of the local day", () => {
    const log = [line(at(20, 23, 59), "applied board_move ACM-1 Todo -> In Progress"), line(at(21, 0), "applied board_move ACM-2 Todo -> In Progress")].join("\n");
    expect(boardEvents(log, NOW).map((e) => e.ticket)).toEqual(["ACM-2"]);
  });

  it("reads the log's own time format, an offset without a colon", () => {
    const [e] = boardEvents("2026-12-21T12:00:00-0300 applied board_close ACM-1 reassigned\r\n", new Date("2026-12-21T12:00:01-03:00"));
    expect(e).toEqual({ at: new Date("2026-12-21T12:00:00-03:00"), ticket: "ACM-1", kind: "close", text: "reassigned" });
  });

  it("an empty log, and lines of another shape: nothing", () => {
    expect(boardEvents("", NOW)).toEqual([]);
    expect(boardEvents("applied board_move ACM-1 Todo -> Done\nnot-a-time applied board_move ACM-1 Todo -> Done\n", NOW)).toEqual([]);
  });
});

// Board lifecycle · lib/board-columns.ts (pure): the columns of a board that jidoka moves a ticket to.
// `targetsOf(columns, named?)` -> { start, review, merged } (a column or null); `isForward(columns, from, to)`.
import { describe, expect, it } from "vitest";
import { isForward, targetsOf, type Column, type ColumnType } from "../lib/board-columns";

// "Name" is a started column unless its name says otherwise; "Name:type" gives the type.
const TYPES: Record<string, ColumnType> = { backlog: "backlog", todo: "todo", "to do": "todo", done: "done", canceled: "canceled" };
const board = (...names: string[]): Column[] =>
  names.map((spec, i) => {
    const [name, type] = spec.split(":");
    return { ref: `s-${i}`, name, type: (type as ColumnType | undefined) ?? TYPES[name.toLowerCase()] ?? "started" };
  });
const names = (columns: Column[], named?: Parameters<typeof targetsOf>[1]) => {
  const t = targetsOf(columns, named);
  return { start: t.start?.name ?? null, review: t.review?.name ?? null, merged: t.merged?.name ?? null };
};

describe("targetsOf", () => {
  it("(a) a board with test and deploy columns after review: merged is the first of them, never Blocked", () => {
    const b = board("Backlog", "Todo", "In Progress", "Blocked", "In Review", "Ready To Test", "Ready to Deploy", "Done");
    expect(names(b)).toEqual({ start: "In Progress", review: "In Review", merged: "Ready To Test" });
  });

  it("(b) a QA column after review: merged is In QA", () => {
    expect(names(board("Backlog", "To Do", "In Progress", "In Review", "In QA", "Done"))).toEqual({ start: "In Progress", review: "In Review", merged: "In QA" });
  });

  it("(c) nothing between review and done: merged is Done", () => {
    expect(names(board("Backlog", "Todo", "In Progress", "In Review", "Done"))).toEqual({ start: "In Progress", review: "In Review", merged: "Done" });
  });

  it("(d) only a held column after review: merged is Done, never Blocked", () => {
    expect(names(board("Backlog", "Todo", "In Progress", "In Review", "Blocked", "Done"))).toEqual({ start: "In Progress", review: "In Review", merged: "Done" });
  });

  it("(e) review before in progress: in progress is not a step after review, merged is Done", () => {
    expect(names(board("Backlog", "Todo", "In Review", "In Progress", "Done"))).toEqual({ start: "In Progress", review: "In Review", merged: "Done" });
  });

  it("(f) no review column: review null, merged the first done column", () => {
    expect(names(board("Backlog", "Todo", "In Progress", "In QA", "Done", "Released:done"))).toEqual({ start: "In Progress", review: null, merged: "Done" });
  });

  it("start without an in-progress column: the first started column that is neither a review nor a held one", () => {
    expect(names(board("Todo", "On Hold", "Code Review", "Doing", "Done")).start).toBe("Doing");
    expect(names(board("Todo", "Blocked", "In Review", "Done")).start).toBeNull();
  });

  it("review: a PR or code review column wins over another review column", () => {
    expect(names(board("Todo", "In Progress", "Design Review", "Code Review", "Done")).review).toBe("Code Review");
    expect(names(board("Todo", "In Progress", "Design Review", "PR Review", "Done")).review).toBe("PR Review");
  });

  it("only started columns are start or review: a todo column named like them is not", () => {
    expect(names(board("Backlog", "Ready for Review:todo", "In Progress:todo", "Done"))).toEqual({ start: null, review: null, merged: "Done" });
  });

  it("a board with no columns: every target null", () => {
    expect(targetsOf([])).toEqual({ start: null, review: null, merged: null });
  });

  it("the target is the board's own column (its ref)", () => {
    const b = board("Backlog", "Todo", "In Progress", "In Review", "Done");
    expect(targetsOf(b)).toEqual({ start: b[2], review: b[3], merged: b[4] });
  });

  describe("(g) named columns", () => {
    const b = board("Backlog", "Todo", "In Progress", "Doing", "In Review", "Ready To Test", "Ready to Deploy", "Done");

    it("a name wins over the default, in any case", () => {
      expect(names(b, { start: "doing", merged: "READY TO DEPLOY" })).toEqual({ start: "Doing", review: "In Review", merged: "Ready to Deploy" });
    });

    it("a named column can be of any type", () => {
      expect(names(b, { merged: "done", review: "Todo" })).toEqual({ start: "In Progress", review: "Todo", merged: "Done" });
    });

    it("a name the board does not have, or an empty one, falls back to the default", () => {
      expect(names(b, { start: "Coding", review: "", merged: "Shipped" })).toEqual({ start: "In Progress", review: "In Review", merged: "Ready To Test" });
    });
  });
});

describe("isForward", () => {
  const b = board("Backlog", "Todo", "In Progress", "In Review", "Done");
  const col = (name: string) => b.find((c) => c.name === name)!;

  it("true when the target is further along the board", () => {
    expect(isForward(b, "Todo", col("In Progress"))).toBe(true);
    expect(isForward(b, "Backlog", col("Done"))).toBe(true);
  });

  it("false for the same column", () => {
    expect(isForward(b, "In Progress", col("In Progress"))).toBe(false);
  });

  it("false backward", () => {
    expect(isForward(b, "In Review", col("In Progress"))).toBe(false);
    expect(isForward(b, "Done", col("In Review"))).toBe(false);
  });

  it("false for a column the board does not have: jidoka does not move a ticket it cannot place", () => {
    expect(isForward(b, "Triage", col("In Progress"))).toBe(false);
    expect(isForward(b, "", col("Done"))).toBe(false);
  });
});

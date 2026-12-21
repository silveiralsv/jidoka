// The columns of a board that jidoka moves a ticket to as it works (runner/board.ts): where work starts, where a pull
// request waits for review, and where a ticket goes after its pull request merges. The columns come from the tracker,
// per team, in board order; a board can name its own in settings.json (`boards.<id>.columns.<team>`). Pure.
export type ColumnType = "backlog" | "todo" | "started" | "done" | "canceled";
export type Column = { ref: string; name: string; type: ColumnType };
export const STEPS = ["start", "review", "merged"] as const;
export type Step = (typeof STEPS)[number];
export type Targets = Record<Step, Column | null>;

// A column where work waits for something else: never a place jidoka moves a ticket to by itself.
const HELD = /block|hold|pause|wait|fail/i;
const REVIEW = /review/i;

// start: the "in progress" column, else the first started column that is not a review or a held one. review: the
// started column of the pull request's review. merged: the first column after review that is neither held nor a step
// back (QA, ready to test, ready to deploy), else the first done column. A name in `named` wins when the board has it.
export function targetsOf(columns: Column[], named: Partial<Record<Step, string>> = {}): Targets {
  const byName = (name?: string) => (name ? columns.find((c) => c.name.toLowerCase() === name.toLowerCase()) : undefined);
  const started = columns.filter((c) => c.type === "started");
  const start = started.find((c) => /progress/i.test(c.name)) ?? started.find((c) => !REVIEW.test(c.name) && !HELD.test(c.name));
  const review = started.find((c) => REVIEW.test(c.name) && /\bpr\b|code/i.test(c.name)) ?? started.find((c) => REVIEW.test(c.name));
  const after = review ? columns.slice(columns.indexOf(review) + 1) : [];
  const merged = after.find((c) => c.type === "started" && !HELD.test(c.name) && !REVIEW.test(c.name) && !/progress/i.test(c.name)) ?? columns.find((c) => c.type === "done");
  return { start: byName(named.start) ?? start ?? null, review: byName(named.review) ?? review ?? null, merged: byName(named.merged) ?? merged ?? null };
}

// Whether `to` is further along the board than the column named `from`. An unknown `from` is not: jidoka does not
// move a ticket whose column it cannot place.
export function isForward(columns: Column[], from: string, to: Column): boolean {
  const at = columns.findIndex((c) => c.name === from);
  return at >= 0 && columns.indexOf(to) > at;
}

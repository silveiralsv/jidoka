// The Log screen's rows (lib/log.ts): state file lines and scheduler lines in one list, newest first.
import { describe, expect, it } from "vitest";
import { logRows } from "../lib/log";
import type { State } from "../lib/sources/states";

const now = new Date(2026, 11, 10, 18, 0);
const at = (h: number, day = 10) => new Date(2026, 11, day, h, 0);
const state = (ticket: string, log: State["log"]) => ({ ticket, folder: ticket, title: `Title of ${ticket}`, log }) as State;
const states = [
  state("ACM-1", [
    { at: at(9), text: "plan_ready" },
    { at: at(11), text: "blocked: CI is red" },
    { at: null, text: "no time" },
    { at: at(9, 1), text: "too old" },
  ]),
  state("ACM-2", [{ at: at(10), text: "pr_open https://github.com/example-org/app-alfa/pull/7" }]),
];
const runner = ["cut first line", "2026-12-10T12:00:00 applied start_lead ACM-2", "2026-12-10T13:00:00 error sweep_worktrees /Users/dev/app-alfa: Command failed", "    at stack"].join("\n");
const rows = (extra = {}) => logRows({ states, runner, days: 2, now, ...extra });

describe("logRows", () => {
  it("merges both sources, newest first, inside the period, and drops lines without a time", () => {
    expect(rows().map((r) => r.text)).toEqual([
      "error sweep_worktrees /Users/dev/app-alfa: Command failed",
      "applied start_lead ACM-2",
      "blocked: CI is red",
      "pr_open https://github.com/example-org/app-alfa/pull/7",
      "plan_ready",
    ]);
  });
  it("links a scheduler line to the ticket it names", () => {
    const [error, applied] = rows({ kind: "scheduler" });
    expect(applied).toMatchObject({ source: "scheduler", ticket: "ACM-2", folder: "ACM-2", alert: false });
    expect(error).toMatchObject({ ticket: null, alert: true });
  });
  it("filters by kind and by search", () => {
    expect(rows({ kind: "tasks" })).toHaveLength(3);
    expect(rows({ kind: "alerts" }).map((r) => r.source)).toEqual(["scheduler", "task"]);
    expect(rows({ q: "acm-2" })).toHaveLength(2);
  });
});

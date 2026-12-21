// A work order that follows its pull request with no live Lead: when the pull request merges, the scheduler ends it.
// Before, only the Lead wrote `done`, so a Lead that died after it asked for the merge left the work order in pr_open
// for ever.
import { describe, expect, it } from "vitest";
import type { State } from "../lib/sources/states";
import { decide } from "../runner/decide";
import { wo } from "./runner-fixtures";

const PR = "https://github.com/example-org/app-alfa/pull/41";
type Input = Parameters<typeof decide>[0];
const run = (states: State[], o: Partial<Input> = {}) =>
  decide({ states, sessions: [], prs: {}, clientOf: () => "claude-acme", maxParallel: () => 3, weekUsed: () => 10, ...o }).actions.filter((a) => a.type === "set_status");
const DONE = { type: "set_status", ticket: "ACM-801", status: "done", log: "done: the pull request merged (no live Lead)" };

describe("a merged pull request with no live Lead", () => {
  it.each(["pr_open", "merging", "monitoring"])("status %s + MERGED + no Lead: done", (status) => {
    expect(run([wo("ACM-801", { status, pr: PR })], { prs: { "ACM-801": "MERGED" } })).toEqual([DONE]);
  });

  it("a live Lead writes done itself: the scheduler does nothing", () => {
    expect(run([wo("ACM-801", { status: "pr_open", pr: PR })], { prs: { "ACM-801": "MERGED" }, sessions: [{ address: "t1", role: "lead", ticket: "ACM-801" }] })).toEqual([]);
  });

  it.each([["OPEN"], ["CLOSED"], [""], [undefined]])("pull request %s: nothing", (pr) => {
    expect(run([wo("ACM-801", { status: "pr_open", pr: PR })], { prs: pr === undefined ? {} : { "ACM-801": pr } })).toEqual([]);
  });

  it("no `pr:` in the state file, or a status that does not follow a pull request: nothing", () => {
    expect(run([wo("ACM-801", { status: "pr_open", pr: null })], { prs: { "ACM-801": "MERGED" } })).toEqual([]);
    expect(run([wo("ACM-801", { status: "running", pr: PR })], { prs: { "ACM-801": "MERGED" } })).toEqual([]);
  });

  it("a paused one is done too, and is not put back to ready", () => {
    expect(run([wo("ACM-801", { status: "pr_open", pr: PR, paused: new Date("2026-12-01T10:00:00Z") })], { prs: { "ACM-801": "MERGED" } })).toEqual([DONE]);
  });
});

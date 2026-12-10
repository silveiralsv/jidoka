// The state file's `account`: the account the Lead runs on, written at start_lead and at an account failover.
import { expect, it } from "vitest";
import { toState } from "../lib/sources/states";

it("reads `account`; none or missing is null", () => {
  const state = (line: string) => toState(`---\nticket: ACM-1\nstatus: running\n${line}---\n`, "ACM-1");
  expect(state("account: claude-acme\n").account).toBe("claude-acme");
  expect(state("account: none\n").account).toBeNull();
  expect(state("").account).toBeNull();
});

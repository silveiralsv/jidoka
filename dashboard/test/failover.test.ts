// Account failover (runner/failover.ts): which sessions move, where to, and that a session moves once.
import { describe, expect, it, vi } from "vitest";
import type { Board } from "../lib/boards";
import type { AccountLimits } from "../lib/usage-limits";
import { CONTINUE, failover, failoverSteps, RESUME, stoppedLeads, WAKE, type FailoverCtx, type Terminal } from "../runner/failover";

const board = (over: Partial<Board> = {}): Board => ({
  id: "acme", name: "Acme", accounts: ["claude-acme", "claude-acme2"], autoIntake: false, accountFailover: true, maxParallel: 3, onPrOpen: null, repos: {}, defaultRepos: [], orgs: [], home: null, ...over,
});
const LIMIT = { state: "error", msg: "You've hit your org's monthly spend limit · run /usage-credits" };
const term = (over: Partial<Terminal> = {}, labels: Record<string, string> = {}): Terminal => ({
  address: "t1", name: "lead-acm-1", cwd: "/Users/dev/www/app-alfa-acm-1", state: "live", status: LIMIT,
  labels: { "herdr.space": "sp1", role: "lead", ticket: "ACM-1", client: "claude-acme2", ...labels },
  foreground: { argv: ["claude", "--dangerously-skip-permissions", "--effort", "high", "You are the Lead"] }, ...over,
});

const NOW = new Date("2026-12-10T12:00:00Z");
const LATER = new Date("2026-12-10T15:00:00Z");
const BEFORE = new Date("2026-12-10T11:00:00Z");
const limits = (account: string, week: number, fiveHour = 100, fiveReset = LATER, weekReset = new Date("2026-12-13T12:00:00Z")): AccountLimits => ({
  account, week: { used: week, resetsAt: weekReset }, fiveHour: { used: fiveHour, resetsAt: fiveReset }, at: NOW, stale: false,
});
// The session's account (claude-acme2) is at its week limit; the other account has week limit left.
const WEEK_FULL = [limits("claude-acme", 40), limits("claude-acme2", 100)];

describe("failoverSteps", () => {
  const steps = (t: Terminal, b: Board[] = [board()], l: AccountLimits[] = WEEK_FULL) => failoverSteps([t], b, l, NOW);
  it("moves a session at the week limit to the board's next account, around the end of the list", () => {
    expect(steps(term())).toEqual([{ type: "move", term: term(), to: "claude-acme" }]);
    expect(steps(term({}, { client: "claude-acme" }), [board()], [limits("claude-acme", 100), limits("claude-acme2", 0)])[0]).toMatchObject({ type: "move", to: "claude-acme2" });
  });
  it("the 5-hour limit moves nothing, even with the spend limit text: the session waits for the reset", () => {
    const five = [limits("claude-acme", 40), limits("claude-acme2", 57)];
    expect(steps(term(), [board()], five)).toEqual([]);
    expect(steps(term({ status: { state: "error", msg: "You've hit your org's monthly spend limit · your 5-hour limit resets 1:30pm" } }), [board()], five)).toEqual([]);
  });
  it("moves nothing to an account that is at its week limit too: the session waits for its own reset", () => {
    expect(steps(term(), [board()], [limits("claude-acme", 100), limits("claude-acme2", 100)])).toEqual([]);
  });
  it("continues a waiting session once its limit has reset, one message per reset", () => {
    const reset = [limits("claude-acme", 40), limits("claude-acme2", 57, 0, BEFORE)];
    const key = String(BEFORE.getTime());
    expect(steps(term(), [board()], reset)).toEqual([{ type: "resume", term: term(), key }]);
    expect(steps(term({}, { resumed: key }), [board()], reset)).toEqual([]);
    expect(steps(term({}, { moved: "done" }), [board()], reset).map((s) => s.type)).toEqual(["resume"]);
    expect(steps(term({}, { moved: "stuck" }), [board({ accounts: ["claude-acme2"] })], reset).map((s) => s.type)).toEqual(["resume"]);
    expect(steps(term(), [board({ accountFailover: false })], reset).map((s) => s.type)).toEqual(["resume"]);
    expect(steps(term(), [board()], []).map((s) => s.type)).toEqual(["resume"]); // limits unknown: one message
    expect(steps(term({}, { resumed: "0" }), [board()], [])).toEqual([]);
  });
  it("moves nothing: one account, setting off, no board, another error, a session moved before", () => {
    const none = (t: Terminal, b: Board[]) => expect(steps(t, b).filter((s) => s.type === "move")).toEqual([]);
    none(term(), [board({ accounts: ["claude-acme2"] })]);
    none(term(), [board({ accountFailover: false })]);
    none(term(), []);
    none(term({}, { moved: "done" }), [board()]);
    none(term({}, { moved: "stuck" }), [board()]);
    expect(steps(term({ status: { state: "error", msg: "API Error: 500" } }))).toEqual([]);
    expect(steps(term({ state: "finished" }))).toEqual([]);
    expect(steps(term({ status: { state: "blocked", msg: "dialog open" } }))).toEqual([]);
  });
  it("a moved session: continue once it is ready, wait while its dialog is open, stuck when the limit hits again", () => {
    const pending = (status: Terminal["status"]) => steps(term({ status }, { moved: "pending" })).map((s) => s.type);
    expect(pending({ state: "idle" })).toEqual(["nudge"]);
    expect(pending({ state: "blocked", msg: "dialog open" })).toEqual([]);
    expect(pending({ state: "working" })).toEqual([]);
    expect(pending(LIMIT)).toEqual(["stuck"]);
  });
});

describe("failover", () => {
  const ctx = (terms: Terminal[], over: Partial<FailoverCtx> = {}) => {
    const calls: string[][] = [];
    let killed = false;
    const c: FailoverCtx = {
      workflows: "/Users/dev/claude-workflows",
      now: new Date("2026-12-10T12:00:00Z"),
      run: async (_cmd, args) => {
        calls.push(args);
        if (args[0] === "ls") return JSON.stringify({ terminals: terms.map((t) => ({ address: t.address, state: t.state })) });
        if (args[0] === "kill") killed = true;
        if (args[0] === "get") return JSON.stringify({ ...terms.find((t) => t.address === args[1]), ...(killed ? { state: "finished" } : {}) });
        return "{}";
      },
      listBoards: async () => [board()],
      readLimits: async () => WEEK_FULL,
      listAccounts: async () => [
        { name: "claude-acme", configDir: "/Users/dev/.claude-acme", default: false },
        { name: "claude-acme2", configDir: "/Users/dev/.claude-acme2", default: false },
      ],
      readStates: async () => [{ ticket: "ACM-1", folder: "ACM-1", title: "Fix the mail-service retry" } as never],
      updateState: vi.fn(async () => {}),
      sessionOfTerminal: async () => ({ account: "claude-acme2", session: "abc-123", transcript: "/Users/dev/.claude-acme2/projects/-p/abc-123.jsonl", configDir: "/Users/dev/.claude-acme2" }),
      sessionEnvFrom: async () => ({}),
      openSession: vi.fn(async () => ({ address: "t2", tab: "tab1" })),
      copy: vi.fn(async () => {}),
      sleep: async () => {},
      log: vi.fn(),
      ...over,
    };
    return { c, calls };
  };

  it("copies the transcript, ends the old terminal, then resumes the same session on the other account", async () => {
    const { c, calls } = ctx([term()]);
    await failover(c);
    expect(c.copy).toHaveBeenCalledWith("/Users/dev/.claude-acme2/projects/-p/abc-123.jsonl", "/Users/dev/.claude-acme/projects/-p/abc-123.jsonl");
    expect(calls.findIndex((a) => a[0] === "kill")).toBeGreaterThan(-1);
    expect(c.openSession).toHaveBeenCalledWith(
      expect.objectContaining({ space: "sp1", name: "lead-acm-1", cwd: "/Users/dev/www/app-alfa-acm-1", role: "lead", ticket: "ACM-1", client: "claude-acme", configDir: "/Users/dev/.claude-acme", resume: "abc-123", effort: "high" }),
    );
    expect(c.updateState).toHaveBeenCalledWith("/Users/dev/claude-workflows/ACM-1/state.md", { fields: { account: "claude-acme" }, log: "moved to account claude-acme: claude-acme2 hit its spend limit" }, c.now);
  });
  it("gives the session's space its name again: the app closes a space with its last terminal", async () => {
    const renameSpace = vi.fn(async () => {});
    const { c } = ctx([term()], { listSpaces: async () => [{ id: "sp1", name: "ACM-1 fix the mail-service retry", tabs: [] }], renameSpace });
    await failover(c);
    expect(renameSpace).toHaveBeenCalledWith("sp1", "ACM-1 fix the mail-service retry");
  });
  it("a session with no known transcript is not ended: it is marked stuck", async () => {
    const { c, calls } = ctx([term()], { sessionOfTerminal: async () => null });
    await failover(c);
    expect(calls.some((a) => a[0] === "kill")).toBe(false);
    expect(c.openSession).not.toHaveBeenCalled();
    expect(calls).toContainEqual(["label", "t1", "moved=stuck"]);
  });
  it("tells a moved session to continue, once", async () => {
    const { c, calls } = ctx([term({ status: { state: "idle" } }, { moved: "pending", client: "claude-acme" })]);
    await failover(c);
    expect(calls).toContainEqual(["send", "--", "t1", CONTINUE]);
    expect(calls).toContainEqual(["label", "t1", "moved=done"]);
  });
  it("tells a session whose 5-hour limit reset to continue, and labels the reset", async () => {
    const { c, calls } = ctx([term()], { readLimits: async () => [limits("claude-acme", 40), limits("claude-acme2", 57, 0, BEFORE)] });
    await failover(c);
    expect(calls).toContainEqual(["send", "--", "t1", RESUME]);
    expect(calls).toContainEqual(["label", "t1", `resumed=${BEFORE.getTime()}`]);
    expect(calls.some((a) => a[0] === "kill")).toBe(false);
  });
});

describe("a session that ended its own turn on the limit", () => {
  const reset = [limits("claude-acme", 40), limits("claude-acme2", 12, 5, BEFORE)];
  const waiting = [limits("claude-acme", 40), limits("claude-acme2", 57)];
  const SAID = "⏺ Bash(pnpm test)\n  ⎿  ok\n⏺ Your usage limit was reached, so I stopped ACM-1 partway through.\n  The PR is not merged.\n❯ \n";
  const done = (screen: string, labels: Record<string, string> = {}) => term({ status: { state: "done", msg: "The state file has the list." }, screen }, labels);
  it("continues after the reset, one message per reset, and waits before it", () => {
    expect(failoverSteps([done(SAID)], [board()], reset, NOW).map((s) => s.type)).toEqual(["resume"]);
    expect(failoverSteps([done(SAID, { resumed: String(BEFORE.getTime()) })], [board()], reset, NOW)).toEqual([]);
    expect(failoverSteps([done(SAID)], [board()], waiting, NOW)).toEqual([]);
  });
  it("leaves a session alone when the text is not in its last message, or its turn has not ended", () => {
    expect(failoverSteps([done(`${SAID}⏺ The pull request is open.\n❯ \n`)], [board()], reset, NOW)).toEqual([]);
    expect(failoverSteps([term({ status: { state: "working" }, screen: SAID })], [board()], reset, NOW)).toEqual([]);
  });
});

// A Lead stopped on its account's limit takes no place while another account of the board has room.
describe("stoppedLeads", () => {
  const five = (acme: number, acme2 = 100) => [limits("claude-acme", 40, acme), limits("claude-acme2", 57, acme2)];
  const of = (t: Terminal, l: AccountLimits[], b: Board[] = [board()]) => [...stoppedLeads([t], b, l, NOW)];
  it("frees the place of a Lead on its 5-hour limit when the other account has room", () => {
    expect(of(term(), five(30))).toEqual(["ACM-1"]);
  });
  it("keeps the place when no other account has room, in the week or the 5 hours", () => {
    expect(of(term(), five(100))).toEqual([]);
    expect(of(term(), [limits("claude-acme", 100, 0), limits("claude-acme2", 57)])).toEqual([]);
    expect(of(term(), five(30), [board({ accounts: ["claude-acme2"] })])).toEqual([]);
  });
  it("keeps the place of a Lead that works, of one whose limit has reset, and of a Planner", () => {
    expect(of(term({ status: { state: "working" } }), five(30))).toEqual([]);
    expect(of(term(), [limits("claude-acme", 40, 30), limits("claude-acme2", 57, 100, BEFORE)])).toEqual([]);
    expect(of(term({}, { role: "planner" }), five(30))).toEqual([]);
  });
});

describe("a reset that another session of the account already used", () => {
  // The 18:30 reset passed, another session worked, and the limits now show the next window: 8% used, reset later.
  const next = [limits("claude-acme", 40, 30), limits("claude-acme2", 57, 8, LATER)];
  it("continues the stopped session, once per window, and gives its place back", () => {
    const key = String(LATER.getTime());
    expect(failoverSteps([term()], [board()], next, NOW)).toEqual([{ type: "resume", term: term(), key }]);
    expect(failoverSteps([term({}, { resumed: String(BEFORE.getTime()) })], [board()], next, NOW).map((s) => s.type)).toEqual(["resume"]);
    expect(failoverSteps([term({}, { resumed: key })], [board()], next, NOW)).toEqual([]);
    expect([...stoppedLeads([term()], [board()], next, NOW)]).toEqual([]);
  });
});

describe("a session stopped by an error that passes by itself", () => {
  const SLEPT = { state: "error", msg: "API Error: Your computer went to sleep mid-response. The response above may be incomplete." };
  const free = [limits("claude-acme", 40, 30), limits("claude-acme2", 57, 8)];
  const steps = (t: Terminal) => failoverSteps([t], [board()], free, NOW).map((s) => s.type);
  it("is told to continue: the computer slept, or the request timed out", () => {
    expect(steps(term({ status: SLEPT }))).toEqual(["wake"]);
    expect(steps(term({ status: { state: "error", msg: "Request timed out. If the API is slow to answer" } }))).toEqual(["wake"]);
  });
  it("gets one message per half hour while the error stays, and none for another error", () => {
    expect(steps(term({ status: SLEPT }, { woken: String(NOW.getTime() - 10 * 60_000) }))).toEqual([]);
    expect(steps(term({ status: SLEPT }, { woken: String(NOW.getTime() - 31 * 60_000) }))).toEqual(["wake"]);
    expect(steps(term({ status: { state: "error", msg: "API Error: 400 invalid request" } }))).toEqual([]);
  });
  it("sends the message and writes the time on the terminal", async () => {
    const calls: string[][] = [];
    const ctx = { now: NOW, run: async (_: string, a: string[]) => (calls.push(a), ""), listBoards: async () => [board()], readLimits: async () => free, log: () => {} } as unknown as FailoverCtx;
    await failover(ctx, [term({ status: SLEPT })]);
    expect(calls).toEqual([["send", "--", "t1", WAKE], ["label", "t1", `woken=${NOW.getTime()}`]]);
  });
});

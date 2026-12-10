// Account failover (runner/failover.ts): which sessions move, where to, and that a session moves once.
import { describe, expect, it, vi } from "vitest";
import type { Board } from "../lib/boards";
import { CONTINUE, failover, failoverSteps, type FailoverCtx, type Terminal } from "../runner/failover";

const board = (over: Partial<Board> = {}): Board => ({
  id: "acme", name: "Acme", accounts: ["claude-acme", "claude-acme2"], autoIntake: false, accountFailover: true, maxParallel: 3, onPrOpen: null, repos: {}, defaultRepos: [], ...over,
});
const LIMIT = { state: "error", msg: "You've hit your org's monthly spend limit · run /usage-credits" };
const term = (over: Partial<Terminal> = {}, labels: Record<string, string> = {}): Terminal => ({
  address: "t1", name: "lead-acm-1", cwd: "/Users/dev/www/app-alfa-acm-1", state: "live", status: LIMIT,
  labels: { "herdr.space": "sp1", role: "lead", ticket: "ACM-1", client: "claude-acme2", ...labels },
  foreground: { argv: ["claude", "--dangerously-skip-permissions", "--effort", "high", "You are the Lead"] }, ...over,
});

describe("failoverSteps", () => {
  it("moves a session at the monthly limit to the board's next account, around the end of the list", () => {
    expect(failoverSteps([term()], [board()])).toEqual([{ type: "move", term: term(), to: "claude-acme" }]);
    expect(failoverSteps([term({}, { client: "claude-acme" })], [board()])[0]).toMatchObject({ to: "claude-acme2" });
  });
  it("moves nothing: one account, setting off, no board, another error, the 5-hour limit, a session moved before", () => {
    const none = (t: Terminal, b: Board[]) => expect(failoverSteps([t], b)).toEqual([]);
    none(term(), [board({ accounts: ["claude-acme2"] })]);
    none(term(), [board({ accountFailover: false })]);
    none(term(), []);
    none(term({ status: { state: "error", msg: "API Error: 500" } }), [board()]);
    none(term({ status: { state: "error", msg: "You've hit your 5-hour limit · resets 10pm" } }), [board()]);
    none(term({}, { moved: "done" }), [board()]);
    none(term({}, { moved: "stuck" }), [board()]);
    none(term({ state: "finished" }), [board()]);
  });
  it("a moved session: continue once it is ready, wait while its dialog is open, stuck when the limit hits again", () => {
    const pending = (status: Terminal["status"]) => failoverSteps([term({ status }, { moved: "pending" })], [board()]).map((s) => s.type);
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
  it("reads no terminal when no board has two accounts", async () => {
    const { c, calls } = ctx([term()], { listBoards: async () => [board({ accounts: ["claude-acme2"] })] });
    await failover(c);
    expect(calls).toEqual([]);
  });
});

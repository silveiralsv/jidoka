// PLANO-SEM-PAI P2 · runner/apply.ts: the pause actions, and the Resume line of a Lead's brief.
// Contracts fixed here:
// - apply({ type: "send_pause", ticket, address }): first `hc send -- <address> PAUSE` through ctx.run (one call, never
//   --force), then ctx.updateState(<the ticket's state.md>, { fields: { pause_sent: stamp(ctx.now) }, log: <one line
//   that names PAUSE> }, ctx.now). A failed send rejects and writes nothing, so the next pass sends again.
// - apply close_session with reason "paused": `hc kill <address>` then `hc rm <address>`, as every close.
// - start_lead of a ticket whose Log shows it was paused before (a Log line whose text starts with "paused"): the brief
//   has one line `Resume: paused at <time>`, <time> the time of such a Log line as it is written in the Log. A ticket
//   never paused has no `Resume:` line.
// - QUEUE-AGE: the send_pause write leaves the state file's `updated:` line as it was (the queue order reads it).
// State files live in a temp workflows root; every Herdr, git and hc call is a fake.
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { readStates } from "../lib/sources/states";
import { stamp, updateState } from "../lib/state-write";
import { apply } from "../runner/apply";
import { realTmp } from "./runner-fixtures";

type AnyAction = Parameters<typeof apply>[0];
const NOW = new Date("2026-12-07T22:30:00Z");
const T = "ACM-9801";
const PAUSED_BY_USER = "2026-12-07T19:10:00-0300";
const LEAD_NOTE = "2026-12-07T19:12:00-0300";

let root: string;
let W: string;
let R: string;

function ticket(log: string[] = []) {
  mkdirSync(join(W, T), { recursive: true });
  const fm = [
    `ticket: ${T}`,
    'title: "Quotes: carrier line component"',
    `url: https://linear.app/acme/issue/${T}/quotes-carrier-line-component`,
    "kind: work_order",
    "plan: none",
    "paused: none",
    "pause_sent: none",
    "depends_on: none",
    "type: feature",
    `repo: ${R}`,
    "worktree: none",
    "lead: none",
    "pr: none",
    "status: ready",
    "updated: 2026-12-07T19:20:00-0300",
  ];
  const lines = ["- 2026-12-07T12:00:00-0300 ready: plan approved", ...log.map((l) => `- ${l}`)];
  writeFileSync(join(W, T, "state.md"), `---\n${fm.join("\n")}\n---\n\n## Log\n\n${lines.join("\n")}\n`);
}

function ctx(o: { run?: ReturnType<typeof vi.fn> } = {}) {
  return {
    workflows: W,
    now: NOW,
    readStates: () => readStates(),
    updateState: vi.fn(async () => {}),
    clientOf: (repo: string | null) => (repo === R ? "claude-acme" : null),
    postPrSkill: vi.fn(() => null),
    sessionEnvFrom: vi.fn(async () => ({})),
    listAccounts: async () => [{ name: "claude-acme", configDir: "/Users/dev/.claude-acme", default: false }],
    findSession: vi.fn(async () => null),
    listSpaces: vi.fn(async () => []),
    openSpace: vi.fn(async () => ({ space: "sp00000000000000000000000000000new", tab: "tb0001", terminal: "t1" })),
    openSession: vi.fn(async (x: { prompt: string }) => (void x, { address: "t7", tab: "tb0002" })),
    closeTab: vi.fn(async () => {}),
    run: o.run ?? vi.fn(async (_cmd: string, args: string[]) => (args.includes("symbolic-ref") ? "origin/main\n" : "")),
  };
}

beforeEach(() => {
  root = realTmp("jidoka-apply-pause-");
  W = join(root, "workflows");
  R = join(root, "www", "app-alfa");
  mkdirSync(R, { recursive: true });
  vi.stubEnv("JIDOKA_WORKFLOWS", W);
  vi.stubEnv("JIDOKA_HC", "");
});
afterEach(() => {
  vi.unstubAllEnvs();
  rmSync(root, { recursive: true, force: true });
});

describe("AC12: send_pause", () => {
  it("AC12: sends `hc send -- <address> PAUSE` once, then writes pause_sent = now and one Log line about PAUSE", async () => {
    ticket();
    const c = ctx();
    await apply({ type: "send_pause", ticket: T, address: "t148" } as unknown as AnyAction, c as never);
    expect(c.run.mock.calls).toEqual([["hc", ["send", "--", "t148", "PAUSE"]]]);
    expect(c.run.mock.calls.flat(2)).not.toContain("--force");
    expect(c.updateState).toHaveBeenCalledTimes(1);
    expect(c.updateState).toHaveBeenCalledWith(join(W, T, "state.md"), { fields: { pause_sent: stamp(NOW) }, log: expect.stringMatching(/PAUSE/), keepUpdated: true }, NOW);
  });

  it("QUEUE-AGE: with the real updateState, the send_pause write sets pause_sent and the Log line and leaves the `updated:` line byte-identical", async () => {
    ticket();
    const file = join(W, T, "state.md");
    const updatedLine = () => readFileSync(file, "utf8").split("\n").filter((l) => l.startsWith("updated:"));
    expect(updatedLine()).toEqual(["updated: 2026-12-07T19:20:00-0300"]);
    const c = { ...ctx(), updateState };
    await apply({ type: "send_pause", ticket: T, address: "t148" } as unknown as AnyAction, c as never);
    const after = readFileSync(file, "utf8");
    expect(after).toMatch(new RegExp(`^pause_sent: ${stamp(NOW)}$`, "m"));
    expect(after.split("\n").filter((l) => /^- \d{4}-/.test(l)).at(-1)).toMatch(/PAUSE/);
    expect(updatedLine()).toEqual(["updated: 2026-12-07T19:20:00-0300"]);
  });

  it("AC12: a failed send rejects and writes nothing (the next pass sends again)", async () => {
    ticket();
    const run = vi.fn(async () => {
      throw new Error("hc: the terminal is waiting for a permission");
    });
    const c = ctx({ run });
    await expect(apply({ type: "send_pause", ticket: T, address: "t148" } as unknown as AnyAction, c as never)).rejects.toThrow();
    expect(c.updateState).not.toHaveBeenCalled();
  });

  it("AC12: close_session with reason paused runs `hc kill` then `hc rm` on the Lead's address", async () => {
    ticket();
    const c = ctx();
    await apply({ type: "close_session", ticket: T, role: "lead", address: "t148", reason: "paused" } as unknown as AnyAction, c as never);
    expect(c.run.mock.calls).toEqual([
      ["hc", ["kill", "t148"]],
      ["hc", ["rm", "t148"]],
    ]);
  });
});

describe("AC12: the brief of a resumed ticket", () => {
  const brief = async () => {
    const c = ctx();
    await apply({ type: "start_lead", ticket: T }, c as never);
    expect(c.openSession).toHaveBeenCalledTimes(1);
    return (c.openSession.mock.calls[0][0] as { prompt: string }).prompt.split("\n");
  };

  it("AC12: a ticket paused before has one `Resume: paused at <time>` line, the time of its pause in the Log", async () => {
    ticket([`${PAUSED_BY_USER} paused by the user (dashboard)`, `${LEAD_NOTE} paused: tests written, next: implement T3`, "2026-12-07T19:20:00-0300 resumed by the user (dashboard)"]);
    const resume = (await brief()).filter((l) => l.startsWith("Resume:"));
    expect(resume).toHaveLength(1);
    expect([`Resume: paused at ${PAUSED_BY_USER}`, `Resume: paused at ${LEAD_NOTE}`]).toContain(resume[0]);
  });

  it("AC12: a ticket closed without a note (only the scheduler's line) also gets the Resume line", async () => {
    ticket([`${PAUSED_BY_USER} paused by the user (dashboard)`, `${LEAD_NOTE} paused: closed without a note`]);
    expect((await brief()).filter((l) => l.startsWith("Resume: paused at "))).toHaveLength(1);
  });

  it("AC2: a ticket never paused has no Resume line (its brief is as before)", async () => {
    ticket();
    expect((await brief()).filter((l) => l.startsWith("Resume:"))).toEqual([]);
  });
});

// runner/main.ts (JIDOKA-ENXUTO P6): one pass of the scheduler (runOnce) and its process lock (acquireLock).
// runOnce reads the states, the live sessions (`hc ls` + `hc get` labels) and the PR states (`gh pr view`), calls
// decide, and applies the actions one by one. Every command is a fake that records what it got.
import { spawn, type ChildProcess } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { State } from "../lib/sources/states";
import { acquireLock, PASS_LIMIT_MS, PassStuck, runOnce, SWEEP_LIMIT_MS, withDeadline } from "../runner/main";
import { realTmp, SWEEP_SCRIPT, wo } from "./runner-fixtures";

type Ctx = Parameters<typeof runOnce>[0];
type Term = { address: string; state?: string; labels?: Record<string, string> };

const NOW = new Date("2026-12-07T22:30:00Z");
const ALFA = "/Users/dev/www/app-alfa";
const PR = "https://github.com/example-org/app-alfa/pull/9901";

let root: string;
let calls: string[][];

// hc ls/get answer from `terms`; gh pr view answers from `prs` (JSON, or the bare state with -q); `fail` makes a call reject.
function runner(terms: Term[], prs: Record<string, string> = {}, fail: (argv: string[]) => boolean = () => false) {
  return vi.fn(async (cmd: string, args: string[]) => {
    const argv = [cmd, ...args];
    calls.push(argv);
    if (fail(argv)) throw Object.assign(new Error(`${argv.join(" ")} failed`), { code: 1 });
    if (cmd === "hc" && args[0] === "ls") return JSON.stringify({ terminals: terms.map((t) => ({ address: t.address, state: t.state ?? "live" })) });
    if (cmd === "hc" && args[0] === "get") {
      const t = terms.find((x) => x.address === args[1]);
      if (!t) throw new Error(`no terminal ${args[1]}`);
      return JSON.stringify({ address: t.address, state: t.state ?? "live", labels: t.labels ?? {} });
    }
    if (cmd === "gh" && args[0] === "pr" && args[1] === "view") {
      const state = prs[args[2]];
      if (!state) throw new Error("no pull request found");
      return args.includes("-q") ? `${state}\n` : JSON.stringify({ state });
    }
    return "";
  });
}

const leadT = (address: string, ticket: string, extra: Partial<Term> = {}): Term => ({ address, labels: { role: "lead", ticket, client: "claude-acme" }, ...extra });

function makeCtx(states: State[], run: ReturnType<typeof runner>, o: Partial<Ctx> = {}): Ctx {
  return {
    workflows: join(root, "workflows"),
    now: NOW,
    readStates: async () => states,
    updateState: vi.fn(async () => {}),
    clientOf: (repo: string | null) => (repo === ALFA ? "claude-acme" : null),
    listAccounts: async () => [{ name: "claude-acme", configDir: "/Users/dev/.claude-acme" }],
    findSession: vi.fn(async () => null),
    listSpaces: vi.fn(async () => []),
    openSpace: vi.fn(async () => ({ space: "sp1", tab: "tb1", terminal: "t1" })),
    openSession: vi.fn(async () => ({ address: "t20", tab: "tb2" })),
    closeTab: vi.fn(async () => {}),
    run,
    maxParallel: () => 2,
    weekUsed: () => 10,
    ...o,
  } as unknown as Ctx;
}

const writes = (c: Ctx) => [c.updateState, c.openSession, c.openSpace, c.closeTab, c.findSession].flatMap((f) => (f as ReturnType<typeof vi.fn>).mock.calls);
const did = (prefix: string[]) => calls.some((argv) => prefix.every((p, i) => argv[i] === p));
const starts = (xs: { type: string; ticket?: string }[]) => xs.filter((a) => a.type === "start_lead").map((a) => a.ticket).sort();

beforeEach(() => {
  root = realTmp("jidoka-main-");
  calls = [];
  vi.stubEnv("JIDOKA_HC", "");
});
afterEach(() => {
  vi.unstubAllEnvs();
  rmSync(root, { recursive: true, force: true });
});

describe("runOnce", () => {
  it("dryRun: returns the decided actions and applies none of them", async () => {
    const states = [wo("ACM-9810"), wo("ACM-9811", { status: "cancelled" })];
    const c = makeCtx(states, runner([leadT("t8", "ACM-9811")]), { dryRun: true } as Partial<Ctx>);

    const out = await runOnce(c);

    expect(out.errors).toEqual([]);
    expect(out.actions).toEqual(
      expect.arrayContaining([
        { type: "start_lead", ticket: "ACM-9810" },
        { type: "close_session", ticket: "ACM-9811", role: "lead", address: "t8", reason: "cancelled" },
      ]),
    );
    expect(writes(c)).toEqual([]);
    expect(calls.every(([cmd, a0]) => (cmd === "hc" && (a0 === "ls" || a0 === "get")) || (cmd === "gh" && a0 === "pr"))).toBe(true);
  });

  it("sessions: only live terminals count, by their role and ticket labels", async () => {
    const states = [wo("ACM-9810"), wo("ACM-9812"), wo("ACM-9813")];
    const terms: Term[] = [
      leadT("t5", "ACM-9810", { state: "exited" }), // not live
      { address: "t6", labels: { role: "cto" } }, // no ticket, not a work-order role
      leadT("t7", "ACM-9812"), // live: ACM-9812 is not started again
    ];
    const out = await runOnce(makeCtx(states, runner(terms), { dryRun: true, maxParallel: () => 5 } as Partial<Ctx>));

    expect(starts(out.actions)).toEqual(["ACM-9810", "ACM-9813"]);
  });

  it("AC17: restarted while a ready work order already has a live Lead: starts nothing and opens no session", async () => {
    const c = makeCtx([wo("ACM-9801", { status: "ready" })], runner([leadT("t7", "ACM-9801")]));

    const out = await runOnce(c);

    expect(starts(out.actions)).toEqual([]);
    expect(c.openSession).not.toHaveBeenCalled();
    expect(c.updateState).not.toHaveBeenCalled();
  });

  it("AC17: fails closed when listing sessions fails: no actions, one error, nothing applied", async () => {
    for (const run of [
      runner([], {}, ([cmd, a0]) => cmd === "hc" && a0 === "ls"),
      vi.fn(async (cmd: string, args: string[]) => {
        calls.push([cmd, ...args]);
        return "hc: not json";
      }),
    ]) {
      calls = [];
      const c = makeCtx([wo("ACM-9810"), wo("ACM-9811", { status: "cancelled" })], run as ReturnType<typeof runner>);
      const out = await runOnce(c);

      expect(out.actions).toEqual([]);
      expect(out.errors).toHaveLength(1);
      expect(writes(c)).toEqual([]);
      expect(did(["hc", "kill"])).toBe(false);
    }
  });

  it("AC17: fails closed when `hc get` fails for any terminal that `hc ls` reports as live: no actions, one error, nothing applied", async () => {
    const states = [wo("ACM-9810"), wo("ACM-9811", { status: "cancelled" })];
    const terms = [leadT("t7", "ACM-9810"), leadT("t8", "ACM-9811")];
    const c = makeCtx(states, runner(terms, {}, (argv) => argv.join(" ") === "hc get t7 --json"));

    const out = await runOnce(c);

    expect(out.actions).toEqual([]);
    expect(out.errors).toHaveLength(1);
    expect(writes(c)).toEqual([]);
    expect(did(["hc", "kill"])).toBe(false);
  });

  it("a failing `hc get` of a terminal that `hc ls` reports as not live does not fail the pass", async () => {
    const terms = [leadT("t5", "ACM-9810", { state: "exited" })];
    const out = await runOnce(makeCtx([wo("ACM-9810")], runner(terms, {}, ([cmd, a0, a1]) => cmd === "hc" && a0 === "get" && a1 === "t5"), { dryRun: true } as Partial<Ctx>));

    expect(out.errors).toEqual([]);
    expect(starts(out.actions)).toEqual(["ACM-9810"]);
  });

  it("AC17: a terminal of another machine (address with `/`) is never read, never closed, and its failing `hc get` cannot fail the pass", async () => {
    // mac-two/t3y: a live Lead of a second machine reached over SSH (it keeps its own CTO); its work order here is done
    // with a merged PR, which would close a local Lead.
    const states = [wo("ACM-9810", { status: "implementing" }), wo("ACM-9901", { status: "done", pr: PR })];
    const terms = [leadT("t7", "ACM-9810"), leadT("mac-two/t3y", "ACM-9901")];
    for (const remoteFails of [false, true]) {
      calls = [];
      const run = runner(terms, { [PR]: "MERGED" }, (argv) => remoteFails && argv.join(" ") === "hc get mac-two/t3y --json");
      const out = await runOnce(makeCtx(states, run));

      expect(out.errors).toEqual([]);
      expect(calls.some(([cmd, a0, a1]) => cmd === "hc" && a0 === "get" && a1?.includes("/"))).toBe(false);
      expect(out.actions).toEqual([]);
      expect(calls.some((argv) => argv.some((a) => a.includes("mac-two")))).toBe(false);
    }
  });

  it("AC16: a live Lead of another machine takes no place of its client's limit", async () => {
    const states = [wo("ACM-9902", { status: "implementing" }), wo("ACM-9810")];
    const out = await runOnce(makeCtx(states, runner([leadT("mac-two/t4z", "ACM-9902")]), { dryRun: true, maxParallel: () => 1 } as Partial<Ctx>));

    expect(out.errors).toEqual([]);
    expect(starts(out.actions)).toEqual(["ACM-9810"]);
  });

  it("one failing action is recorded in errors and does not stop the others", async () => {
    const states = [wo("ACM-9811", { status: "cancelled" }), wo("ACM-9812", { status: "cancelled" })];
    const run = runner([leadT("t8", "ACM-9811"), leadT("t9", "ACM-9812")], {}, (argv) => argv.join(" ") === "hc kill t8");

    const out = await runOnce(makeCtx(states, run));

    expect(out.actions).toHaveLength(2);
    expect(out.errors).toHaveLength(1);
    expect(out.errors[0]).toMatch(/ACM-9811/);
    expect(did(["hc", "kill", "t9"])).toBe(true);
    expect(did(["hc", "rm", "t9"])).toBe(true);
  });

  it("AC18: a done Lead with a merged PR: reads the PR with gh, closes the Lead and sweeps its repo", async () => {
    const states = [wo("ACM-9901", { status: "done", pr: PR })];
    const out = await runOnce(makeCtx(states, runner([leadT("t7", "ACM-9901")], { [PR]: "MERGED" })));

    expect(out.errors).toEqual([]);
    expect(did(["gh", "pr", "view", PR])).toBe(true);
    expect(did(["hc", "kill", "t7"])).toBe(true);
    expect(did(["hc", "rm", "t7"])).toBe(true);
    expect(calls.some((argv) => argv.includes(SWEEP_SCRIPT) && argv.at(-1) === ALFA)).toBe(true);
  });

  it("AC18: a done Lead whose PR is OPEN, or whose PR state gh cannot read, stays open", async () => {
    const states = [wo("ACM-9901", { status: "done", pr: PR })];
    const cases: Record<string, string>[] = [{ [PR]: "OPEN" }, {}];
    for (const prs of cases) {
      calls = [];
      await runOnce(makeCtx(states, runner([leadT("t7", "ACM-9901")], prs)));
      expect(did(["hc", "kill"])).toBe(false);
      expect(calls.some((argv) => argv.includes(SWEEP_SCRIPT))).toBe(false);
    }
  });

  it("passes the limits of the context to decide", async () => {
    const states = [wo("ACM-9810"), wo("ACM-9811")];
    const one = await runOnce(makeCtx(states, runner([]), { dryRun: true, maxParallel: () => 1 } as Partial<Ctx>));
    expect(starts(one.actions)).toHaveLength(1);
    const full = await runOnce(makeCtx(states, runner([]), { dryRun: true, weekUsed: () => 100 } as Partial<Ctx>));
    expect(starts(full.actions)).toEqual([]);
  });
});

describe("acquireLock", () => {
  const procs: ChildProcess[] = [];
  afterEach(() => {
    for (const p of procs.splice(0)) p.kill("SIGKILL");
  });
  const lockFile = () => join(root, ".runner", "lock");

  it("writes <root>/.runner/lock with this pid, and the release removes it", async () => {
    const release = await acquireLock(root);

    expect(release).toBeTypeOf("function");
    expect(readFileSync(lockFile(), "utf8").trim()).toBe(String(process.pid));
    await release!();
    expect(existsSync(lockFile())).toBe(false);
    const again = await acquireLock(root);
    expect(again).toBeTypeOf("function");
    await again!();
  });

  it("returns null while a live process holds the lock, and leaves the lock as it is", async () => {
    const release = await acquireLock(root);
    expect(await acquireLock(root)).toBeNull();
    await release!();

    const p = spawn("sleep", ["60"], { stdio: "ignore" });
    procs.push(p);
    await new Promise((ok) => p.once("spawn", ok));
    mkdirSync(join(root, ".runner"), { recursive: true });
    writeFileSync(lockFile(), `${p.pid}\n`);

    expect(await acquireLock(root)).toBeNull();
    expect(readFileSync(lockFile(), "utf8")).toBe(`${p.pid}\n`);
  });

  it("takes over the lock of a dead pid", async () => {
    const p = spawn("true", [], { stdio: "ignore" });
    await new Promise((ok) => p.once("exit", ok));
    mkdirSync(join(root, ".runner"), { recursive: true });
    writeFileSync(lockFile(), `${p.pid}\n`);

    const release = await acquireLock(root);

    expect(release).toBeTypeOf("function");
    expect(readFileSync(lockFile(), "utf8").trim()).toBe(String(process.pid));
    await release!();
  });
});

describe("withDeadline", () => {
  it("gives the result of work that ends in time", async () => {
    await expect(withDeadline(Promise.resolve("done"), 1_000)).resolves.toBe("done");
  });

  it("keeps the error of work that fails in time", async () => {
    await expect(withDeadline(Promise.reject(new Error("boom")), 1_000)).rejects.toThrow("boom");
  });

  it("rejects with PassStuck when the work never ends", async () => {
    await expect(withDeadline(new Promise(() => {}), 10)).rejects.toBeInstanceOf(PassStuck);
  });
});

describe("the sweep's time limit", () => {
  it("is long enough for several large worktrees and ends before the pass does", () => {
    expect(SWEEP_LIMIT_MS).toBeGreaterThan(120_000);
    expect(SWEEP_LIMIT_MS).toBeLessThan(PASS_LIMIT_MS);
  });
});

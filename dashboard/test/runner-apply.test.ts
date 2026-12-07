// runner/apply.ts (JIDOKA-ENXUTO P6): runs ONE action of decide() with injected dependencies. Every Herdr, git and hc
// call is a fake that records what it got; state files and the space map live in a temp workflows folder. The last test
// runs the REAL worktree-sweep.sh on a throwaway repo (fake gh, temp HOME).
import type { ChildProcess } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { basename, join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { spaceName, tabName } from "../lib/herdr";
import { execRun } from "../lib/sources/run";
import { readStates } from "../lib/sources/states";
import { apply } from "../runner/apply";
import { liveProcessIn, realTmp, sweepRepo, SWEEP_SCRIPT, type SweepRepo } from "./runner-fixtures";

type Ctx = Parameters<typeof apply>[1];

const NOW = new Date("2026-12-07T22:30:00Z");
const SP_NEW = "sp00000000000000000000000000000new";
const SP_OLD = "sp00000000000000000000000000000old";
const SP_OTHER = "sp0000000000000000000000000000other";
const TB_PLAN = "tb0001";

const P = "ACM-9800";
const CHILD = "ACM-9801";
const SINGLE = "ACM-9810";
const P_TITLE = "Quotes: move the carrier lines";
const CHILD_TITLE = "Quotes: carrier line component";
const SINGLE_TITLE = "Billing: export the invoices as CSV";

let root: string;
let W: string; // workflows root
let R: string; // the repo's main checkout
let events: string[];
let ctx: Ctx;

function writeState(ticket: string, fields: Record<string, string>) {
  mkdirSync(join(W, ticket), { recursive: true });
  const fm = Object.entries({ ticket, ...fields }).map(([k, v]) => `${k}: ${v}`).join("\n");
  writeFileSync(join(W, ticket, "state.md"), `---\n${fm}\n---\n\n## Log\n\n- 2026-12-01T12:00:00-0300 ready: plan approved\n`);
}

const spacesFile = () => join(W, ".runner", "spaces.json");
const spaces = () => JSON.parse(readFileSync(spacesFile(), "utf8"));
const setSpaces = (map: Record<string, string>) => {
  mkdirSync(join(W, ".runner"), { recursive: true });
  writeFileSync(spacesFile(), JSON.stringify(map));
};
const at = (re: RegExp) => events.findIndex((e) => re.test(e));
const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

beforeEach(() => {
  root = realTmp("jidoka-apply-");
  W = join(root, "workflows");
  R = join(root, "www", "app-alfa");
  mkdirSync(R, { recursive: true });
  vi.stubEnv("JIDOKA_WORKFLOWS", W);
  vi.stubEnv("JIDOKA_HC", "");
  events = [];

  writeState(P, { title: `"${P_TITLE}"`, url: "https://linear.app/acme/project/quotes-0a1b2c", kind: "work_order", shape: "parent", parent: "none", repo: R, status: "running", updated: "2026-12-01T12:00:00-0300" });
  writeState(CHILD, { title: `"${CHILD_TITLE}"`, url: `https://linear.app/acme/issue/${CHILD}/quotes-carrier-line-component`, kind: "work_order", shape: "child", parent: P, depends_on: "none", lead: "none", repo: R, pr: "none", status: "ready", updated: "2026-12-01T12:00:00-0300" });
  writeState(SINGLE, { title: `"${SINGLE_TITLE}"`, url: `https://linear.app/acme/issue/${SINGLE}/billing-export`, kind: "work_order", shape: "single", parent: "none", depends_on: "none", lead: "none", repo: R, pr: "none", status: "ready", updated: "2026-12-01T12:00:00-0300" });

  ctx = {
    workflows: W,
    now: NOW,
    readStates: () => readStates(),
    updateState: vi.fn(async () => {
      events.push("updateState");
    }),
    clientOf: (repo: string | null) => (repo === R ? "claude-acme" : null),
    // P7: the repo's saved post-PR skill (settings.json `repos.<basename>.onPrOpen.skill`); none by default.
    onPrOpen: vi.fn(() => null),
    listAccounts: async () => [
      { name: "claude", configDir: "/Users/dev/.claude" },
      { name: "claude-acme", configDir: "/Users/dev/.claude-acme" },
    ],
    findSession: vi.fn(async () => {
      events.push("findSession");
      return null;
    }),
    listSpaces: vi.fn(async () => []),
    openSpace: vi.fn(async () => {
      events.push("openSpace");
      return { space: SP_NEW, tab: TB_PLAN, terminal: "t1" };
    }),
    openSession: vi.fn(async () => {
      events.push("openSession");
      return { address: "t7", tab: "tb0002" };
    }),
    closeTab: vi.fn(async () => {
      events.push("closeTab");
    }),
    run: vi.fn(async (cmd: string, args: string[]) => {
      events.push([cmd, ...args].join(" "));
      // the origin's default branch, as `symbolic-ref --short refs/remotes/origin/HEAD` (or rev-parse) prints it
      if (args.includes("symbolic-ref") || args.includes("origin/HEAD")) return "origin/main\n";
      return "";
    }),
  } as unknown as Ctx;
});
afterEach(() => {
  vi.unstubAllEnvs();
  rmSync(root, { recursive: true, force: true });
});

const WT = () => `${R}-${CHILD.toLowerCase()}`;
const calls = (fn: unknown) => (fn as ReturnType<typeof vi.fn>).mock.calls;

describe("apply start_lead", () => {
  it("start_lead of a child: worktree, the parent's new space, the state write, then the Lead session, then the placeholder tab closes", async () => {
    await apply({ type: "start_lead", ticket: CHILD }, ctx);

    // (a) looks for a live Lead first
    expect(ctx.findSession).toHaveBeenCalledWith({ ticket: CHILD, role: "lead" });
    // (b) the worktree, as the CTO skill makes it
    const fetch = at(new RegExp(`^git -C ${esc(R)} fetch( -q)? origin$`));
    const add = at(new RegExp(`^git -C ${esc(R)} worktree add --detach ${esc(WT())} origin/main$`));
    expect(fetch).toBeGreaterThan(at(/^findSession$/));
    expect(add).toBeGreaterThan(fetch);
    // (c) the root work order's space, stored in the runner's map
    expect(ctx.openSpace).toHaveBeenCalledWith({ name: spaceName("claude-acme", P_TITLE), folder: R });
    expect(spaces()).toEqual({ [P]: SP_NEW });
    // (d) the state file
    expect(calls(ctx.updateState)).toEqual([
      [
        join(W, CHILD, "state.md"),
        { fields: expect.objectContaining({ lead: "lead-acm-9801", worktree: WT(), status: "running" }), log: "lead started: lead-acm-9801" },
        NOW,
      ],
    ]);
    // (e) the Lead
    expect(ctx.openSession).toHaveBeenCalledTimes(1);
    const s = calls(ctx.openSession)[0][0];
    expect(s).toEqual(
      expect.objectContaining({
        space: SP_NEW,
        role: "lead",
        ticket: CHILD,
        client: "claude-acme",
        name: "lead-acm-9801",
        tab: tabName(CHILD, CHILD_TITLE),
        cwd: WT(),
        configDir: "/Users/dev/.claude-acme",
      }),
    );
    expect(s.agent).toBeFalsy();
    for (const part of [
      CHILD,
      `State file: ${join(W, CHILD, "state.md")}`,
      `Plan: ${join(W, P, "plan.md")}`,
      CHILD_TITLE,
      `https://linear.app/acme/issue/${CHILD}/quotes-carrier-line-component`,
      R,
      WT(),
    ])
      expect(s.prompt).toContain(part);
    expect(s.prompt).not.toMatch(/CTO address/i);
    // (f) the placeholder tab of the new space, after the session opened
    expect(ctx.closeTab).toHaveBeenCalledWith(TB_PLAN);
    // order
    expect(at(/^updateState$/)).toBeGreaterThan(add);
    expect(at(/^openSession$/)).toBeGreaterThan(at(/^updateState$/));
    expect(at(/^openSession$/)).toBeGreaterThan(at(/^openSpace$/));
    expect(at(/^closeTab$/)).toBeGreaterThan(at(/^openSession$/));
  });

  it("a single is its own root: its own plan, its own title for the space, its own map entry", async () => {
    await apply({ type: "start_lead", ticket: SINGLE }, ctx);

    expect(ctx.openSpace).toHaveBeenCalledWith({ name: spaceName("claude-acme", SINGLE_TITLE), folder: R });
    expect(spaces()).toEqual({ [SINGLE]: SP_NEW });
    const s = calls(ctx.openSession)[0][0];
    expect(s.prompt).toContain(`Plan: ${join(W, SINGLE, "plan.md")}`);
    expect(s.cwd).toBe(`${R}-acm-9810`);
  });

  it("reuses the space in the map while the app still has it: no new space, no tab closed", async () => {
    setSpaces({ [P]: SP_OLD, "ACM-9700": SP_OTHER });
    ctx.listSpaces = vi.fn(async () => [{ id: SP_OLD, name: "acme · Quotes", tabs: [{ id: "tb0009", name: "plano", terminals: ["t2"] }] }]);

    await apply({ type: "start_lead", ticket: CHILD }, ctx);

    expect(ctx.openSpace).not.toHaveBeenCalled();
    expect(calls(ctx.openSession)[0][0].space).toBe(SP_OLD);
    expect(ctx.closeTab).not.toHaveBeenCalled();
    expect(spaces()).toEqual({ [P]: SP_OLD, "ACM-9700": SP_OTHER });
  });

  it("opens a new space when the app no longer has the mapped one, and keeps the other entries of the map", async () => {
    setSpaces({ [P]: SP_OLD, "ACM-9700": SP_OTHER });
    ctx.listSpaces = vi.fn(async () => [{ id: SP_OTHER, name: "acme · Other", tabs: [] }]);

    await apply({ type: "start_lead", ticket: CHILD }, ctx);

    expect(ctx.openSpace).toHaveBeenCalledTimes(1);
    expect(spaces()).toEqual({ [P]: SP_NEW, "ACM-9700": SP_OTHER });
    expect(calls(ctx.openSession)[0][0].space).toBe(SP_NEW);
    expect(ctx.closeTab).toHaveBeenCalledWith(TB_PLAN);
  });

  it("reuses a worktree that exists: no worktree add", async () => {
    mkdirSync(WT(), { recursive: true });
    await apply({ type: "start_lead", ticket: CHILD }, ctx);

    expect(at(/worktree add/)).toBe(-1);
    expect(calls(ctx.updateState)[0][1].fields.worktree).toBe(WT());
    expect(ctx.openSession).toHaveBeenCalledTimes(1);
  });

  it("AC17: a live Lead for the ticket: does nothing else", async () => {
    ctx.findSession = vi.fn(async () => "t9");
    await apply({ type: "start_lead", ticket: CHILD }, ctx);

    expect(ctx.run).not.toHaveBeenCalled();
    expect(ctx.updateState).not.toHaveBeenCalled();
    expect(ctx.openSpace).not.toHaveBeenCalled();
    expect(ctx.openSession).not.toHaveBeenCalled();
  });

  it("AC17: when findSession rejects (hc down is not `no session`), rejects and opens nothing", async () => {
    ctx.findSession = vi.fn(async () => {
      throw Object.assign(new Error("spawn hc ENOENT"), { code: "ENOENT" });
    });
    await expect(apply({ type: "start_lead", ticket: CHILD }, ctx)).rejects.toThrow();

    expect(ctx.run).not.toHaveBeenCalled();
    expect(ctx.updateState).not.toHaveBeenCalled();
    expect(ctx.openSpace).not.toHaveBeenCalled();
    expect(ctx.openSession).not.toHaveBeenCalled();
  });

  it("when the worktree step fails: rejects, writes nothing, opens no space and no session", async () => {
    ctx.run = vi.fn(async (cmd: string, args: string[]) => {
      events.push([cmd, ...args].join(" "));
      if (args.includes("worktree")) throw new Error("fatal: invalid reference: origin/main");
      return args.includes("symbolic-ref") || args.includes("origin/HEAD") ? "origin/main\n" : "";
    });
    await expect(apply({ type: "start_lead", ticket: CHILD }, ctx)).rejects.toThrow();

    expect(ctx.updateState).not.toHaveBeenCalled();
    expect(ctx.openSpace).not.toHaveBeenCalled();
    expect(ctx.openSession).not.toHaveBeenCalled();
    expect(existsSync(spacesFile())).toBe(false);
  });

  it("when the space cannot open: rejects, writes nothing and opens no session", async () => {
    ctx.openSpace = vi.fn(async () => {
      throw new Error("herdr-app: no window");
    });
    await expect(apply({ type: "start_lead", ticket: CHILD }, ctx)).rejects.toThrow();

    expect(ctx.updateState).not.toHaveBeenCalled();
    expect(ctx.openSession).not.toHaveBeenCalled();
  });

  it("when openSession fails after the state write: the state gets status ready back with a one-line reason", async () => {
    ctx.openSession = vi.fn(async () => {
      events.push("openSession");
      throw new Error("hc run lead-acm-9801 failed: spawn hc ENOENT\n    at ChildProcess._handle");
    });
    await expect(apply({ type: "start_lead", ticket: CHILD }, ctx)).rejects.toThrow();

    const writes = calls(ctx.updateState);
    expect(writes).toHaveLength(2);
    expect(writes[1][0]).toBe(join(W, CHILD, "state.md"));
    expect(writes[1][1].fields).toEqual({ status: "ready" });
    expect(writes[1][1].log).toMatch(/^lead failed to start: .*ENOENT/);
    expect(writes[1][1].log).not.toMatch(/[\r\n]/);
    expect(writes[1][2]).toBe(NOW);
  });

  it("a work order whose repo has no client: rejects and starts nothing", async () => {
    ctx.clientOf = () => null;
    await expect(apply({ type: "start_lead", ticket: CHILD }, ctx)).rejects.toThrow();

    expect(ctx.updateState).not.toHaveBeenCalled();
    expect(ctx.openSession).not.toHaveBeenCalled();
    expect(at(/worktree add/)).toBe(-1);
  });
});

// The Lead's brief as it is before P7 moves leadPrompt to runner/prompts.ts (safety net): a repo without a saved
// post-PR skill must keep this exact text.
const leadText = (o: { ticket: string; plan: string; title: string; url: string; worktree: string }) => `You are the Lead for ${o.ticket}.
Run /orchestrated-development. Report only through the state file (status and Log); send no message to another session.

Work order: ${o.ticket}
State file: ${join(W, o.ticket, "state.md")}
Plan: ${o.plan}
Title: ${o.title}
URL: ${o.url}
Type: feature
Repo: ${R}
Worktree: ${o.worktree}

Request:
${o.title} ${o.url}

Call workers only as subagents through the Agent tool.
Do not open tabs or start other Leads.
Do not edit files in the main checkout.`;

describe("apply start_lead: the Lead's brief", () => {
  it("the brief of a child, word for word, when its repo has no post-PR skill", async () => {
    await apply({ type: "start_lead", ticket: CHILD }, ctx);

    expect(calls(ctx.openSession)[0][0].prompt).toBe(
      leadText({ ticket: CHILD, plan: join(W, P, "plan.md"), title: CHILD_TITLE, url: `https://linear.app/acme/issue/${CHILD}/quotes-carrier-line-component`, worktree: WT() }),
    );
  });

  it("AC22: a repo with a saved post-PR skill: the brief has `Post-PR skill: /<skill>` right after the Worktree line", async () => {
    const onPrOpen = vi.fn((repo: string) => (repo === R || basename(repo) === "app-alfa" ? "pr-babysit" : null));
    Object.assign(ctx, { onPrOpen });

    await apply({ type: "start_lead", ticket: CHILD }, ctx);

    expect(onPrOpen).toHaveBeenCalled();
    expect(onPrOpen.mock.calls.every(([repo]) => repo === R || repo === "app-alfa")).toBe(true);
    const prompt: string = calls(ctx.openSession)[0][0].prompt;
    const base = leadText({ ticket: CHILD, plan: join(W, P, "plan.md"), title: CHILD_TITLE, url: `https://linear.app/acme/issue/${CHILD}/quotes-carrier-line-component`, worktree: WT() });
    expect(prompt).toBe(base.replace(`Worktree: ${WT()}\n`, `Worktree: ${WT()}\nPost-PR skill: /pr-babysit\n`));
    expect(prompt.match(/^Post-PR skill:/gm)).toHaveLength(1);
  });

  it("AC22: a repo without a saved skill: no `Post-PR skill` line at all (the Lead only reports the PR)", async () => {
    Object.assign(ctx, { onPrOpen: vi.fn(() => null) });

    await apply({ type: "start_lead", ticket: SINGLE }, ctx);

    const prompt: string = calls(ctx.openSession)[0][0].prompt;
    expect(prompt).not.toMatch(/Post-PR skill/i);
    expect(prompt).toBe(leadText({ ticket: SINGLE, plan: join(W, SINGLE, "plan.md"), title: SINGLE_TITLE, url: `https://linear.app/acme/issue/${SINGLE}/billing-export`, worktree: `${R}-acm-9810` }));
  });
});

describe("apply set_status, close_session, sweep_worktrees", () => {
  it("set_status writes the status and the log line through updateState", async () => {
    await apply({ type: "set_status", ticket: P, status: "running", log: "running: first child started" }, ctx);

    expect(calls(ctx.updateState)).toEqual([[join(W, P, "state.md"), { fields: { status: "running" }, log: "running: first child started" }, NOW]]);
  });

  it("close_session runs `hc kill <address>` then `hc rm <address>`, never --force", async () => {
    await apply({ type: "close_session", ticket: CHILD, role: "lead", address: "t7", reason: "done" }, ctx);

    expect(calls(ctx.run)).toEqual([
      ["hc", ["kill", "t7"]],
      ["hc", ["rm", "t7"]],
    ]);
  });

  it("AC18: sweep_worktrees runs skills/jidoka/worktree-sweep.sh on the repo", async () => {
    await apply({ type: "sweep_worktrees", repo: R }, ctx);

    const argv = calls(ctx.run).map(([cmd, args]) => [cmd, ...args].filter((a: string) => a !== "bash"));
    expect(argv).toEqual([[SWEEP_SCRIPT, R]]);
  });
});

describe("AC18: sweep_worktrees with the real script", () => {
  let s: SweepRepo | null = null;
  let p: ChildProcess | null = null;
  afterEach(() => {
    p?.kill("SIGKILL");
    if (s) rmSync(s.root, { recursive: true, force: true });
    s = null;
    p = null;
  });

  it("AC18: a merged worktree with a live process inside stays; a merged idle one goes", async () => {
    s = sweepRepo();
    const busy = s.worktree("acm-9801");
    const idle = s.worktree("acm-9802");
    s.setPrs([
      { branch: "acm-9801", oid: busy.oid },
      { branch: "acm-9802", oid: idle.oid },
    ]);
    p = liveProcessIn(busy.path);
    await new Promise((ok) => p!.once("spawn", ok));
    for (const k of ["PATH", "HOME", "GIT_CONFIG_GLOBAL", "GIT_CONFIG_NOSYSTEM"]) vi.stubEnv(k, s.env[k]!);
    ctx.run = execRun;

    await apply({ type: "sweep_worktrees", repo: s.repo }, ctx);

    expect(existsSync(busy.path)).toBe(true);
    expect(existsSync(idle.path)).toBe(false);
  }, 60_000);
});

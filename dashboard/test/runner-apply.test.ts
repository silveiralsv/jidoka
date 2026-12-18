// runner/apply.ts (JIDOKA-ENXUTO P6): runs ONE action of decide() with injected dependencies. Every Herdr, git and hc
// call is a fake that records what it got; state files and the space map live in a temp workflows folder. The last test
// runs the REAL worktree-sweep.sh on a throwaway repo (fake gh, temp HOME).
import type { ChildProcess } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { basename, join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { openSession, spaceName, tabName } from "../lib/herdr";
import { setRunner } from "../lib/sources/herdr";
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

  // PLANO-SEM-PAI P1: P is a plan record, CHILD a ticket with `plan: P`, SINGLE a ticket with `plan: none`.
  writeState(P, { title: `"${P_TITLE}"`, url: "https://linear.app/acme/project/quotes-0a1b2c", kind: "plan", repo: R, approved: "2026-12-01T12:00:00-0300", closed: "none" });
  writeState(CHILD, { title: `"${CHILD_TITLE}"`, url: `https://linear.app/acme/issue/${CHILD}/quotes-carrier-line-component`, kind: "work_order", plan: P, paused: "none", depends_on: "none", lead: "none", repo: R, pr: "none", status: "ready", updated: "2026-12-01T12:00:00-0300" });
  writeState(SINGLE, { title: `"${SINGLE_TITLE}"`, url: `https://linear.app/acme/issue/${SINGLE}/billing-export`, kind: "work_order", plan: "none", paused: "none", depends_on: "none", lead: "none", repo: R, pr: "none", status: "ready", updated: "2026-12-01T12:00:00-0300" });

  ctx = {
    workflows: W,
    now: NOW,
    readStates: () => readStates(),
    updateState: vi.fn(async () => {
      events.push("updateState");
    }),
    clientOf: (repo: string | null) => (repo === R ? "claude-acme" : null),
    // ACCOUNT-SKILL: the post-PR skill of the Lead's account (readClientSettings().postPrSkill(account, repo)); none by
    // default. `onPrOpen` (the old per-repo hook) stays here only so the other tests run before the change lands.
    postPrSkill: vi.fn(() => null),
    onPrOpen: vi.fn(() => null),
    // P12: the commands that give a client's session its variables (lib/secrets.ts sessionEnvFrom); none by default.
    sessionEnvFrom: vi.fn(async () => ({})),
    listAccounts: async () => [
      { name: "claude", configDir: "/Users/dev/.claude", default: true },
      { name: "claude-acme", configDir: "/Users/dev/.claude-acme", default: false },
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
  it("start_lead of a ticket with a plan: worktree, its OWN new space (as a single's), the state write, then the Lead session, then the placeholder tab closes", async () => {
    await apply({ type: "start_lead", ticket: CHILD }, ctx);

    // (a) looks for a live Lead first
    expect(ctx.findSession).toHaveBeenCalledWith({ ticket: CHILD, role: "lead" });
    // (b) the worktree, as the CTO skill makes it
    const fetch = at(new RegExp(`^git -C ${esc(R)} fetch( -q)? origin$`));
    const add = at(new RegExp(`^git -C ${esc(R)} worktree add --detach ${esc(WT())} origin/main$`));
    expect(fetch).toBeGreaterThan(at(/^findSession$/));
    expect(add).toBeGreaterThan(fetch);
    // (c) the root work order's space, stored in the runner's map
    // PLANO-SEM-PAI P1 (answer 1): the ticket's own space, named and keyed as a single's; never the plan's.
    expect(ctx.openSpace).toHaveBeenCalledWith({ name: spaceName("claude-acme", CHILD_TITLE), folder: R });
    expect(spaces()).toEqual({ [CHILD]: SP_NEW });
    // (d) the state file
    expect(calls(ctx.updateState)).toEqual([
      [
        join(W, CHILD, "state.md"),
        { fields: expect.objectContaining({ lead: "lead-acm-9801", worktree: WT(), account: "claude-acme", status: "running" }), log: "lead started: lead-acm-9801" },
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
    setSpaces({ [CHILD]: SP_OLD, "ACM-9700": SP_OTHER });
    ctx.listSpaces = vi.fn(async () => [{ id: SP_OLD, name: "acme · Quotes", tabs: [{ id: "tb0009", name: "plano", terminals: ["t2"] }] }]);

    await apply({ type: "start_lead", ticket: CHILD }, ctx);

    expect(ctx.openSpace).not.toHaveBeenCalled();
    expect(calls(ctx.openSession)[0][0].space).toBe(SP_OLD);
    expect(ctx.closeTab).not.toHaveBeenCalled();
    expect(spaces()).toEqual({ [CHILD]: SP_OLD, "ACM-9700": SP_OTHER });
  });

  it("opens a new space when the app no longer has the mapped one, and keeps the other entries of the map", async () => {
    setSpaces({ [CHILD]: SP_OLD, "ACM-9700": SP_OTHER });
    ctx.listSpaces = vi.fn(async () => [{ id: SP_OTHER, name: "acme · Other", tabs: [] }]);

    await apply({ type: "start_lead", ticket: CHILD }, ctx);

    expect(ctx.openSpace).toHaveBeenCalledTimes(1);
    expect(spaces()).toEqual({ [CHILD]: SP_NEW, "ACM-9700": SP_OTHER });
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

  it("AC5: through the real openSession, a Lead of the default account has no CLAUDE_CONFIG_DIR= in the `hc run` argv; a Lead of claude-acme has its dir", async () => {
    vi.stubEnv("JIDOKA_HERDR_WAIT_MS", "0");
    vi.stubEnv("JIDOKA_HERDR_APP", "");
    const runs: string[][] = [];
    setRunner(async (cmd, args) => {
      if (cmd === "hc" && args[0] === "run") {
        runs.push(args);
        return JSON.stringify({ address: "t7" });
      }
      if (cmd === "herdr-app" && args[0] === "ls") return JSON.stringify({ spaces: [{ id: SP_NEW, name: "acme · Quotes", tabs: [{ id: "tb0002", name: "1", terminals: [{ terminal: "t7" }] }] }] });
      if (cmd === "herdr-app" && args[0] === "do") return JSON.stringify({ ok: true });
      throw new Error(`unexpected command: ${cmd} ${args.join(" ")}`);
    });
    ctx.openSession = openSession;
    const envOf = (args: string[]) => args.slice(args.indexOf("env"), args.indexOf("claude"));
    try {
      ctx.clientOf = (repo: string | null) => (repo === R ? "claude" : null);
      await apply({ type: "start_lead", ticket: CHILD }, ctx);
      ctx.clientOf = (repo: string | null) => (repo === R ? "claude-acme" : null);
      await apply({ type: "start_lead", ticket: SINGLE }, ctx);
    } finally {
      setRunner(execRun);
    }

    expect(runs).toHaveLength(2);
    expect(runs[0]).toContain("client=claude");
    expect(envOf(runs[0]).some((a) => a.startsWith("CLAUDE_CONFIG_DIR="))).toBe(false);
    expect(envOf(runs[0]).slice(0, 3)).toEqual(["env", "-u", "CLAUDE_CONFIG_DIR"]);
    expect(runs[1]).toContain("client=claude-acme");
    expect(envOf(runs[1])).toContain("CLAUDE_CONFIG_DIR=/Users/dev/.claude-acme");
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

  it("AC22 / ACCOUNT-SKILL: the account's post-PR skill: the brief has `Post-PR skill: /<skill>` right after the Worktree line", async () => {
    const postPrSkill = vi.fn((account: string, repo: string) => (account === "claude-acme" && (repo === R || basename(repo) === "app-alfa") ? "pr-babysit" : null));
    const onPrOpen = vi.fn(() => "acme-release-notes"); // the old per-repo hook: never asked
    Object.assign(ctx, { postPrSkill, onPrOpen });

    await apply({ type: "start_lead", ticket: CHILD }, ctx);

    expect(onPrOpen).not.toHaveBeenCalled();
    expect(postPrSkill).toHaveBeenCalled();
    expect(postPrSkill.mock.calls.every(([account, repo]) => account === "claude-acme" && (repo === R || repo === "app-alfa"))).toBe(true);
    const prompt: string = calls(ctx.openSession)[0][0].prompt;
    const base = leadText({ ticket: CHILD, plan: join(W, P, "plan.md"), title: CHILD_TITLE, url: `https://linear.app/acme/issue/${CHILD}/quotes-carrier-line-component`, worktree: WT() });
    expect(prompt).toBe(base.replace(`Worktree: ${WT()}\n`, `Worktree: ${WT()}\nPost-PR skill: /pr-babysit\n`));
    expect(prompt.match(/^Post-PR skill:/gm)).toHaveLength(1);
  });

  it("AC22 / ACCOUNT-SKILL: an account without a skill: no `Post-PR skill` line at all (the Lead only reports the PR)", async () => {
    Object.assign(ctx, { postPrSkill: vi.fn(() => null), onPrOpen: vi.fn(() => "acme-release-notes") });

    await apply({ type: "start_lead", ticket: SINGLE }, ctx);

    const prompt: string = calls(ctx.openSession)[0][0].prompt;
    expect(prompt).not.toMatch(/Post-PR skill/i);
    expect(prompt).toBe(leadText({ ticket: SINGLE, plan: join(W, SINGLE, "plan.md"), title: SINGLE_TITLE, url: `https://linear.app/acme/issue/${SINGLE}/billing-export`, worktree: `${R}-acm-9810` }));
  });
});

// ACCOUNT-SKILL: the scheduler's Lead gets its account's skill. The ctx's postPrSkill is the REAL reader's
// (readClientSettings().postPrSkill, as runner/main.ts wires it) over a settings.json in the temp workflows root:
// app-alfa -> claude-acme (a skill, and a different legacy value on the repo), app-beta -> claude (no onPrOpen key: the
// repo's legacy value), app-gama -> claude-beta (an explicit none, while the repo has a legacy value).
describe("ACCOUNT-SKILL: start_lead gives the Lead its account's post-PR skill (real reader)", () => {
  const ACCOUNT_OF: Record<string, string> = { "app-alfa": "claude-acme", "app-beta": "claude", "app-gama": "claude-beta" };
  const repoOf = (name: string) => join(root, "www", name);
  const TICKETS: Record<string, string> = { "app-alfa": "ACM-9821", "app-beta": "ACM-9822", "app-gama": "ACM-9823" };

  beforeEach(async () => {
    for (const [name, ticket] of Object.entries(TICKETS)) {
      mkdirSync(repoOf(name), { recursive: true });
      writeState(ticket, { title: `"Ticket of ${name}"`, url: "none", kind: "work_order", shape: "single", parent: "none", depends_on: "none", lead: "none", repo: repoOf(name), pr: "none", status: "ready", updated: "2026-12-01T12:00:00-0300" });
    }
    writeFileSync(
      join(W, "settings.json"),
      JSON.stringify({
        clients: {
          "claude-acme": { repos: [repoOf("app-alfa")], onPrOpen: { skill: "babysit-pr" } },
          claude: { repos: [repoOf("app-beta")] },
          "claude-beta": { repos: [repoOf("app-gama")], onPrOpen: { skill: null } },
        },
        repos: {
          "app-alfa": { onPrOpen: { skill: "acme-release-notes" } },
          "app-beta": { onPrOpen: { skill: "pr-babysit" } },
          "app-gama": { onPrOpen: { skill: "pr-babysit" } },
        },
      }),
    );
    const { readClientSettings } = await import("../lib/client-settings");
    const settings = await readClientSettings();
    Object.assign(ctx, {
      clientOf: (repo: string | null) => (repo ? (ACCOUNT_OF[basename(repo)] ?? null) : null),
      listAccounts: async () => [
        { name: "claude", configDir: "/Users/dev/.claude", default: true },
        { name: "claude-acme", configDir: "/Users/dev/.claude-acme", default: false },
        { name: "claude-beta", configDir: "/Users/dev/.claude-beta", default: false },
      ],
      postPrSkill: settings.postPrSkill,
      // the old per-repo hook, as main.ts wired it before: apply must not take the skill from it any more
      onPrOpen: () => {
        throw new Error("apply read the per-repo post-PR skill");
      },
    });
  });

  const promptOf = async (name: string) => {
    await apply({ type: "start_lead", ticket: TICKETS[name] }, ctx);
    const prompt: string = calls(ctx.openSession)[0][0].prompt;
    return prompt.split("\n").filter((l) => l.startsWith("Post-PR skill:"));
  };

  it("AC-LEAD-ACCOUNT: a repo of an account with a skill: `Post-PR skill: /<account skill>`, not the repo's legacy value", async () => {
    expect(await promptOf("app-alfa")).toEqual(["Post-PR skill: /babysit-pr"]);
  });

  it("AC-LEAD-LEGACY: a repo of an account with no onPrOpen key: the repo's legacy value", async () => {
    expect(await promptOf("app-beta")).toEqual(["Post-PR skill: /pr-babysit"]);
  });

  it("AC-LEAD-NONE: a repo of an account with an explicit none: no `Post-PR skill` line, though the repo has a legacy value", async () => {
    expect(await promptOf("app-gama")).toEqual([]);
    expect(calls(ctx.openSession)[0][0].prompt).not.toMatch(/Post-PR skill/);
  });
});

// P12: a client's Linear token reaches its Lead only through a command the session runs at start (envFrom), never as a
// value in openSession's input. The fake token exists only in a fake error message.
const TOKEN = "test-token-aaaaaaaaWXYZ";
const SECRET_CMD = (account: string) => ["/usr/local/bin/node", "/Users/dev/www/jidoka/bin/jidoka-secret.mjs", "linear", account];
const withToken = vi.fn(async (account: string): Promise<Record<string, string[]>> => (account === "claude-acme" ? { LINEAR_API_KEY: SECRET_CMD(account) } : {}));

describe("apply start_lead: the client's Linear token", () => {
  beforeEach(() => {
    withToken.mockClear();
    Object.assign(ctx, { sessionEnvFrom: withToken });
  });

  it("AC25: the Lead of a client with a token gets the LINEAR_API_KEY command in envFrom, and no LINEAR_API_KEY in env", async () => {
    await apply({ type: "start_lead", ticket: CHILD }, ctx);

    expect(withToken).toHaveBeenCalledWith("claude-acme");
    const s = calls(ctx.openSession)[0][0];
    expect(s.envFrom).toEqual({ LINEAR_API_KEY: SECRET_CMD("claude-acme") });
    expect(s.env?.LINEAR_API_KEY).toBeUndefined();
  });

  it("AC25: the Lead of a client without a token gets no LINEAR_API_KEY in envFrom or env", async () => {
    ctx.clientOf = (repo: string | null) => (repo === R ? "claude" : null);
    await apply({ type: "start_lead", ticket: CHILD }, ctx);

    expect(withToken).toHaveBeenCalledWith("claude");
    expect(withToken).not.toHaveBeenCalledWith("claude-acme");
    const s = calls(ctx.openSession)[0][0];
    expect(s.configDir).toBe("/Users/dev/.claude");
    expect(s.envFrom?.LINEAR_API_KEY).toBeUndefined();
    expect(s.env?.LINEAR_API_KEY).toBeUndefined();
  });

  it("AC23: when openSession rejects with a message that carries a token in KEY=VALUE, the Log reason and the rejection do not", async () => {
    ctx.openSession = vi.fn(async () => {
      throw new Error(`hc run lead-acm-9801 failed: env LINEAR_API_KEY=${TOKEN} claude: spawn hc ENOENT`);
    });
    const err = await apply({ type: "start_lead", ticket: CHILD }, ctx).then(
      () => null,
      (e: unknown) => e as Error,
    );

    expect(err).toBeInstanceOf(Error);
    expect(`${err!.message} ${err!.stack}`).not.toContain(TOKEN);
    const writes = calls(ctx.updateState);
    expect(writes).toHaveLength(2);
    expect(writes[1][1].fields).toEqual({ status: "ready" });
    expect(writes[1][1].log).toMatch(/^lead failed to start: .*ENOENT/);
    expect(JSON.stringify(writes)).not.toContain(TOKEN);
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

  it("AC18: sweep_worktrees runs runner/worktree-sweep.sh on the repo", async () => {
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

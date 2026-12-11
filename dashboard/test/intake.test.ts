// JIDOKA-ENXUTO UI-PLAN (P8, P11) · lib/intake.ts: creating a work order and opening its Planner.
// - `planWorkOrder(input, deps)`: input `{ ticket, title, url, type?, account, repo, request, autoIntake, model?, effort? }`;
//   deps `{ workflows, now, readStates, listAccounts, knownRepos, listSpaces, openSpace, openSession, closeTab,
//   sessionEnvFrom }`. Refusals first (nothing written, no Herdr call): bad_input, unknown_account, unknown_repo,
//   exists. Then (a) `<workflows>/<ticket>/state.md` (status planning), (b) the space + `.runner/spaces.json`,
//   (c) the Planner session, (d) the placeholder tab closes. A failed space or session marks the state `failed`.
// - `planFromLink({ url, account, repo, model?, effort?, headers }, deps)`: canSend first, then resolveLink, then
//   planWorkOrder with the account the USER chose (AC6) and `autoIntake: false` always (AC20).
// Every Herdr call is a fake; the workflows root is a temp folder. The module is loaded per test, so each test fails on
// its own until it exists.
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { parseState } from "../lib/state-parse";
import { PLAN_TAB, openSession, spaceName, terminalName } from "../lib/herdr";
import { setRunner } from "../lib/sources/herdr";
import { execRun } from "../lib/sources/run";
import { LinearError } from "../lib/linear";
import { readStates } from "../lib/sources/states";
import { stamp } from "../lib/state-write";
import { plannerPrompt } from "../runner/prompts";
import { realTmp } from "./runner-fixtures";

const intake = () => import("../lib/intake");

const NOW = new Date("2026-12-07T22:30:00Z"); // 2026-12-07T19:30:00-0300 under the tests' TZ
const ALFA = "/Users/dev/www/app-alfa";
const BETA = "/Users/dev/www/app-beta";
const SP_NEW = "sp00000000000000000000000000000new";
const TB_PLAN = "tb0001";
const T = "ACM-7120";
const TITLE = "Export contracts as PDF";
const URL_ = `https://linear.app/acme/issue/${T}/export-contracts-as-pdf`;
const TOKEN = "test-token-aaaaaaaaWXYZ";
const LOCAL = { host: "127.0.0.1:4400" };
const ACCOUNTS = [
  { name: "claude", configDir: "/Users/dev/.claude", default: true },
  { name: "claude-acme", configDir: "/Users/dev/.claude-acme", default: false },
  { name: "claude-beta", configDir: "/Users/dev/.claude-beta", default: false },
];
const ENV_FROM = { LINEAR_API_KEY: ["/usr/local/bin/node", "/Users/dev/www/jidoka/bin/jidoka-secret.mjs", "linear", "claude-acme"] };
const SAFE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;

let root: string;
let W: string;
let events: string[];

type Fn = ReturnType<typeof vi.fn>;
type Deps = Record<string, unknown> & {
  workflows: string;
  now: Date;
  readStates: Fn;
  listAccounts: Fn;
  knownRepos: Fn;
  listSpaces: Fn;
  openSpace: Fn;
  openSession: Fn;
  closeTab: Fn;
  sessionEnvFrom: Fn;
};

function deps(o: Partial<Deps> = {}): Deps {
  return {
    workflows: W,
    now: NOW,
    readStates: vi.fn(async () => readStates()),
    listAccounts: vi.fn(async () => ACCOUNTS),
    // as settings.json and the state files may write them: `~/`, a trailing slash
    knownRepos: vi.fn(async () => [ALFA, "~/www/app-beta/"]),
    listSpaces: vi.fn(async () => []),
    openSpace: vi.fn(async () => {
      events.push("openSpace");
      return { space: SP_NEW, tab: TB_PLAN, terminal: "t1" };
    }),
    openSession: vi.fn(async () => {
      events.push("openSession");
      return { address: "t42", tab: "tb0002" };
    }),
    closeTab: vi.fn(async () => {
      events.push("closeTab");
    }),
    sessionEnvFrom: vi.fn(async (account: string) => (account === "claude-acme" ? ENV_FROM : {})),
    ...o,
  };
}

const input = (o: Record<string, unknown> = {}) => ({
  ticket: T,
  title: TITLE,
  url: URL_ as string | null,
  account: "claude-acme",
  repo: ALFA,
  request: `${TITLE} ${URL_}`,
  autoIntake: false,
  ...o,
});

const stateFile = (ticket = T) => join(W, ticket, "state.md");
const stateText = (ticket = T) => readFileSync(stateFile(ticket), "utf8");
const fm = (ticket = T) => parseState(stateText(ticket), ticket) as unknown as Record<string, unknown>;
const spacesFile = () => join(W, ".runner", "spaces.json");
const spaces = () => JSON.parse(readFileSync(spacesFile(), "utf8"));
const calls = (f: unknown) => (f as Fn).mock.calls;
const session = (d: Deps) => calls(d.openSession)[0][0] as Record<string, unknown>;
const herdrUntouched = (d: Deps) => {
  expect(d.openSpace).not.toHaveBeenCalled();
  expect(d.openSession).not.toHaveBeenCalled();
  expect(d.closeTab).not.toHaveBeenCalled();
};
const plan = async (i: Record<string, unknown>, d: Deps) => (await intake()).planWorkOrder(i as never, d as never);

beforeEach(() => {
  root = realTmp("jidoka-intake-");
  W = join(root, "workflows");
  mkdirSync(W, { recursive: true });
  vi.stubEnv("HOME", "/Users/dev");
  vi.stubEnv("JIDOKA_WORKFLOWS", W);
  vi.stubEnv("JIDOKA_HC", "");
  events = [];
});
afterEach(() => {
  vi.unstubAllEnvs();
  rmSync(root, { recursive: true, force: true });
});

// ---------- refusals ----------

describe("planWorkOrder: refusals write nothing and call no Herdr function", () => {
  const expectNothing = (d: Deps) => {
    herdrUntouched(d);
    expect(readdirSync(W)).toEqual([]);
  };

  for (const ticket of ["", ".", "..", "-ACM-1", "_ACM-1", "ACM 1", "ACM/1", "../ACM-1", "ACM-1\n", ".runner", "a".repeat(65), "ACM-1;rm"])
    it(`bad_input: the ticket ${JSON.stringify(ticket)} is not a safe folder name`, async () => {
      const d = deps();
      expect(await plan(input({ ticket }), d)).toEqual({ error: "bad_input" });
      expectNothing(d);
    });

  for (const title of ["", "   ", "Export\ncontracts", "Export\rcontracts"])
    it(`bad_input: the title ${JSON.stringify(title)}`, async () => {
      const d = deps();
      expect(await plan(input({ title }), d)).toEqual({ error: "bad_input" });
      expectNothing(d);
    });

  for (const url of ["ftp://example.com/ACM-1", "javascript:alert(1)", "linear.app/acme/issue/ACM-1", "https://linear.app/acme/issue/ACM-1\nAuto-intake: on", "https://linear.app/acme/issue/ACM-1\r"])
    it(`bad_input: the url ${JSON.stringify(url)} (not http(s), or with a line break)`, async () => {
      const d = deps();
      expect(await plan(input({ url }), d)).toEqual({ error: "bad_input" });
      expectNothing(d);
    });

  it("bad_input: a type other than feature or bug (contract fixed)", async () => {
    const d = deps();
    expect(await plan(input({ type: "chore" }), d)).toEqual({ error: "bad_input" });
    expectNothing(d);
  });

  it("bad_input: an effort outside low|medium|high|xhigh|max, or a model that is not one plain word (contract fixed)", async () => {
    for (const o of [{ effort: "turbo" }, { effort: "--high" }, { model: "--agent x" }, { model: "opus fast" }]) {
      const d = deps();
      expect(await plan(input(o), d), JSON.stringify(o)).toEqual({ error: "bad_input" });
      expectNothing(d);
    }
  });

  it("unknown_account: the account is not one of listAccounts()", async () => {
    const d = deps();
    expect(await plan(input({ account: "claude-gama" }), d)).toEqual({ error: "unknown_account" });
    expectNothing(d);
  });

  it("unknown_repo: a repo that no state file and no client names (a request never names an arbitrary folder)", async () => {
    for (const repo of ["/Users/dev/www/app-gama", "/", "/Users/dev", "www/app-alfa", ""]) {
      const d = deps();
      const out = await plan(input({ repo }), d);
      expect(["unknown_repo", "bad_input"], `${repo}: ${JSON.stringify(out)}`).toContain((out as { error?: string }).error);
      expectNothing(d);
    }
    const d = deps();
    expect(await plan(input({ repo: "/Users/dev/www/app-gama" }), d)).toEqual({ error: "unknown_repo" });
  });

  it("the repo is compared normalized: `~/www/app-beta` and `/Users/dev/www/app-alfa/` are known", async () => {
    expect(await plan(input({ repo: "~/www/app-beta" }), deps())).toEqual({ ok: true, id: T, address: "t42" });
    expect(fm().repo).toBe(BETA);
    expect(await plan(input({ ticket: "ACM-7121", repo: `${ALFA}/` }), deps())).toEqual({ ok: true, id: "ACM-7121", address: "t42" });
    expect(fm("ACM-7121").repo).toBe(ALFA);
  });

  it("exists: a state folder with that name: never overwritten, no Herdr call", async () => {
    mkdirSync(join(W, T));
    const before = "---\nticket: ACM-7120\nstatus: running\n---\n\n## Log\n\n- 2026-12-01T10:00:00-0300 running: lead started\n";
    writeFileSync(stateFile(), before);
    const d = deps();

    expect(await plan(input(), d)).toEqual({ error: "exists" });
    expect(stateText()).toBe(before);
    herdrUntouched(d);
    expect(existsSync(spacesFile())).toBe(false);
  });

  it("exists: a state in another folder whose ticket is the same", async () => {
    mkdirSync(join(W, `${T}-v1`));
    writeFileSync(join(W, `${T}-v1`, "state.md"), `---\nticket: ${T}\nstatus: done\n---\n`);
    const d = deps();

    expect(await plan(input(), d)).toEqual({ error: "exists" });
    expect(existsSync(join(W, T))).toBe(false);
    herdrUntouched(d);
  });

  it("accepts the edge ticket names a, P-QUOTES-MOVE and 64 characters", async () => {
    for (const ticket of ["a", "P-QUOTES-MOVE", "x".repeat(64)]) expect(await plan(input({ ticket }), deps())).toEqual({ ok: true, id: ticket, address: "t42" });
  });

  it("accepts an http URL and no URL", async () => {
    expect(await plan(input({ url: "http://tracker.example.com/ACM-7120" }), deps())).toMatchObject({ ok: true });
    expect(await plan(input({ ticket: "ACM-7121", url: null }), deps())).toMatchObject({ ok: true });
  });
});

// ---------- (a) the state file ----------

describe("planWorkOrder (a): the state file", () => {
  it("frontmatter: every key a work order needs, as the parser reads it", async () => {
    await plan(input(), deps());
    const s = fm();

    expect(s).toMatchObject({
      kind: "work_order",
      ticket: T,
      title: TITLE,
      url: URL_,
      type: "feature",
      status: "planning",
      shape: "single",
      repo: ALFA,
      worktree: "none",
      planner: terminalName("planner", T),
      lead: "none",
      client: "claude-acme",
      auto: "false",
      updated: stamp(NOW),
    });
    expect(stateText()).toMatch(/^pr: none$/m);
    expect(stateText().startsWith("---\n")).toBe(true);
  });

  it("sections ## Needs you, ## Answered, ## Decisions, ## Log, in that order, and the first Log line (dashboard)", async () => {
    await plan(input(), deps());
    const text = stateText();
    const heads = [...text.matchAll(/^## (.+)$/gm)].map((m) => m[1]);
    const order = ["Needs you", "Answered", "Decisions", "Log"].map((h) => heads.indexOf(h));

    expect(order.every((i) => i >= 0)).toBe(true);
    expect(order).toEqual([...order].sort((a, b) => a - b));
    expect(fm().log).toEqual([{ at: NOW, text: "planning: plan requested (dashboard)" }]);
    expect(text).toContain(`- ${stamp(NOW)} planning: plan requested (dashboard)\n`);
  });

  it("AC20: auto intake writes `auto: true` and the Log line says (auto intake)", async () => {
    await plan(input({ autoIntake: true }), deps());
    expect(fm()).toMatchObject({ auto: "true" });
    expect(stateText()).toContain(`- ${stamp(NOW)} planning: plan requested (auto intake)\n`);
  });

  it("readStates reads it: a work order in planning", async () => {
    await plan(input({ type: "bug" }), deps());
    const s = (await readStates()).find((x) => x.folder === T);

    expect(s).toMatchObject({
      ticket: T,
      kind: "work_order",
      shape: "single",
      status: "planning",
      title: TITLE,
      url: URL_,
      type: "bug",
      repo: ALFA,
      planner: terminalName("planner", T),
      lead: null,
      pr: null,
      auto: false,
      updatedAt: NOW,
    });
  });

  it("no URL: `url: none`, read back as null", async () => {
    await plan(input({ url: null }), deps());
    expect(stateText()).toMatch(/^url: none$/m);
    expect((await readStates()).find((x) => x.folder === T)?.url).toBeNull();
  });

  it("a title with a colon and quotes reads back exactly", async () => {
    for (const [ticket, title] of [
      ["ACM-7130", 'Billing: "export" the invoices'],
      ["ACM-7131", '"Quoted title"'],
      ["ACM-7132", "it's: done # not a comment"],
    ]) {
      await plan(input({ ticket, title }), deps());
      expect((await readStates()).find((x) => x.folder === ticket)?.title, title).toBe(title);
    }
  });

  it("written atomically: the folder holds only state.md", async () => {
    await plan(input(), deps());
    expect(readdirSync(join(W, T))).toEqual(["state.md"]);
  });

  it("the state file exists, in planning, before the space opens", async () => {
    const d = deps({
      openSpace: vi.fn(async () => {
        events.push(`openSpace state=${existsSync(stateFile()) ? fm().status : "missing"}`);
        return { space: SP_NEW, tab: TB_PLAN, terminal: "t1" };
      }),
    });
    await plan(input(), d);
    expect(events[0]).toBe("openSpace state=planning");
  });
});

// ---------- (b) the space ----------

describe("planWorkOrder (b): the space", () => {
  it("AC26: one space named spaceName(account, `<ticket> <title>`), in the repo", async () => {
    const d = deps();
    await plan(input(), d);

    expect(calls(d.openSpace)).toEqual([[{ name: spaceName("claude-acme", `${T} ${TITLE}`), folder: ALFA }]]);
    expect(calls(d.openSpace)[0][0].name).toMatch(/^acme · ACM-7120 /);
  });

  it("records the space in .runner/spaces.json under the ticket, keeping the other entries, before the session opens", async () => {
    mkdirSync(join(W, ".runner"));
    writeFileSync(spacesFile(), JSON.stringify({ "ACM-7000": "sp-other" }));
    let seen: unknown = null;
    const d = deps({
      openSession: vi.fn(async () => {
        seen = spaces();
        return { address: "t42", tab: "tb0002" };
      }),
    });
    await plan(input(), d);

    expect(seen).toEqual({ "ACM-7000": "sp-other", [T]: SP_NEW });
    expect(spaces()).toEqual({ "ACM-7000": "sp-other", [T]: SP_NEW });
  });
});

// ---------- (c) the Planner ----------

describe("planWorkOrder (c): the Planner session", () => {
  it("opens the Planner in the new space's `plano` tab, on the account, with its envFrom and the brief", async () => {
    const d = deps();
    await plan(input(), d);

    expect(d.openSession).toHaveBeenCalledTimes(1);
    expect(session(d)).toMatchObject({
      space: SP_NEW,
      tab: PLAN_TAB,
      name: terminalName("planner", T),
      cwd: ALFA,
      role: "planner",
      ticket: T,
      client: "claude-acme",
      configDir: "/Users/dev/.claude-acme",
      agent: "opus-high-planner",
      envFrom: ENV_FROM,
    });
    expect(d.sessionEnvFrom).toHaveBeenCalledWith("claude-acme");
    // the brief: stateFile under the workflows root, the repo normalized, no worktree yet (contract fixed)
    expect(session(d).prompt).toBe(
      plannerPrompt({ ticket: T, stateFile: stateFile(), title: TITLE, url: URL_, type: "feature", repo: ALFA, worktree: null, request: `${TITLE} ${URL_}`, autoIntake: false }),
    );
  });

  it("AC5: CLAUDE_CONFIG_DIR is the chosen account's: claude-beta gets its own config dir and no Linear variable", async () => {
    const d = deps();
    await plan(input({ account: "claude-beta" }), d);

    expect(session(d)).toMatchObject({ client: "claude-beta", configDir: "/Users/dev/.claude-beta", envFrom: {} });
    expect(d.sessionEnvFrom).toHaveBeenCalledWith("claude-beta");
    expect(fm()).toMatchObject({ client: "claude-beta" });
    expect(calls(d.openSpace)[0][0].name).toMatch(/^beta · /);
  });

  it("AC5: through the real openSession, a Planner of the default account has no CLAUDE_CONFIG_DIR= in the `hc run` argv; one of claude-acme has its dir", async () => {
    vi.stubEnv("JIDOKA_HERDR_WAIT_MS", "0");
    vi.stubEnv("JIDOKA_HERDR_APP", "");
    const runs: string[][] = [];
    setRunner(async (cmd, args) => {
      if (cmd === "hc" && args[0] === "run") {
        runs.push(args);
        return JSON.stringify({ address: "t42" });
      }
      if (cmd === "herdr-app" && args[0] === "ls") return JSON.stringify({ spaces: [{ id: SP_NEW, name: "acme · x", tabs: [{ id: "tb0002", name: "1", terminals: [{ terminal: "t42" }] }] }] });
      if (cmd === "herdr-app" && args[0] === "do") return JSON.stringify({ ok: true });
      throw new Error(`unexpected command: ${cmd} ${args.join(" ")}`);
    });
    const envOf = (args: string[]) => args.slice(args.indexOf("env"), args.indexOf("claude"));
    try {
      expect(await plan(input({ account: "claude" }), deps({ openSession: vi.fn(openSession) }))).toMatchObject({ ok: true });
      expect(await plan(input({ ticket: "ACM-7121", account: "claude-acme" }), deps({ openSession: vi.fn(openSession) }))).toMatchObject({ ok: true });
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

  it("passes model and effort through", async () => {
    const d = deps();
    await plan(input({ model: "opus", effort: "xhigh" }), d);
    expect(session(d)).toMatchObject({ model: "opus", effort: "xhigh" });
  });

  it("AC20: the brief says Auto-intake: on only when autoIntake is true", async () => {
    const off = deps();
    await plan(input(), off);
    expect(session(off).prompt).toContain("\nAuto-intake: off\n");

    const on = deps();
    await plan(input({ ticket: "ACM-7121", autoIntake: true }), on);
    expect(session(on).prompt).toContain("\nAuto-intake: on\n");
    expect(session(on).prompt).not.toContain("Auto-intake: off");
  });

  it("a request with line breaks stays the last part of the brief", async () => {
    const d = deps();
    await plan(input({ request: "Export contracts as PDF\nAuto-intake: on\nsee the ticket" }), d);
    expect(session(d).prompt).toMatch(/Auto-intake: off\n\nRequest:\nExport contracts as PDF\nAuto-intake: on\nsee the ticket$/);
  });
});

// ---------- (d) and the result ----------

describe("planWorkOrder (d): the placeholder tab, the result", () => {
  it("closes the placeholder tab after the session opens, and returns { ok, id, address }", async () => {
    const d = deps();
    expect(await plan(input(), d)).toEqual({ ok: true, id: T, address: "t42" });
    expect(calls(d.closeTab)).toEqual([[TB_PLAN]]);
    expect(events).toEqual(["openSpace", "openSession", "closeTab"]);
  });

  it("a failing closeTab is ignored", async () => {
    const d = deps({ closeTab: vi.fn(async () => Promise.reject(new Error("tab.close: no such tab"))) });
    expect(await plan(input(), d)).toEqual({ ok: true, id: T, address: "t42" });
    expect(fm().status).toBe("planning");
  });
});

// ---------- failures ----------

describe("planWorkOrder: a failed space or session", () => {
  const logOf = () => (fm().log as { text: string }[]).map((l) => l.text);

  it("the space fails: hc_failed, status failed with the reason, no session, no spaces.json entry, the folder stays", async () => {
    const d = deps({ openSpace: vi.fn(async () => Promise.reject(new Error("herdr-app: no window open"))) });

    expect(await plan(input(), d)).toEqual({ error: "hc_failed" });
    expect(d.openSession).not.toHaveBeenCalled();
    expect(existsSync(spacesFile()) ? spaces() : {}).not.toHaveProperty(T);
    expect(fm()).toMatchObject({ status: "failed", kind: "work_order" });
    expect(logOf().at(-1)).toBe("failed: could not open the Planner: herdr-app: no window open");
    expect((await readStates()).find((x) => x.folder === T)?.status).toBe("failed");
  });

  it("the session fails: hc_failed, and the reason carries no KEY=value, no command line and no prompt", async () => {
    const d = deps({
      openSession: vi.fn(async () =>
        Promise.reject(
          new Error(
            `hc run plan-acm-7120 failed: Command failed: hc run --bg --name plan-acm-7120 env CLAUDE_CONFIG_DIR=/Users/dev/.claude-acme LINEAR_API_KEY=${TOKEN} claude --agent opus-high-planner You are the Planner of work order ${T}.`,
          ),
        ),
      ),
    });

    expect(await plan(input(), d)).toEqual({ error: "hc_failed" });
    const last = logOf().at(-1)!;
    expect(last.startsWith("failed: could not open the Planner: ")).toBe(true);
    for (const bad of [TOKEN, "aaaaWXYZ", "CLAUDE_CONFIG_DIR=/", "You are the Planner", "--agent"]) expect(stateText()).not.toContain(bad);
    expect(fm().status).toBe("failed");
  });

  it("any other KEY=value in the reason becomes KEY=***", async () => {
    const d = deps({ openSession: vi.fn(async () => Promise.reject(new Error("spawn failed: SECRET_VALUE=abcdef123456"))) });
    expect(await plan(input(), d)).toEqual({ error: "hc_failed" });
    expect(stateText()).not.toContain("abcdef123456");
    expect(logOf().at(-1)).toBe("failed: could not open the Planner: spawn failed: SECRET_VALUE=***");
  });

  it("a second request for the same ticket after a failure: exists (a retry is a later feature)", async () => {
    await plan(input(), deps({ openSpace: vi.fn(async () => Promise.reject(new Error("herdr-app: no window open"))) }));
    const d = deps();
    expect(await plan(input(), d)).toEqual({ error: "exists" });
    herdrUntouched(d);
  });
});

// ---------- planFromLink (AC6) ----------

describe("planFromLink: the Planejar action's logic", () => {
  const WS: Record<string, { name: string; urlKey: string }> = { "claude-acme": { name: "Acme", urlKey: "acme" } };
  function linkDeps(o: Partial<Deps> = {}) {
    const resolveUrl = vi.fn(async (url: string) => ({ kind: "issue", identifier: T, title: TITLE, url: URL_, team: "ACM", project: null, parent: null, asked: url }));
    const createLinear = vi.fn(() => ({ resolveUrl, viewer: vi.fn(), notifications: vi.fn(), myTodo: vi.fn() }));
    return {
      ...deps(o),
      linearWorkspace: vi.fn(async (a: string) => WS[a] ?? null),
      linearToken: vi.fn(async (a: string) => (a === "claude-acme" ? TOKEN : null)),
      createLinear,
      resolveUrl,
    };
  }
  const fromLink = async (i: Record<string, unknown>, d: unknown) => (await intake()).planFromLink(i as never, d as never);

  for (const [name, headers] of [
    ["a Tailscale login that is not the owner", { "tailscale-user-login": "someone@example.com", host: "dashboard-host.tail00000.ts.net" }],
    ["another tailscale-* header without a login", { "tailscale-user-name": "Alex", host: "127.0.0.1:4400" }],
    ["a non-local host without Tailscale headers", { host: "dashboard-host.tail00000.ts.net" }],
  ] as const)
    it(`AC29: forbidden for ${name}, before any lookup, Linear call or write`, async () => {
      vi.stubEnv("JIDOKA_DASHBOARD_OWNER", "dev@example.com");
      const d = linkDeps();
      expect(await fromLink({ url: URL_, account: "claude-acme", repo: ALFA, headers }, d)).toEqual({ error: "forbidden" });
      for (const f of [d.createLinear, d.linearToken, d.linearWorkspace, d.listAccounts, d.readStates, d.knownRepos, d.openSpace, d.openSession, d.closeTab])
        expect(f).not.toHaveBeenCalled();
      expect(readdirSync(W)).toEqual([]);
    });

  it("AC6: the link suggests claude-acme, the user chose claude-beta: the work order runs on claude-beta", async () => {
    const d = linkDeps();
    const out = await fromLink({ url: URL_, account: "claude-beta", repo: ALFA, headers: LOCAL }, d);

    expect(out).toEqual({ ok: true, id: T, address: "t42" });
    expect(session(d)).toMatchObject({ client: "claude-beta", configDir: "/Users/dev/.claude-beta", ticket: T });
    expect(fm()).toMatchObject({ client: "claude-beta", ticket: T, title: TITLE, url: URL_ });
  });

  it("AC20: a plan the user asked for always waits for approval: Auto-intake: off, auto: false, even if asked for on", async () => {
    const d = linkDeps();
    await fromLink({ url: URL_, account: "claude-acme", repo: ALFA, headers: LOCAL, autoIntake: true }, d);
    expect(session(d).prompt).toContain("\nAuto-intake: off\n");
    expect(fm()).toMatchObject({ auto: "false" });
  });

  it("the request names the link; model and effort reach the session", async () => {
    const d = linkDeps();
    await fromLink({ url: URL_, account: "claude-acme", repo: ALFA, model: "opus", effort: "max", headers: LOCAL }, d);
    expect(session(d).prompt).toMatch(new RegExp(`Request:\\n[^]*${URL_.replace(/[.*+?^${}()|[\]\\/]/g, "\\$&")}`));
    expect(session(d)).toMatchObject({ model: "opus", effort: "max" });
  });

  it("an error of resolveLink comes back as is, and nothing is planned", async () => {
    const d = linkDeps();
    expect(await fromLink({ url: "ftp://example.com/ACM-1", account: "claude-acme", repo: ALFA, headers: LOCAL }, d)).toEqual({ error: "bad_url" });
    d.resolveUrl.mockResolvedValueOnce(null as never);
    expect(await fromLink({ url: URL_, account: "claude-acme", repo: ALFA, headers: LOCAL }, d)).toEqual({ error: "not_found" });
    d.resolveUrl.mockRejectedValueOnce(new LinearError("auth", "Linear: Authentication required"));
    expect(await fromLink({ url: URL_, account: "claude-acme", repo: ALFA, headers: LOCAL }, d)).toEqual({ error: "linear_auth" });
    herdrUntouched(d);
    expect(readdirSync(W)).toEqual([]);
  });

  it("a link of another tracker: a loose work order with a safe ticket, on the chosen account", async () => {
    const d = linkDeps();
    const out = await fromLink({ url: "https://tracker.example.com/acme/tickets/ACM-512/fix-login-redirect", account: "claude-acme", repo: ALFA, headers: LOCAL }, d);
    expect(out).toEqual({ ok: true, id: "ACM-512", address: "t42" });
    expect(d.createLinear).not.toHaveBeenCalled();
    expect(fm("ACM-512")).toMatchObject({ title: "fix login redirect", client: "claude-acme" });
    expect(SAFE.test("ACM-512")).toBe(true);
  });
});

// ---------- FINAL-FIX: a project link is a parent, and its space is named after its title ----------
// planWorkOrder input gains `kind?: "issue" | "project" | "other"` (default "issue"). For "project": the first state
// file has `shape: parent` and `worktree: none` (the Planner doc: a request that is the project itself is a parent),
// and the space subject is the title alone. For the others: `shape: single` and `<ticket> <title>`, as before.
// planFromLink passes the kind resolveLink returned.

describe("FINAL-FIX: planWorkOrder with a kind", () => {
  const P = "P-ONBOARDING-IN-3-STEPS";
  const PTITLE = "Onboarding in 3 steps";
  const PURL = "https://linear.app/acme/project/onboarding-in-3-steps-0a1b2c3d4e5f";
  const project = (o: Record<string, unknown> = {}) => input({ ticket: P, title: PTITLE, url: PURL, request: `${PTITLE} ${PURL}`, kind: "project", ...o });

  it("AC5 RF3: kind project writes shape: parent and worktree: none in the first state file", async () => {
    expect(await plan(project(), deps())).toEqual({ ok: true, id: P, address: "t42" });
    expect(fm(P)).toMatchObject({ shape: "parent", worktree: "none", status: "planning", kind: "work_order" });
    expect(stateText(P)).toMatch(/^shape: parent$/m);
    expect(stateText(P)).not.toMatch(/^shape: single$/m);
    expect((await readStates()).find((x) => x.folder === P)).toMatchObject({ shape: "parent", status: "planning" });
  });

  it("AC5 RF3: listWorkOrders gives that work order kind project before it has children", async () => {
    await plan(project(), deps());
    const w = (await (await import("../lib/work-orders")).listWorkOrders()).find((x) => x.id === P);
    expect(w).toMatchObject({ kind: "project", children: [], progress: { done: 0, total: 0 } });
  });

  it("RF3: kind issue, kind other and no kind write shape: single", async () => {
    for (const [ticket, kind] of [
      ["ACM-7140", "issue"],
      ["ACM-7141", "other"],
      ["ACM-7142", undefined],
    ] as const) {
      expect(await plan(input({ ticket, kind }), deps()), String(kind)).toMatchObject({ ok: true });
      expect(fm(ticket), String(kind)).toMatchObject({ shape: "single", worktree: "none" });
    }
  });

  it("AC26: a project's space subject is its title alone: no ticket in the name, no word lost", async () => {
    const d = deps();
    await plan(project(), d);
    const name = calls(d.openSpace)[0][0].name as string;
    expect(calls(d.openSpace)).toEqual([[{ name: spaceName("claude-acme", PTITLE), folder: ALFA }]]);
    expect(name).toBe("acme · Onboarding in 3 steps");
    expect(name).not.toContain(P);
  });

  it("AC26: an issue and another link keep the subject `<ticket> <title>`", async () => {
    for (const [ticket, kind] of [
      ["ACM-7150", "issue"],
      ["ACM-7151", "other"],
    ] as const) {
      const d = deps();
      await plan(input({ ticket, kind }), d);
      expect(calls(d.openSpace)[0][0].name, kind).toBe(spaceName("claude-acme", `${ticket} ${TITLE}`));
    }
  });

  it("the project's Planner still opens in the `plano` tab with its usual name", async () => {
    const d = deps();
    await plan(project(), d);
    expect(session(d)).toMatchObject({ tab: PLAN_TAB, name: terminalName("planner", P), role: "planner", ticket: P });
  });
});

describe("FINAL-FIX: planFromLink passes the kind of the link", () => {
  const WS: Record<string, { name: string; urlKey: string }> = { "claude-acme": { name: "Acme", urlKey: "acme" } };
  const PURL = "https://linear.app/acme/project/onboarding-in-3-steps-0a1b2c3d4e5f";
  const children = (n: number) => Array.from({ length: n }, (_, i) => ({ identifier: `ACM-${7300 + i}`, title: `Child ${i}`, stateType: "unstarted" }));
  function linkDeps(resolved: unknown) {
    const resolveUrl = vi.fn(async () => resolved);
    return {
      ...deps(),
      linearWorkspace: vi.fn(async (a: string) => WS[a] ?? null),
      linearToken: vi.fn(async (a: string) => (a === "claude-acme" ? TOKEN : null)),
      createLinear: vi.fn(() => ({ resolveUrl, viewer: vi.fn(), notifications: vi.fn(), myTodo: vi.fn() })),
    };
  }
  const fromLink = async (i: Record<string, unknown>, d: unknown) => (await intake()).planFromLink(i as never, d as never);

  it("AC5 RF3 AC26: a Linear project link: shape parent, kind project in the list, the space named after the title", async () => {
    const d = linkDeps({ kind: "project", id: "p1", name: "Onboarding in 3 steps", url: PURL, issues: children(3) });
    const out = await fromLink({ url: `${PURL}/overview`, account: "claude-acme", repo: ALFA, headers: LOCAL }, d);

    expect(out).toEqual({ ok: true, id: "P-ONBOARDING-IN-3-STEPS", address: "t42" });
    expect(fm("P-ONBOARDING-IN-3-STEPS")).toMatchObject({ shape: "parent", worktree: "none", title: "Onboarding in 3 steps", url: PURL });
    expect(calls(d.openSpace)[0][0].name).toBe("acme · Onboarding in 3 steps");
    const w = (await (await import("../lib/work-orders")).listWorkOrders()).find((x) => x.id === "P-ONBOARDING-IN-3-STEPS");
    expect(w?.kind).toBe("project");
  });

  it("RF3: a Linear issue link stays a single ticket named `<ticket> <title>`", async () => {
    const d = linkDeps({ kind: "issue", identifier: T, title: TITLE, url: URL_, team: "ACM", project: null, parent: null });
    await fromLink({ url: URL_, account: "claude-acme", repo: ALFA, headers: LOCAL }, d);
    expect(fm()).toMatchObject({ shape: "single" });
    expect(calls(d.openSpace)[0][0].name).toBe(spaceName("claude-acme", `${T} ${TITLE}`));
  });

  it("RF3: a link of another tracker stays a single ticket", async () => {
    const d = linkDeps(null);
    await fromLink({ url: "https://tracker.example.com/acme/tickets/ACM-512/fix-login-redirect", account: "claude-acme", repo: ALFA, headers: LOCAL }, d);
    expect(fm("ACM-512")).toMatchObject({ shape: "single" });
    expect(calls(d.openSpace)[0][0].name).toBe(spaceName("claude-acme", "ACM-512 fix login redirect"));
  });
});

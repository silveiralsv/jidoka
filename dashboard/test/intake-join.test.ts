// JIDOKA-FLUXO F2 · a ticket whose parent already has a plan joins it as a child instead of getting a Planner (RF3,
// RF4, AC1, AC2).
// - lib/intake.ts `joinParent(input, parent, deps)`: input as planWorkOrder's (`{ ticket, title, url, account, repo,
//   request, autoIntake, type? }`), `parent` the parent's State (lib/parent-match.ts findParent). Refuses bad input like
//   planWorkOrder (`bad_input`) and a ticket that has a folder or a state (`exists`), writing nothing. Else writes
//   `<workflows>/<ticket>/state.md`: `kind: work_order`, `shape: child`, `parent: <parent ticket>`, `status: ready`,
//   `client: <account>`, `repo:` the PARENT's repo, `auto:` as given, and the Log line
//   `ready: child of <PARENT> (joined after the plan)`. Opens no space, no session, no tab; writes no spaces.json.
//   Result `{ ok: true, id: <ticket>, joined: <parent ticket> }`.
// - `planFromLink`: a link to an issue or story whose parent (parent ticket, Linear project, Shortcut parent story or
//   epic) has a parent work order joins it, on the account the user chose, `auto: false`.
// - The written child is a child for the scheduler: decide() holds it or starts it by its parent's status, and its
//   Lead's brief gets `Plan:` = the parent's plan.md.
// Every Herdr call is a fake; the workflows root is a temp folder. The modules are loaded per test.
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { readStates, type State } from "../lib/sources/states";
import { parseState } from "../lib/state-parse";
import { stamp } from "../lib/state-write";
import { apply } from "../runner/apply";
import { decide } from "../runner/decide";
import { realTmp } from "./runner-fixtures";

const intake = () => import("../lib/intake");
const join_ = async (i: Record<string, unknown>, parent: State | undefined, d: unknown) =>
  ((await intake()) as unknown as { joinParent: (i: unknown, p: unknown, d: unknown) => Promise<unknown> }).joinParent(i, parent, d);
const fromLink = async (i: Record<string, unknown>, d: unknown) => (await intake()).planFromLink(i as never, d as never);

const NOW = new Date("2026-12-07T22:30:00Z");
const ALFA = "/Users/dev/www/app-alfa";
const BETA = "/Users/dev/www/app-beta";
const P = "ACM-9800";
const P_TITLE = "Quotes: move the carrier lines";
const T = "ACM-9801";
const TITLE = "Quotes: carrier line component";
const URL_ = `https://linear.app/acme/issue/${T}/quotes-carrier-line-component`;
const TOKEN = "test-token-aaaaaaaaWXYZ";
const LOCAL = { host: "127.0.0.1:4400" };
const ACCOUNTS = [
  { name: "claude", configDir: "/Users/dev/.claude", default: true },
  { name: "claude-acme", configDir: "/Users/dev/.claude-acme", default: false },
  { name: "claude-beta", configDir: "/Users/dev/.claude-beta", default: false },
];

let root: string;
let W: string;

function deps(o: Record<string, unknown> = {}) {
  return {
    workflows: W,
    now: NOW,
    readStates: vi.fn(async () => readStates()),
    listAccounts: vi.fn(async () => ACCOUNTS),
    knownRepos: vi.fn(async () => [ALFA, BETA]),
    listSpaces: vi.fn(async () => []),
    openSpace: vi.fn(async () => ({ space: "sp00000000000000000000000000000new", tab: "tb0001", terminal: "t1" })),
    openSession: vi.fn(async () => ({ address: "t42", tab: "tb0002" })),
    closeTab: vi.fn(async () => {}),
    sessionEnvFrom: vi.fn(async () => ({})),
    ...o,
  };
}
type Deps = ReturnType<typeof deps>;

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

// A parent work order on disk, as the Planner leaves it.
function writeParent(ticket = P, o: { status?: string; repo?: string; title?: string; folder?: string } = {}) {
  const folder = o.folder ?? ticket;
  mkdirSync(join(W, folder), { recursive: true });
  writeFileSync(
    join(W, folder, "state.md"),
    `---\nticket: ${ticket}\ntitle: "${o.title ?? P_TITLE}"\nurl: none\nkind: work_order\nshape: parent\nparent: none\ndepends_on: none\nrepo: ${o.repo ?? BETA}\nworktree: none\nclient: claude-acme\nstatus: ${o.status ?? "running"}\nupdated: 2026-12-01T12:00:00-0300\n---\n\n## Log\n\n- 2026-12-01T12:00:00-0300 ready: plan approved\n`,
  );
}
const parentState = async (ticket = P) => (await readStates()).find((s) => s.ticket === ticket && s.shape === "parent");

const stateFile = (ticket = T) => join(W, ticket, "state.md");
const stateText = (ticket = T) => readFileSync(stateFile(ticket), "utf8");
const fm = (ticket = T) => parseState(stateText(ticket), ticket) as unknown as Record<string, unknown>;
const child = async (ticket = T) => (await readStates()).find((s) => s.folder === ticket);
const herdrUntouched = (d: Deps) => {
  expect(d.openSpace).not.toHaveBeenCalled();
  expect(d.openSession).not.toHaveBeenCalled();
  expect(d.closeTab).not.toHaveBeenCalled();
  expect(existsSync(join(W, ".runner", "spaces.json"))).toBe(false);
};

beforeEach(() => {
  root = realTmp("jidoka-join-");
  W = join(root, "workflows");
  mkdirSync(W, { recursive: true });
  vi.stubEnv("HOME", "/Users/dev");
  vi.stubEnv("JIDOKA_WORKFLOWS", W);
  vi.stubEnv("JIDOKA_HC", "");
});
afterEach(() => {
  vi.unstubAllEnvs();
  rmSync(root, { recursive: true, force: true });
});

// ---------- joinParent ----------

describe("joinParent: the child state file", () => {
  it("AC1: returns { ok, id, joined } and writes a ready child of the parent, on the parent's repo", async () => {
    writeParent();
    const d = deps();
    expect(await join_(input(), await parentState(), d)).toEqual({ ok: true, id: T, joined: P });

    expect(fm()).toMatchObject({ ticket: T, title: TITLE, url: URL_, kind: "work_order", shape: "child", parent: P, status: "ready", client: "claude-acme", repo: BETA, auto: "false" });
    expect(await child()).toMatchObject({ ticket: T, kind: "work_order", shape: "child", parent: P, status: "ready", repo: BETA, auto: false, dependsOn: [], lead: null, pr: null, updatedAt: NOW });
  });

  it("AC1: the Log line `ready: child of <PARENT> (joined after the plan)`, stamped now", async () => {
    writeParent();
    await join_(input(), await parentState(), deps());
    expect(stateText()).toContain(`- ${stamp(NOW)} ready: child of ${P} (joined after the plan)\n`);
    expect(fm().log).toEqual(expect.arrayContaining([{ at: NOW, text: `ready: child of ${P} (joined after the plan)` }]));
  });

  it("AC1: auto as given: autoIntake true writes auto: true", async () => {
    writeParent();
    await join_(input({ autoIntake: true }), await parentState(), deps());
    expect(fm()).toMatchObject({ auto: "true" });
    expect((await child())?.auto).toBe(true);
  });

  it("AC1: opens no Planner, no space, no tab, and writes no spaces.json; the folder holds only state.md", async () => {
    writeParent();
    const d = deps();
    await join_(input(), await parentState(), d);
    herdrUntouched(d);
    expect(readdirSync(join(W, T))).toEqual(["state.md"]);
  });

  it("a parent named after a Linear project (P-<PROJECT>): parent: P-<PROJECT>", async () => {
    writeParent("P-QUOTES-REDESIGN", { repo: ALFA });
    expect(await join_(input(), await parentState("P-QUOTES-REDESIGN"), deps())).toEqual({ ok: true, id: T, joined: "P-QUOTES-REDESIGN" });
    expect(await child()).toMatchObject({ shape: "child", parent: "P-QUOTES-REDESIGN", repo: ALFA });
  });
});

describe("joinParent: refusals write nothing and call no Herdr function", () => {
  it("exists: a folder with the ticket's name is never overwritten", async () => {
    writeParent();
    mkdirSync(join(W, T));
    writeFileSync(stateFile(), "---\nticket: ACM-9801\nstatus: planning\n---\n");
    const d = deps();
    expect(await join_(input(), await parentState(), d)).toEqual({ error: "exists" });
    expect(stateText()).toBe("---\nticket: ACM-9801\nstatus: planning\n---\n");
    herdrUntouched(d);
  });

  it("exists: a state in another folder whose ticket is the same", async () => {
    writeParent();
    mkdirSync(join(W, `${T}-v1`));
    writeFileSync(join(W, `${T}-v1`, "state.md"), `---\nticket: ${T}\nstatus: running\n---\n`);
    const d = deps();
    expect(await join_(input(), await parentState(), d)).toEqual({ error: "exists" });
    expect(existsSync(join(W, T))).toBe(false);
    herdrUntouched(d);
  });

  for (const [why, o] of [
    ["an unsafe ticket", { ticket: "../ACM-9801" }],
    ["an empty ticket", { ticket: "" }],
    ["an empty title", { title: "  " }],
    ["a title with a line break", { title: "Quotes\nstatus: done" }],
    ["a url that is not http(s)", { url: "ftp://example.com/ACM-9801" }],
  ] as const)
    it(`bad_input: ${why}`, async () => {
      writeParent();
      const d = deps();
      expect(await join_(input(o), await parentState(), d)).toEqual({ error: "bad_input" });
      expect(readdirSync(W)).toEqual([P]);
      herdrUntouched(d);
    });
});

// ---------- the scheduler sees a joined child as a child ----------

describe("a joined child, read back by the scheduler", () => {
  const decideNow = async () =>
    decide({
      states: await readStates(),
      sessions: [],
      prs: {},
      clientOf: (repo) => (repo === BETA ? "claude-acme" : null),
      maxParallel: () => 2,
      weekUsed: () => 10,
    });

  it("AC2: parent running: decide starts the joined child's Lead", async () => {
    writeParent(P, { status: "running" });
    await join_(input(), await parentState(), deps());
    const out = await decideNow();
    expect(out.actions).toEqual([{ type: "start_lead", ticket: T }]);
    expect(out.waiting).toEqual([]);
  });

  it("AC2: parent waiting_approval: the joined child waits with parent_not_approved", async () => {
    writeParent(P, { status: "waiting_approval" });
    await join_(input(), await parentState(), deps());
    const out = await decideNow();
    expect(out.actions).toEqual([]);
    expect(out.waiting).toEqual([{ ticket: T, reason: "parent_not_approved" }]);
  });

  it("the joined child's Lead gets Plan: <workflows>/<PARENT>/plan.md, and runs /orchestrated-development", async () => {
    writeParent(P, { status: "running" });
    await join_(input(), await parentState(), deps());
    const openSession = vi.fn(async (o: { prompt: string }) => (void o, { address: "t7", tab: "tb0002" }));
    const ctx = {
      workflows: W,
      now: NOW,
      readStates: () => readStates(),
      updateState: vi.fn(async () => {}),
      clientOf: (repo: string | null) => (repo === BETA ? "claude-acme" : null),
      postPrSkill: vi.fn(() => null),
      sessionEnvFrom: vi.fn(async () => ({})),
      listAccounts: async () => ACCOUNTS,
      findSession: vi.fn(async () => null),
      listSpaces: vi.fn(async () => []),
      openSpace: vi.fn(async () => ({ space: "sp00000000000000000000000000000new", tab: "tb0001", terminal: "t1" })),
      openSession,
      closeTab: vi.fn(async () => {}),
      run: vi.fn(async (_cmd: string, args: string[]) => (args.includes("symbolic-ref") ? "origin/main\n" : "")),
    };
    await apply({ type: "start_lead", ticket: T }, ctx as never);

    expect(openSession).toHaveBeenCalledTimes(1);
    const { prompt } = openSession.mock.calls[0][0];
    expect(prompt.split("\n")).toContain(`Plan: ${join(W, P, "plan.md")}`);
    expect(prompt.split("\n")).toContain(`State file: ${join(W, T, "state.md")}`);
    expect(prompt).toContain("Run /orchestrated-development.");
    expect(ctx.openSpace).toHaveBeenCalledWith(expect.objectContaining({ folder: BETA }));
  });
});

// ---------- planFromLink: the Plan button joins too ----------

describe("planFromLink: a link whose parent has a plan joins it", () => {
  const WS: Record<string, { name: string; urlKey: string }> = { "claude-acme": { name: "Acme", urlKey: "acme" } };
  function linkDeps(o: { linear?: unknown; shortcut?: unknown } = {}) {
    const linearResolve = vi.fn(async () => o.linear ?? null);
    const shortcutResolve = vi.fn(async () => o.shortcut ?? null);
    return {
      ...deps(),
      linearWorkspace: vi.fn(async (a: string) => WS[a] ?? null),
      linearToken: vi.fn(async (a: string) => (a === "claude-acme" ? TOKEN : null)),
      createLinear: vi.fn(() => ({ resolveUrl: linearResolve, viewer: vi.fn(), notifications: vi.fn(), myTodo: vi.fn() })),
      shortcutWorkspace: vi.fn(async (a: string) => WS[a] ?? null),
      shortcutToken: vi.fn(async (a: string) => (a === "claude-acme" ? TOKEN : null)),
      createShortcut: vi.fn(() => ({ resolveUrl: shortcutResolve, member: vi.fn(), myTodo: vi.fn() })),
    };
  }
  const linearIssue = (o: { parent?: string | null; project?: string | null } = {}) => ({
    kind: "issue",
    identifier: T,
    title: TITLE,
    url: URL_,
    team: "ACM",
    project: o.project ?? null,
    parent: o.parent ?? null,
  });
  const SC_URL = "https://app.shortcut.com/acme/story/101/fix-the-login";
  const scStory = (o: { parent?: string | null; epic?: string | null } = {}) => ({
    kind: "issue",
    identifier: "sc-101",
    title: "Fix the login",
    url: SC_URL,
    parent: o.parent ?? null,
    epic: o.epic ?? null,
  });

  it("AC1: a Linear issue whose parent issue has a parent work order: joins it, no Planner, on the chosen account", async () => {
    writeParent(P, { status: "running", repo: BETA });
    const d = linkDeps({ linear: linearIssue({ parent: P }) });
    const out = await fromLink({ url: URL_, account: "claude-beta", repo: ALFA, headers: LOCAL }, d);

    expect(out).toEqual({ ok: true, id: T, joined: P });
    herdrUntouched(d as unknown as Deps);
    expect(fm()).toMatchObject({ shape: "child", parent: P, status: "ready", client: "claude-beta", repo: BETA, auto: "false" });
  });

  it("AC1: a Linear issue whose project has a parent work order P-<PROJECT>: joins it", async () => {
    writeParent("P-QUOTES-REDESIGN", { status: "waiting_approval", repo: ALFA });
    const d = linkDeps({ linear: linearIssue({ project: "Quotes redesign" }) });
    expect(await fromLink({ url: URL_, account: "claude-acme", repo: ALFA, headers: LOCAL }, d)).toEqual({ ok: true, id: T, joined: "P-QUOTES-REDESIGN" });
    expect(fm()).toMatchObject({ shape: "child", parent: "P-QUOTES-REDESIGN" });
    herdrUntouched(d as unknown as Deps);
  });

  it("AC1: a Shortcut story whose epic has a parent work order sc-epic-<id>: joins it", async () => {
    writeParent("sc-epic-7", { status: "running", repo: ALFA });
    const d = linkDeps({ shortcut: scStory({ epic: "sc-epic-7" }) });
    expect(await fromLink({ url: SC_URL, account: "claude-acme", repo: ALFA, headers: LOCAL }, d)).toEqual({ ok: true, id: "sc-101", joined: "sc-epic-7" });
    expect(fm("sc-101")).toMatchObject({ shape: "child", parent: "sc-epic-7", status: "ready" });
    herdrUntouched(d as unknown as Deps);
  });

  it("AC1: a Shortcut story whose parent story has a parent work order sc-<id>: joins it, over the epic", async () => {
    writeParent("sc-55", { status: "running", repo: ALFA });
    writeParent("sc-epic-7", { status: "running", repo: ALFA });
    const d = linkDeps({ shortcut: scStory({ parent: "sc-55", epic: "sc-epic-7" }) });
    expect(await fromLink({ url: SC_URL, account: "claude-acme", repo: ALFA, headers: LOCAL }, d)).toEqual({ ok: true, id: "sc-101", joined: "sc-55" });
  });

  it("the parent is done: the issue gets a plan of its own, as today (a Planner opens, shape single)", async () => {
    writeParent(P, { status: "done" });
    const d = linkDeps({ linear: linearIssue({ parent: P }) });
    expect(await fromLink({ url: URL_, account: "claude-acme", repo: ALFA, headers: LOCAL }, d)).toEqual({ ok: true, id: T, address: "t42" });
    expect(d.openSession).toHaveBeenCalledTimes(1);
    expect(fm()).toMatchObject({ shape: "single", status: "planning", parent: "none" });
  });

  it("no parent, project or epic: a plan of its own, as today", async () => {
    writeParent(P, { status: "running" });
    const d = linkDeps({ linear: linearIssue() });
    expect(await fromLink({ url: URL_, account: "claude-acme", repo: ALFA, headers: LOCAL }, d)).toEqual({ ok: true, id: T, address: "t42" });
    expect(fm()).toMatchObject({ shape: "single" });
  });

  it("the ticket already has a work order: exists, nothing joined", async () => {
    writeParent(P, { status: "running" });
    mkdirSync(join(W, T));
    writeFileSync(stateFile(), `---\nticket: ${T}\nstatus: planning\n---\n`);
    const d = linkDeps({ linear: linearIssue({ parent: P }) });
    expect(await fromLink({ url: URL_, account: "claude-acme", repo: ALFA, headers: LOCAL }, d)).toEqual({ error: "exists" });
    expect(stateText()).toBe(`---\nticket: ${T}\nstatus: planning\n---\n`);
    herdrUntouched(d as unknown as Deps);
  });

  it("forbidden still comes first: no lookup, no join", async () => {
    vi.stubEnv("JIDOKA_DASHBOARD_OWNER", "dev@example.com");
    writeParent(P, { status: "running" });
    const d = linkDeps({ linear: linearIssue({ parent: P }) });
    expect(await fromLink({ url: URL_, account: "claude-acme", repo: ALFA, headers: { host: "dashboard-host.tail00000.ts.net" } }, d)).toEqual({ error: "forbidden" });
    expect(d.createLinear).not.toHaveBeenCalled();
    expect(existsSync(join(W, T))).toBe(false);
  });
});

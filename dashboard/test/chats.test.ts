// JIDOKA-ENXUTO P9 · lib/chats.ts: the chats of every account (live local Claude terminals of Herdr), the messages of
// one chat (from its transcript, never from the terminal's screen), sending to a chat (with quotes of goal.md/plan.md)
// and opening a new chat. The only API the chat pages call: nobody else runs `hc` for a chat.
// - listChats(): one entry per live local `claude-code` terminal of `hc ls --json`, enriched by `hc get <address> --json`,
//   the status line's session file (<workflows>/.usage/<account>/<session>.json), the state files and the usage rows.
// - getChat(id, { limit }): null unless the id is a listed chat; messages from the transcript, default limit 200.
// - formatMessage(text, quotes): `> <file> · <section>` + `> ` lines per quote, blank line between blocks, text last.
// - sendToChat(...): every refusal before any hc call, then exactly one `hc send <address> <message>`, never --force.
// - openChat(...): every refusal before any command, then the `<client> · chats` space and a `role=chat` session.
// Every command goes through the fake runner of lib/sources/herdr.ts (setRunner): no test touches a live Herdr. Every
// file (homes, transcripts, usage files, state files, settings, secrets) is built in a temp folder.
// The module is loaded per test, so each test fails on its own until lib/chats.ts exists.
import { chmodSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { spaceName, tabName } from "../lib/herdr";
import { setRunner } from "../lib/sources/herdr";
import { NOW, type Run } from "./helpers";

const chats = () => import("../lib/chats");

type Quote = { file: string; section: string; text: string };
type Chat = {
  id: string;
  title: string;
  space: string | null;
  role: "planner" | "lead" | "chat" | null;
  ticket: string | null;
  account: string | null;
  cwd: string | null;
  status: "working" | "waiting" | "idle";
  statusText: string | null;
  context: number | null;
  tokensToday: number;
  lastAt: Date | null;
  session: string | null;
};

const MIN = 60_000;
const ago = (ms: number) => NOW.getTime() - ms;
const iso = (ms: number) => new Date(ms).toISOString();

const SP = "sp00000000000000000000000000000148";
const SP_CHATS = "sp000000000000000000000000000c4a75";
const SP_NEW = "sp00000000000000000000000000000900";
const TB_PLACEHOLDER = "tb0900";
const TB_CHAT = "tb0901";

const S148 = "a1480000-0000-4000-8000-000000000148";
const S310 = "a3100000-0000-4000-8000-000000000310";
const S330 = "a3300000-0000-4000-8000-000000000330";
const S350 = "a3500000-0000-4000-8000-000000000350";
const S300_TRANSCRIPT = "a3000000-0000-4000-8000-000000000300";

const OWNER = "dev@example.com";
const LOCAL = { host: "127.0.0.1:4400" };

const tmp = mkdtempSync(join(tmpdir(), "enxuto-chats-"));
afterAll(() => rmSync(tmp, { recursive: true, force: true }));
let n = 0;
let R = ""; // this test's root
let WF = ""; // JIDOKA_WORKFLOWS
let HOME_DEFAULT = ""; // the `claude` account's config dir
let HOME_ACME = ""; // the `claude-acme` account's config dir

beforeEach(() => {
  R = join(tmp, `t-${++n}`);
  WF = join(R, "claude-workflows");
  HOME_DEFAULT = join(R, "Users/dev/.claude");
  HOME_ACME = join(R, "Users/dev/.claude-acme");
  for (const d of [WF, join(HOME_DEFAULT, "projects"), join(HOME_ACME, "projects")]) mkdirSync(d, { recursive: true });
  vi.stubEnv("HOME", "/Users/dev");
  vi.stubEnv("JIDOKA_WORKFLOWS", WF);
  vi.stubEnv("JIDOKA_CLAUDE_HOMES", `${HOME_DEFAULT},${HOME_ACME}`);
  vi.stubEnv("JIDOKA_SECRETS", join(R, "secrets.json"));
  vi.stubEnv("JIDOKA_DASHBOARD_OWNER", OWNER);
  vi.stubEnv("JIDOKA_HC", "");
  vi.stubEnv("JIDOKA_HERDR_APP", "");
  vi.stubEnv("JIDOKA_HERDR_WAIT_MS", "0");
  // Only Date is fake: "today" is 2026-12-01 at -03:00 (vitest.config.ts sets TZ). Timers stay real.
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(NOW);
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
});

// ---------- files ----------

function write(path: string, text: string) {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, text);
  return path;
}

// The status line's file for one session of one account; returns nothing.
function usageFile(account: string, session: string, u: { at: number; terminal: string; transcript?: string | null; context?: number | null; cwd?: string }) {
  write(
    join(WF, ".usage", account, `${session}.json`),
    JSON.stringify({
      transcript: null,
      cwd: u.cwd ?? null,
      model: "claude-opus-5-5",
      configDir: account === "claude" ? HOME_DEFAULT : HOME_ACME,
      context: null,
      fiveHour: null,
      week: null,
      ...u,
    }),
  );
}

// A work order state file; `asks` are the open items under "## Needs you".
function stateFile(ticket: string, o: { repo: string; status: string; asks?: string[] }) {
  write(
    join(WF, ticket, "state.md"),
    [
      "---",
      `ticket: ${ticket}`,
      `title: "Email: retry the failed sends through SendHub"`,
      "type: feature",
      "kind: work_order",
      "shape: single",
      "depends_on: none",
      "score: none",
      `planner: plan-${ticket.toLowerCase()}`,
      "lead: none",
      `space: ${SP}`,
      `repo: ${o.repo}`,
      `status: ${o.status}`,
      "updated: 2026-12-01T17:00:00-0300",
      "---",
      "",
      "## Needs you",
      "",
      ...(o.asks ?? []).map((a, i) => `- 2026-12-01T17:30:00-0300 · a${i + 1} · decision · ${a}`),
      "",
      "## Answered",
      "",
      "## Log",
      "",
      "- 2026-12-01T16:00:00-0300 planning: Planner started",
      "",
    ].join("\n"),
  );
}

// Claude Code transcript lines.
let uuid = 0;
const line = (type: string, session: string, cwd: string, at: number, extra: Record<string, unknown>) => ({
  type,
  uuid: `uuid-${++uuid}`,
  isSidechain: false,
  sessionId: session,
  cwd,
  timestamp: iso(at),
  ...extra,
});
const userLine = (session: string, cwd: string, at: number, text: string) =>
  line("user", session, cwd, at, { message: { role: "user", content: text } });
const assistantLine = (
  session: string,
  cwd: string,
  at: number,
  id: string,
  block: Record<string, unknown>,
  usage: Record<string, unknown> = { input_tokens: 0, output_tokens: 0 },
) =>
  line("assistant", session, cwd, at, {
    requestId: `req_${id}`,
    message: { id, type: "message", role: "assistant", model: "claude-opus-5-5", content: [block], usage },
  });
const text = (t: string) => ({ type: "text", text: t });
const toolUse = (id: string) => ({ type: "tool_use", id, name: "Bash", input: { command: "pnpm test" } });
const toolResult = (id: string) => ({ type: "tool_result", tool_use_id: id, content: "ok" });

// <configDir>/projects/<slug of cwd>/<session>.jsonl, as Claude Code names it.
const transcriptPath = (configDir: string, cwd: string, session: string) =>
  join(configDir, "projects", cwd.replace(/[^A-Za-z0-9-]/g, "-"), `${session}.jsonl`);
const jsonl = (path: string, lines: object[]) => write(path, lines.map((l) => JSON.stringify(l)).join("\n") + "\n");

// ---------- the world: hc ls, hc get, the files behind them ----------

const CWD_148 = "/Users/dev/www/app-alfa-acm-398";
const CWD_ALFA = "/Users/dev/www/app-alfa";
const CREATED_300 = ago(60 * MIN);

type Term = { ls: Record<string, unknown>; get: Record<string, unknown> | "fail" | null };

// Every terminal of `hc ls --json` (in the real shapes), with its `hc get --json` ("fail": hc get exits 1).
function terminals(): Term[] {
  return [
    {
      // A Lead, working, on the acme account (status line file); ticket ACM-398 has no open ask.
      ls: { address: "t148", agent: "claude-code", cwd: CWD_148, name: "lead-acm-398", state: "live", status: "working", turn: 129, where: "acme · Billing retry flow / ACM-398 send invoice emails" },
      get: {
        address: "t148",
        argv: ["env", "-u", "CLAUDE_CONFIG_DIR", `CLAUDE_CONFIG_DIR=${HOME_ACME}`, "claude", "--effort", "high", "/orchestrated-development ACM-398"],
        created_ms: ago(3 * 60 * MIN),
        cwd: CWD_148,
        labels: { role: "lead", ticket: "ACM-398", client: "claude-acme", "herdr.space": SP, "herdr.tab": "tb148" },
        name: "lead-acm-398",
        state: "live",
        status: { state: "working", msg: "Running the unit tests" },
        title: "✳ ACM-398",
      },
    },
    {
      // A chat on a permission prompt (blocked), default account (no CLAUDE_CONFIG_DIR in argv), no status line file yet.
      ls: { address: "t300", agent: "claude-code", cwd: CWD_ALFA, name: "chat-chat-m1", state: "live", status: "blocked", turn: 4, where: "claude · chats / review the mail-service retry" },
      get: {
        address: "t300",
        argv: ["env", "-u", "CLAUDE_CONFIG_DIR", "claude", "--effort", "high", "Review the mail-service retry"],
        created_ms: CREATED_300,
        cwd: CWD_ALFA,
        labels: { role: "chat", ticket: "chat-m1", client: "claude", "herdr.space": SP_CHATS, "herdr.tab": "tb300" },
        name: "chat-chat-m1",
        state: "live",
        status: { state: "blocked", msg: "Allow Bash(pnpm test)?" },
        title: "✳ Review",
      },
    },
    {
      // A Planner that hc calls idle, but its work order ACM-399 has an open ask: waiting.
      ls: { address: "t310", agent: "claude-code", cwd: CWD_ALFA, name: "plan-acm-399", state: "live", status: "idle", turn: 12, where: "acme · Retry the failed sends / plano" },
      get: {
        address: "t310",
        argv: ["env", `CLAUDE_CONFIG_DIR=${HOME_ACME}`, "claude", "--agent", "opus-high-planner", "ACM-399"],
        created_ms: ago(2 * 60 * MIN),
        cwd: CWD_ALFA,
        labels: { role: "planner", ticket: "ACM-399", client: "claude-acme", "herdr.space": SP, "herdr.tab": "tb310" },
        name: "plan-acm-399",
        state: "live",
        status: { state: "idle", msg: "" },
        title: "✳ Plan",
      },
    },
    {
      // hc says done (idle); `hc get` fails: listed with what `hc ls` gave.
      ls: { address: "t320", agent: "claude-code", cwd: "/Users/dev/www/app-beta", name: "lead-acm-400", state: "live", status: "done", turn: 40, where: "acme · Export the report / ACM-400 export the report" },
      get: "fail",
    },
    {
      // No `where`: the title comes from hc get's title. Default account from its status line file.
      ls: { address: "t330", agent: "claude-code", cwd: "/Users/dev/www/app-gama", state: "live", status: "idle", turn: 2 },
      get: {
        address: "t330",
        argv: ["claude"],
        created_ms: ago(4 * 60 * MIN),
        cwd: "/Users/dev/www/app-gama",
        labels: {},
        name: null,
        state: "live",
        status: { state: "idle" },
        title: "✳ Review the retry queue",
      },
    },
    {
      // A chat, working, newer than t148.
      ls: { address: "t350", agent: "claude-code", cwd: CWD_ALFA, name: "chat-chat-m2", state: "live", status: "working", turn: 3, where: "acme · chats / quick question" },
      get: {
        address: "t350",
        argv: ["env", `CLAUDE_CONFIG_DIR=${HOME_ACME}`, "claude", "Quick question"],
        created_ms: ago(20 * MIN),
        cwd: CWD_ALFA,
        labels: { role: "chat", ticket: "chat-m2", client: "claude-acme", "herdr.space": SP_CHATS, "herdr.tab": "tb350" },
        name: "chat-chat-m2",
        state: "live",
        status: { state: "working", msg: "Reading files" },
        title: "✳ Quick question",
      },
    },
    // Not chats: a shell, a finished Claude terminal, and a Claude terminal of another machine.
    { ls: { address: "t200", agent: "zsh", cwd: "/Users/dev", name: "scratch", state: "live", turn: 1 }, get: { address: "t200", argv: ["/bin/zsh", "-l"], labels: {}, state: "live", status: { state: "idle" } } },
    { ls: { address: "t340", agent: "claude-code", cwd: CWD_ALFA, state: "exited", status: "done", turn: 9, where: "acme · old / old" }, get: null },
    { ls: { address: "mac-two/t3y", agent: "claude-code", cwd: CWD_ALFA, state: "live", status: "working", turn: 7, where: "acme · remote / remote" }, get: null },
  ];
}

// The files behind the terminals: status line files, transcripts (with usage rows) and state files.
function files() {
  const t148 = transcriptPath(HOME_ACME, CWD_148, S148);
  jsonl(t148, [
    userLine(S148, CWD_148, ago(30 * MIN), "Implement ACM-398 in app-alfa."),
    // Today: 100 + 200 + 300 (cache write 5m) + 400 (cache write 1h) = 1000; the cache read is not counted.
    assistantLine(S148, CWD_148, ago(29 * MIN), "msg_A", text("I will start with the tests."), {
      input_tokens: 100,
      output_tokens: 200,
      cache_read_input_tokens: 5000,
      cache_creation: { ephemeral_5m_input_tokens: 300, ephemeral_1h_input_tokens: 400 },
    }),
    assistantLine(S148, CWD_148, ago(29 * MIN), "msg_A", toolUse("toolu_1"), {
      input_tokens: 100,
      output_tokens: 200,
      cache_read_input_tokens: 5000,
      cache_creation: { ephemeral_5m_input_tokens: 300, ephemeral_1h_input_tokens: 400 },
    }),
    line("user", S148, CWD_148, ago(28 * MIN), { message: { role: "user", content: [toolResult("toolu_1")] } }),
    // Today: 10 + 20 = 30.
    assistantLine(S148, CWD_148, ago(10 * MIN), "msg_B", text("The tests fail for the right reason."), { input_tokens: 10, output_tokens: 20 }),
  ]);
  // Yesterday, local day (2026-11-30 23:30 at -03:00, the same UTC day as now): not counted.
  const old = transcriptPath(HOME_ACME, CWD_148, "a1480000-0000-4000-8000-0000000000ff");
  jsonl(old, [
    line("assistant", S148, CWD_148, Date.parse("2026-11-30T23:30:00-03:00"), {
      requestId: "req_old",
      message: { id: "msg_old", type: "message", role: "assistant", model: "claude-opus-5-5", content: [text("Yesterday.")], usage: { input_tokens: 999, output_tokens: 999 } },
    }),
  ]);
  usageFile("claude-acme", S148, { at: ago(5 * MIN), terminal: "t148", transcript: t148, context: 42.5, cwd: CWD_148 });

  // t300: no status line file; its transcript is found by account, cwd and creation time.
  jsonl(transcriptPath(HOME_DEFAULT, CWD_ALFA, S300_TRANSCRIPT), [
    userLine(S300_TRANSCRIPT, CWD_ALFA, CREATED_300 + 2000, "Review the mail-service retry"),
    assistantLine(S300_TRANSCRIPT, CWD_ALFA, CREATED_300 + 4000, "msg_C", text("I need to run the tests."), { input_tokens: 5, output_tokens: 5 }),
  ]);

  usageFile("claude-acme", S310, { at: ago(1 * MIN), terminal: "t310", context: 12, cwd: CWD_ALFA });
  usageFile("claude", S330, { at: ago(2 * 60 * MIN), terminal: "t330", context: 10, cwd: "/Users/dev/www/app-gama" });
  usageFile("claude-acme", S350, { at: ago(30 * 1000), terminal: "t350", context: 3, cwd: CWD_ALFA });
  // t350 today: 7 + 3 = 10.
  jsonl(transcriptPath(HOME_ACME, CWD_ALFA, S350), [
    userLine(S350, CWD_ALFA, ago(2 * MIN), "Quick question"),
    assistantLine(S350, CWD_ALFA, ago(1 * MIN), "msg_D", text("Sure."), { input_tokens: 7, output_tokens: 3 }),
  ]);

  stateFile("ACM-398", { repo: CWD_ALFA, status: "running" });
  stateFile("ACM-399", { repo: CWD_ALFA, status: "planning", asks: ["retry through SendHub or Herald first?"] });
}

type Call = { cmd: string; args: string[] };

// A fake runner over `list`: hc ls / get / send / run, herdr-app ls / do. Every call is pushed to the returned array.
function fake(
  list: Term[] = terminals(),
  o: {
    ls?: "fail";
    send?: "fail";
    run?: "fail";
    spaces?: { id: string; name: string }[];
    spaceNew?: "fail";
  } = {},
) {
  const calls: Call[] = [];
  let ranIn: string | null = null; // the herdr.space label of the last `hc run`: its tab TB_CHAT holds t901 from then on
  const run: Run = async (cmd, args) => {
    calls.push({ cmd, args });
    if (cmd === "hc") {
      if (args[0] === "ls") {
        if (o.ls) throw Object.assign(new Error("hc: cannot connect to the herdr-core server"), { code: 1 });
        return JSON.stringify({ hidden_finished: 1, machines: [{ name: "mac-two", state: "connected" }], terminals: list.map((t) => t.ls) });
      }
      if (args[0] === "get") {
        if (args[1] === "t901") return JSON.stringify({ address: "t901", labels: { "herdr.tab": TB_CHAT }, state: "live", status: { state: "working" } });
        const t = list.find((x) => x.ls.address === args[1]);
        if (!t || !t.get || t.get === "fail") throw Object.assign(new Error(`hc: no terminal ${args[1]}`), { code: 1 });
        return JSON.stringify(t.get);
      }
      if (args[0] === "send") {
        if (o.send) throw Object.assign(new Error("hc: the terminal is waiting on a dialog"), { code: 1 });
        return "";
      }
      if (args[0] === "run") {
        if (o.run) throw Object.assign(new Error("hc: name is taken"), { code: 1 });
        ranIn = args.find((a) => a.startsWith("herdr.space="))?.slice("herdr.space=".length) ?? null;
        return JSON.stringify({ address: "t901" });
      }
    }
    if (cmd === "herdr-app") {
      if (args[0] === "ls") {
        // As the app lists them: the new chat's tab (still named "1") in the space it was started in.
        const tab = { id: TB_CHAT, name: "1", terminals: [{ terminal: "t901" }] };
        const spaces = (o.spaces ?? []).map((s) => ({ ...s, tabs: s.id === ranIn ? [tab] : [] }));
        if (ranIn && !spaces.some((s) => s.id === ranIn)) spaces.push({ id: ranIn, name: "new", tabs: [tab] });
        return JSON.stringify({ spaces });
      }
      if (args[0] === "do" && args[1] === "space.new") {
        if (o.spaceNew) return JSON.stringify({ error: "folder does not exist" });
        return JSON.stringify({ space: SP_NEW, tab: TB_PLACEHOLDER, terminal: "t900" });
      }
      if (args[0] === "do" && (args[1] === "tab.rename" || args[1] === "tab.close")) return JSON.stringify({ ok: true });
    }
    throw new Error(`unexpected command: ${cmd} ${args.join(" ")}`);
  };
  setRunner(run);
  return calls;
}

const byId = (list: Chat[]) => Object.fromEntries(list.map((c) => [c.id, c]));

// ---------- listChats ----------

describe("listChats", () => {
  it("RF7: one entry per live local claude-code terminal; shells, finished terminals and other machines are left out", async () => {
    files();
    fake();
    const list = (await (await chats()).listChats()) as Chat[];
    expect(list.map((c) => c.id).sort()).toEqual(["t148", "t300", "t310", "t320", "t330", "t350"]);
  });

  it("RNF1: a terminal of another machine is never read: no hc call names its address", async () => {
    files();
    const calls = fake();
    await (await chats()).listChats();
    for (const c of calls) expect(c.args).not.toContain("mac-two/t3y");
  });

  it("RF7: the full entry of a Lead: tab name as title, space, labels, account and context of its session file", async () => {
    files();
    fake();
    const c = byId((await (await chats()).listChats()) as Chat[]).t148;
    expect(c).toEqual({
      id: "t148",
      title: "ACM-398 send invoice emails",
      space: "acme · Billing retry flow",
      role: "lead",
      ticket: "ACM-398",
      account: "claude-acme",
      cwd: CWD_148,
      status: "working",
      statusText: "Running the unit tests",
      blocked: false,
      context: 42.5,
      tokensToday: 1030,
      lastAt: new Date(ago(5 * MIN)),
      session: S148,
    });
  });

  it("AC14: context is the context_window.used_percentage the status line wrote for the terminal's session", async () => {
    files();
    fake();
    const list = byId((await (await chats()).listChats()) as Chat[]);
    expect(list.t148.context).toBe(42.5);
    expect(list.t310.context).toBe(12);
    expect(list.t330.context).toBe(10);
  });

  it("AC14: without a session file, context, session and lastAt are null and tokensToday is 0", async () => {
    files();
    fake();
    const c = byId((await (await chats()).listChats()) as Chat[]).t300;
    expect(c).toMatchObject({ context: null, session: null, lastAt: null, tokensToday: 0 });
  });

  it("RF8: tokensToday sums input + output + cache-write tokens of the session's rows of today (local day), each response once", async () => {
    files();
    fake();
    const list = byId((await (await chats()).listChats()) as Chat[]);
    // t148: 1000 (msg_A, two lines, counted once, cache read left out) + 30 (msg_B); yesterday's 1998 left out.
    expect(list.t148.tokensToday).toBe(1030);
    // t350: only its own session's rows.
    expect(list.t350.tokensToday).toBe(10);
  });

  it("RF7: status is working when hc says working, waiting when hc says blocked, else idle", async () => {
    files();
    fake();
    const list = byId((await (await chats()).listChats()) as Chat[]);
    expect(list.t148.status).toBe("working");
    expect(list.t350.status).toBe("working");
    expect(list.t300.status).toBe("waiting"); // blocked: a permission prompt
    expect(list.t320.status).toBe("idle"); // done
    expect(list.t330.status).toBe("idle");
  });

  it("RF7: a terminal whose work order has an open ask is waiting, even when hc says idle", async () => {
    files();
    fake();
    expect(byId((await (await chats()).listChats()) as Chat[]).t310.status).toBe("waiting");
  });

  it("RF7: an idle terminal whose work order has no open ask stays idle", async () => {
    files();
    stateFile("ACM-399", { repo: CWD_ALFA, status: "planning" }); // the ask is gone
    fake();
    expect(byId((await (await chats()).listChats()) as Chat[]).t310.status).toBe("idle");
  });

  it("RF7: statusText is hc's status.msg; null when hc get fails", async () => {
    files();
    fake();
    const list = byId((await (await chats()).listChats()) as Chat[]);
    expect(list.t300.statusText).toBe("Allow Bash(pnpm test)?");
    expect(list.t350.statusText).toBe("Reading files");
    expect(list.t320.statusText).toBeNull();
    expect(list.t330.statusText).toBeNull(); // no msg
  });

  it("RF7: sorted waiting, then working, then idle; inside each, newest lastAt first and no lastAt last", async () => {
    files();
    fake();
    const list = (await (await chats()).listChats()) as Chat[];
    expect(list.map((c) => c.id)).toEqual(["t310", "t300", "t350", "t148", "t330", "t320"]);
  });

  it("RF7: title is the tab name of `where`, else hc get's title, else the terminal's name, else the address", async () => {
    files();
    const base = terminals();
    const t330 = base.find((t) => t.ls.address === "t330")!;
    const named: Term = { ls: { address: "t360", agent: "claude-code", cwd: CWD_ALFA, name: "chat-chat-m3", state: "live", status: "idle", turn: 1 }, get: "fail" };
    const bare: Term = { ls: { address: "t370", agent: "claude-code", cwd: CWD_ALFA, state: "live", status: "idle", turn: 1 }, get: "fail" };
    fake([base[0], t330, named, bare]);
    const list = byId((await (await chats()).listChats()) as Chat[]);
    expect(list.t148).toMatchObject({ title: "ACM-398 send invoice emails", space: "acme · Billing retry flow" });
    expect(list.t330).toMatchObject({ title: "✳ Review the retry queue", space: null });
    expect(list.t360).toMatchObject({ title: "chat-chat-m3", space: null });
    expect(list.t370).toMatchObject({ title: "t370", space: null });
  });

  // Herdr names a tab the user opened by hand with a bare number ("1", "2", "7"): that name says nothing, so the title
  // falls back to the terminal's own title, then its hc name, then `<space> · <tab number>`.
  describe("a tab whose name is only digits (opened by hand in Herdr)", () => {
    const numbered = (address: string, where: string, o: { name?: string; title?: string; get?: "fail" } = {}): Term => ({
      ls: { address, agent: "claude-code", cwd: CWD_ALFA, ...(o.name ? { name: o.name } : {}), state: "live", status: "idle", turn: 1, where },
      get:
        o.get ??
        ({ address, argv: ["claude"], cwd: CWD_ALFA, labels: {}, name: o.name ?? null, state: "live", status: { state: "idle" }, title: o.title ?? "" } as Record<string, unknown>),
    });
    const list = async (terms: Term[]) => {
      files();
      fake(terms);
      return byId((await (await chats()).listChats()) as Chat[]);
    };

    it("RF7: a numbered tab with a terminal title gets the terminal title", async () => {
      const l = await list([numbered("t380", "app-alfa / 2", { name: "chat-chat-m5", title: "✳ Issues of the project" })]);
      expect(l.t380).toMatchObject({ title: "✳ Issues of the project", space: "app-alfa" });
    });

    it("RF7: a numbered tab without a terminal title gets the terminal's hc name", async () => {
      const l = await list([numbered("t381", "app-alfa / 7", { name: "chat-chat-m6" })]);
      expect(l.t381).toMatchObject({ title: "chat-chat-m6", space: "app-alfa" });
    });

    it("RF7: a numbered tab with neither gets `<space> · <tab number>`, so two numbered tabs in different spaces differ", async () => {
      const l = await list([numbered("t382", "app-alfa / 2", { get: "fail" }), numbered("t383", "app-beta / 2")]);
      expect(l.t382).toMatchObject({ title: "app-alfa · 2", space: "app-alfa" });
      expect(l.t383).toMatchObject({ title: "app-beta · 2", space: "app-beta" });
    });

    it("RF7: a tab name that is not only digits wins over the terminal title", async () => {
      const l = await list([
        numbered("t384", "app-alfa / ACM-398 send invoice emails", { name: "lead-acm-398", title: "✳ ACM-398" }),
        numbered("t385", "app-alfa / 2nd try", { title: "✳ Retry" }),
      ]);
      expect(l.t384).toMatchObject({ title: "ACM-398 send invoice emails", space: "app-alfa" });
      expect(l.t385).toMatchObject({ title: "2nd try", space: "app-alfa" });
    });
  });

  it("RF7: role and ticket come from the labels; a terminal without labels has null for both", async () => {
    files();
    fake();
    const list = byId((await (await chats()).listChats()) as Chat[]);
    expect(list.t148).toMatchObject({ role: "lead", ticket: "ACM-398" });
    expect(list.t300).toMatchObject({ role: "chat", ticket: "chat-m1" });
    expect(list.t310).toMatchObject({ role: "planner", ticket: "ACM-399" });
    expect(list.t330).toMatchObject({ role: null, ticket: null });
  });

  // P13 (RF16): the coordinator role is gone. A terminal still labelled `role=cto` (started before the cutover) is a chat
  // without a role, like any role outside planner, lead and chat.
  it("RF7: a role outside planner, lead and chat is null, the old `cto` label included", async () => {
    files();
    const base = terminals()[4]; // t330
    const cto: Term = { ls: { ...base.ls, address: "t380" }, get: { ...(base.get as object), address: "t380", labels: { role: "cto", "herdr.space": SP } } };
    const odd: Term = { ls: { ...base.ls, address: "t381" }, get: { ...(base.get as object), address: "t381", labels: { role: "reviewer" } } };
    fake([cto, odd]);
    const list = byId((await (await chats()).listChats()) as Chat[]);
    expect(list.t380.role).toBeNull();
    expect(list.t381.role).toBeNull();
  });

  it("RF7: account from the session file first, else CLAUDE_CONFIG_DIR of argv through listAccounts, else `claude` when argv has none", async () => {
    files();
    fake();
    const list = byId((await (await chats()).listChats()) as Chat[]);
    expect(list.t148.account).toBe("claude-acme"); // session file
    expect(list.t330.account).toBe("claude"); // session file in the `claude` folder, argv without the variable
    expect(list.t300.account).toBe("claude"); // no session file, argv without the variable
  });

  it("RF7: without a session file, CLAUDE_CONFIG_DIR in argv names the account; an unknown config dir gives null", async () => {
    files();
    const t300 = terminals()[1];
    const acme: Term = { ls: { ...t300.ls, address: "t390" }, get: { ...(t300.get as object), address: "t390", argv: ["env", `CLAUDE_CONFIG_DIR=${HOME_ACME}`, "claude", "hi"] } };
    const unknown: Term = {
      ls: { ...t300.ls, address: "t391" },
      get: { ...(t300.get as object), address: "t391", argv: ["env", "CLAUDE_CONFIG_DIR=/Users/dev/.claude-old", "claude", "hi"] },
    };
    fake([acme, unknown]);
    const list = byId((await (await chats()).listChats()) as Chat[]);
    expect(list.t390.account).toBe("claude-acme");
    expect(list.t391.account).toBeNull();
  });

  it("RF7: a terminal whose hc get fails is listed from hc ls: cwd and title kept; role, ticket and account null", async () => {
    files();
    fake();
    const c = byId((await (await chats()).listChats()) as Chat[]).t320;
    expect(c).toMatchObject({
      id: "t320",
      title: "ACM-400 export the report",
      space: "acme · Export the report",
      cwd: "/Users/dev/www/app-beta",
      role: null,
      ticket: null,
      account: null,
      status: "idle",
      statusText: null,
    });
  });

  it("T5: when hc ls fails, listChats gives [] and does not throw", async () => {
    files();
    fake(terminals(), { ls: "fail" });
    expect(await (await chats()).listChats()).toEqual([]);
  });

  it("RF7: listChats only reads: hc ls and hc get, never send, run, read or kill", async () => {
    files();
    const calls = fake();
    await (await chats()).listChats();
    for (const c of calls) {
      expect(c.cmd).toBe("hc");
      expect(["ls", "get"]).toContain(c.args[0]);
    }
  });
});

// ---------- getChat ----------

describe("getChat", () => {
  it("AC11: the messages of a chat are the text messages of its transcript, without tool calls", async () => {
    files();
    fake();
    const r = await (await chats()).getChat("t148");
    expect(r).not.toBeNull();
    expect(r!.messages.map((m: { role: string; text: string }) => ({ role: m.role, text: m.text }))).toEqual([
      { role: "user", text: "Implement ACM-398 in app-alfa." },
      { role: "assistant", text: "I will start with the tests." },
      { role: "assistant", text: "The tests fail for the right reason." },
    ]);
  });

  it("AC11: chat is the same entry listChats gives for that id", async () => {
    files();
    fake();
    const m = await chats();
    const fromList = byId((await m.listChats()) as Chat[]).t148;
    fake();
    expect((await m.getChat("t148"))!.chat).toEqual(fromList);
  });

  it("AC11: the transcript of the session file wins over the one findTranscript would pick", async () => {
    files();
    // A newer-looking file in the same project folder, started right after the terminal: findTranscript's pick.
    jsonl(transcriptPath(HOME_ACME, CWD_148, "decoy000-0000-4000-8000-000000000000"), [
      userLine("decoy000-0000-4000-8000-000000000000", CWD_148, ago(3 * 60 * MIN) + 1000, "Decoy message."),
    ]);
    fake();
    const r = await (await chats()).getChat("t148");
    expect(r!.messages.map((m: { text: string }) => m.text)).not.toContain("Decoy message.");
    expect(r!.messages[0].text).toBe("Implement ACM-398 in app-alfa.");
  });

  it("AC11: without a session file, the transcript is found by the account's config dir, the cwd and hc's created_ms", async () => {
    files();
    fake();
    const r = await (await chats()).getChat("t300");
    expect(r!.chat.id).toBe("t300");
    expect(r!.messages.map((m: { role: string; text: string }) => ({ role: m.role, text: m.text }))).toEqual([
      { role: "user", text: "Review the mail-service retry" },
      { role: "assistant", text: "I need to run the tests." },
    ]);
  });

  it("AC11: at most the last 200 messages by default; opts.limit keeps the last n", async () => {
    files();
    const path = transcriptPath(HOME_ACME, CWD_148, S148);
    jsonl(
      path,
      Array.from({ length: 205 }, (_, i) => userLine(S148, CWD_148, ago(60 * MIN) + i * 1000, `message ${i + 1}`)),
    );
    fake();
    const m = await chats();
    const all = (await m.getChat("t148"))!.messages;
    expect(all).toHaveLength(200);
    expect(all[0].text).toBe("message 6");
    expect(all[all.length - 1].text).toBe("message 205");
    fake();
    expect((await m.getChat("t148", { limit: 3 }))!.messages.map((x: { text: string }) => x.text)).toEqual([
      "message 203",
      "message 204",
      "message 205",
    ]);
  });

  it("T5: no transcript yet (the chat just opened): messages is []", async () => {
    files();
    fake();
    const r = await (await chats()).getChat("t330"); // no transcript in the session file, none in its project folder
    expect(r).not.toBeNull();
    expect(r!.chat.id).toBe("t330");
    expect(r!.messages).toEqual([]);
  });

  it("T5: a chat whose hc get fails still opens, with no messages", async () => {
    files();
    fake();
    const r = await (await chats()).getChat("t320");
    expect(r!.chat.id).toBe("t320");
    expect(r!.messages).toEqual([]);
  });

  it("obstacle: getChat never reads the terminal's screen (no `hc read`)", async () => {
    files();
    const calls = fake();
    const m = await chats();
    for (const id of ["t148", "t300", "t330"]) await m.getChat(id);
    expect(calls.filter((c) => c.args[0] === "read")).toEqual([]);
    for (const c of calls) expect(["ls", "get"]).toContain(c.args[0]);
  });

  it("RNF1: null for an id that is not a live local Claude terminal; an unknown id never reaches hc", async () => {
    files();
    const m = await chats();
    for (const id of ["t999", "mac-two/t3y", "t148 --force", "--help", "", "../t148"]) {
      const calls = fake();
      expect(await m.getChat(id)).toBeNull();
      for (const c of calls) expect(c.args).not.toContain(id);
    }
    for (const id of ["t200", "t340"]) {
      fake();
      expect(await m.getChat(id)).toBeNull(); // a shell, a finished terminal
    }
  });

  it("T5: getChat is null when hc ls fails", async () => {
    files();
    fake(terminals(), { ls: "fail" });
    expect(await (await chats()).getChat("t148")).toBeNull();
  });
});

// ---------- formatMessage ----------

const PLAN_QUOTE: Quote = { file: "plan.md", section: "T3 · Contracts", text: "Quote: sent text = file, section, excerpt, then the message." };
const GOAL_QUOTE: Quote = { file: "goal.md", section: "RF6", text: "The sent message carries the file, the section and the excerpt." };

describe("formatMessage", () => {
  it("AC8: one quote is `> <file> · <section>`, then `> <excerpt>`, a blank line, then the message", async () => {
    const { formatMessage } = await chats();
    expect(formatMessage("Is the quote format still right?", [PLAN_QUOTE])).toBe(
      "> plan.md · T3 · Contracts\n> Quote: sent text = file, section, excerpt, then the message.\n\nIs the quote format still right?",
    );
  });

  it("AC9: two quotes go in the same message, in order, one blank line between blocks", async () => {
    const { formatMessage } = await chats();
    const out = formatMessage("Do both still hold?", [GOAL_QUOTE, PLAN_QUOTE]);
    expect(out).toBe(
      [
        "> goal.md · RF6",
        "> The sent message carries the file, the section and the excerpt.",
        "",
        "> plan.md · T3 · Contracts",
        "> Quote: sent text = file, section, excerpt, then the message.",
        "",
        "Do both still hold?",
      ].join("\n"),
    );
    expect(out.split("\n").filter((l: string) => /^> (goal|plan)\.md/.test(l))).toHaveLength(2);
  });

  it("AC8: every line of a quote is prefixed with `> `; the excerpt is trimmed and its inner blank lines stay as `>`", async () => {
    const { formatMessage } = await chats();
    const q = { file: "plan.md", section: "T5", text: "\n\n  First line.\n  indented line\n\nLast line.  \n\n" };
    expect(formatMessage("ok", [q])).toBe("> plan.md · T5\n> First line.\n>   indented line\n>\n> Last line.\n\nok");
  });

  it("AC8: line breaks in the section collapse to one space; the section is trimmed", async () => {
    const { formatMessage } = await chats();
    expect(formatMessage("ok", [{ file: "goal.md", section: "Obstacles\nRead the screen", text: "x" }])).toBe("> goal.md · Obstacles Read the screen\n> x\n\nok");
    expect(formatMessage("ok", [{ file: "goal.md", section: "Obstacles\r\nRead the screen", text: "x" }])).toBe("> goal.md · Obstacles Read the screen\n> x\n\nok");
    expect(formatMessage("ok", [{ file: "goal.md", section: "  RF6  ", text: "x" }])).toBe("> goal.md · RF6\n> x\n\nok");
  });

  it("AC8: an empty section gives the header `> <file>` alone", async () => {
    const { formatMessage } = await chats();
    expect(formatMessage("ok", [{ file: "goal.md", section: "", text: "x" }])).toBe("> goal.md\n> x\n\nok");
    expect(formatMessage("ok", [{ file: "plan.md", section: " \n ", text: "x" }])).toBe("> plan.md\n> x\n\nok");
  });

  it("AC8: the message is trimmed; without quotes it is the message alone", async () => {
    const { formatMessage } = await chats();
    expect(formatMessage("  Hello there.\n\n", [])).toBe("Hello there.");
    expect(formatMessage("  Hello.  ", [GOAL_QUOTE])).toBe(`> goal.md · RF6\n> ${GOAL_QUOTE.text}\n\nHello.`);
  });

  it("AC9: a message of quotes only ends with the last quote, without a trailing blank line", async () => {
    const { formatMessage } = await chats();
    expect(formatMessage("   ", [GOAL_QUOTE, PLAN_QUOTE])).toBe(
      `> goal.md · RF6\n> ${GOAL_QUOTE.text}\n\n> plan.md · T3 · Contracts\n> ${PLAN_QUOTE.text}`,
    );
  });

  it("AC8: a quote of any file other than goal.md or plan.md throws", async () => {
    const { formatMessage } = await chats();
    for (const file of ["state.md", "tdd.md", "Plan.md", "../plan.md", "ACM-398/plan.md", "/Users/dev/claude-workflows/ACM-398/goal.md", "", "goal.md "]) {
      expect(() => formatMessage("x", [{ file, section: "RF6", text: "x" }]), file).toThrow();
    }
  });
});

// ---------- sendToChat ----------

describe("sendToChat", () => {
  const sends = (calls: Call[]) => calls.filter((c) => c.cmd === "hc" && c.args[0] === "send");
  // hc's parser reads an argument that starts with `-` as a flag: `send --` first, so the address and the text are values.
  const beforeDashes = (args: string[]) => (args.includes("--") ? args.slice(0, args.indexOf("--")) : args);

  it("AC12: exactly one `hc send -- <address> <message>` to that chat, the message as one argument, without --force", async () => {
    files();
    const calls = fake();
    const r = await (await chats()).sendToChat({ id: "t148", text: "Please also cover the retry path.", headers: LOCAL });
    expect(r).toEqual({ ok: true });
    expect(sends(calls)).toEqual([{ cmd: "hc", args: ["send", "--", "t148", "Please also cover the retry path."] }]);
    for (const c of calls) expect(c.args).not.toContain("--force");
  });

  it("AC12: no argument before the `--` of the send is anything but `send`", async () => {
    files();
    const calls = fake();
    const m = await chats();
    await m.sendToChat({ id: "t148", text: "Plain text.", headers: LOCAL });
    await m.sendToChat({ id: "t350", text: "- a bullet", quotes: [GOAL_QUOTE], headers: LOCAL });
    await m.sendToChat({ id: "t148", text: "--force", headers: LOCAL });
    expect(sends(calls)).toHaveLength(3);
    for (const c of sends(calls)) {
      expect(c.args).toContain("--");
      expect(beforeDashes(c.args)).toEqual(["send"]);
      expect(c.args).toHaveLength(4);
    }
  });

  it("AC12: a message that starts with a dash (a bullet list, and the exact text `--force`) is sent as a value after `--`, in one argument", async () => {
    files();
    const m = await chats();
    const bullets = "- retry through SendHub\n- then Herald\n- keep MailRelay as the last resort";
    for (const [text, sent] of [
      [bullets, bullets],
      ["  - one bullet  ", "- one bullet"],
      ["--force", "--force"],
      ["-- --force", "-- --force"],
      ["-h", "-h"],
    ]) {
      const calls = fake();
      expect(await m.sendToChat({ id: "t148", text, headers: LOCAL }), text).toEqual({ ok: true });
      expect(sends(calls), text).toEqual([{ cmd: "hc", args: ["send", "--", "t148", sent] }]);
    }
  });

  it("AC12: JIDOKA_HC names the hc binary of the send", async () => {
    files();
    vi.stubEnv("JIDOKA_HC", "/Users/dev/bin/fake-hc");
    const calls: Call[] = [];
    setRunner(async (cmd, args) => {
      calls.push({ cmd, args });
      if (cmd !== "/Users/dev/bin/fake-hc") throw new Error(`unexpected command: ${cmd}`);
      if (args[0] === "ls") return JSON.stringify({ terminals: terminals().map((t) => t.ls) });
      if (args[0] === "get") {
        const t = terminals().find((x) => x.ls.address === args[1]);
        if (!t?.get || t.get === "fail") throw new Error("no terminal");
        return JSON.stringify(t.get);
      }
      return "";
    });
    expect(await (await chats()).sendToChat({ id: "t350", text: "hi", headers: LOCAL })).toEqual({ ok: true });
    expect(calls.filter((c) => c.args[0] === "send")).toEqual([{ cmd: "/Users/dev/bin/fake-hc", args: ["send", "--", "t350", "hi"] }]);
  });

  it("AC8: the sent text carries the file, the section and the excerpt of the quote", async () => {
    files();
    const calls = fake();
    const m = await chats();
    expect(await m.sendToChat({ id: "t148", text: "Is this still right?", quotes: [PLAN_QUOTE], headers: LOCAL })).toEqual({ ok: true });
    const [send] = sends(calls);
    expect(send.args.slice(0, 3)).toEqual(["send", "--", "t148"]);
    expect(send.args).toHaveLength(4);
    expect(send.args[3]).toBe(m.formatMessage("Is this still right?", [PLAN_QUOTE]));
    for (const part of ["plan.md", "T3 · Contracts", PLAN_QUOTE.text]) expect(send.args[3]).toContain(part);
  });

  it("AC9: two quotes go in one send, in one message", async () => {
    files();
    const calls = fake();
    const m = await chats();
    expect(await m.sendToChat({ id: "t148", text: "Both?", quotes: [GOAL_QUOTE, PLAN_QUOTE], headers: LOCAL })).toEqual({ ok: true });
    expect(sends(calls)).toHaveLength(1);
    expect(sends(calls)[0].args.slice(0, 3)).toEqual(["send", "--", "t148"]);
    const msg = sends(calls)[0].args[3];
    expect(msg).toBe(m.formatMessage("Both?", [GOAL_QUOTE, PLAN_QUOTE]));
    expect(msg.split("\n").filter((l: string) => /^> (goal|plan)\.md/.test(l))).toHaveLength(2);
  });

  it("AC9: a message of quotes only (empty text) is sent", async () => {
    files();
    const calls = fake();
    expect(await (await chats()).sendToChat({ id: "t148", text: "  ", quotes: [GOAL_QUOTE], headers: LOCAL })).toEqual({ ok: true });
    expect(sends(calls)[0].args).toEqual(["send", "--", "t148", `> goal.md · RF6\n> ${GOAL_QUOTE.text}`]);
  });

  it("AC12: refusals come before any hc call: forbidden, empty, too_long, bad_quote", async () => {
    files();
    const m = await chats();
    const cases: [Parameters<typeof m.sendToChat>[0], string][] = [
      [{ id: "t148", text: "hi", headers: { host: "dashboard-host.tail00000.ts.net" } }, "forbidden"],
      [{ id: "t148", text: "", headers: LOCAL }, "empty"],
      [{ id: "t148", text: " \n\t ", quotes: [], headers: LOCAL }, "empty"],
      [{ id: "t148", text: "x".repeat(8001), headers: LOCAL }, "too_long"],
      [{ id: "t148", text: "hi", quotes: [{ file: "goal.md", section: "RF6", text: "y".repeat(8000) }], headers: LOCAL }, "too_long"],
      [{ id: "t148", text: "hi", quotes: Array.from({ length: 11 }, () => GOAL_QUOTE), headers: LOCAL }, "too_long"],
      [{ id: "t148", text: "hi", quotes: [{ file: "state.md", section: "Log", text: "x" }], headers: LOCAL }, "bad_quote"],
      // order: forbidden before everything; empty before too_long; more than 10 quotes before a bad one
      [{ id: "t999", text: "", headers: { host: "dashboard-host.tail00000.ts.net" } }, "forbidden"],
      [{ id: "t148", text: "hi", quotes: [...Array.from({ length: 10 }, () => GOAL_QUOTE), { file: "state.md", section: "", text: "x" }], headers: LOCAL }, "too_long"],
    ];
    for (const [input, error] of cases) {
      const calls = fake();
      expect(await m.sendToChat(input), error).toEqual({ error });
      expect(calls, error).toEqual([]);
    }
  });

  it("AC12: 8000 characters and 10 quotes are still allowed", async () => {
    files();
    const m = await chats();
    let calls = fake();
    expect(await m.sendToChat({ id: "t148", text: "x".repeat(8000), headers: LOCAL })).toEqual({ ok: true });
    expect(sends(calls)).toHaveLength(1);
    calls = fake();
    expect(await m.sendToChat({ id: "t148", text: "hi", quotes: Array.from({ length: 10 }, () => GOAL_QUOTE), headers: LOCAL })).toEqual({ ok: true });
    expect(sends(calls)).toHaveLength(1);
  });

  it("RNF1: not_found for an id that is not a live local Claude terminal, and nothing is sent", async () => {
    files();
    const m = await chats();
    for (const id of ["t999", "mac-two/t3y", "t200", "t340", "t148 --force", "--force", ""]) {
      const calls = fake();
      expect(await m.sendToChat({ id, text: "hi", headers: LOCAL }), id).toEqual({ error: "not_found" });
      expect(sends(calls), id).toEqual([]);
    }
  });

  it("AC12: a failing send gives hc_failed", async () => {
    files();
    fake(terminals(), { send: "fail" });
    expect(await (await chats()).sendToChat({ id: "t148", text: "hi", headers: LOCAL })).toEqual({ error: "hc_failed" });
  });

  it("AC12: the owner's Tailscale login may send", async () => {
    files();
    const calls = fake();
    const headers = new Headers({ "Tailscale-User-Login": OWNER, host: "dashboard-host.tail00000.ts.net" });
    expect(await (await chats()).sendToChat({ id: "t148", text: "hi", headers })).toEqual({ ok: true });
    expect(sends(calls)).toHaveLength(1);
  });
});

// ---------- openChat ----------

describe("openChat", () => {
  const input = (o: Record<string, unknown> = {}) => ({
    account: "claude-acme",
    repo: CWD_ALFA,
    title: "Review the mail-service retry",
    text: "Read the retry queue and tell me what breaks.",
    headers: LOCAL,
    ...o,
  });
  const hcRuns = (calls: Call[]) => calls.filter((c) => c.cmd === "hc" && c.args[0] === "run");
  // The labels, a flag's value and the argv after `env` of an `hc run` call.
  function hcRun(args: string[]) {
    const at = args.indexOf("env");
    const options = args.slice(1, at);
    const labels: Record<string, string> = {};
    options.forEach((a, i) => {
      if (a === "--label") {
        const [k, ...v] = options[i + 1].split("=");
        labels[k] = v.join("=");
      }
    });
    return { labels, value: (flag: string) => options[options.indexOf(flag) + 1], argv: args.slice(at) };
  }
  const doCalls = (calls: Call[], command: string) => calls.filter((c) => c.cmd === "herdr-app" && c.args[0] === "do" && c.args[1] === command);
  const flag = (c: Call, name: string) => c.args[c.args.indexOf(name) + 1];

  it("RF7: reuses the space named `<client> · chats` and opens a role=chat session in it", async () => {
    files();
    const calls = fake(terminals(), { spaces: [{ id: "sp-other", name: "acme · Billing retry flow" }, { id: SP_CHATS, name: spaceName("claude-acme", "chats") }] });
    const r = await (await chats()).openChat(input());
    expect(r).toEqual({ ok: true, id: "t901" });
    expect(doCalls(calls, "space.new")).toEqual([]);
    expect(doCalls(calls, "tab.close")).toEqual([]);
    const runs = hcRuns(calls);
    expect(runs).toHaveLength(1);
    const { labels, value, argv } = hcRun(runs[0].args);
    expect(labels["herdr.space"]).toBe(SP_CHATS);
    expect(labels.role).toBe("chat");
    expect(labels.client).toBe("claude-acme");
    expect(labels.ticket).toMatch(/^chat-[0-9a-z]+$/);
    // FINAL-FIX: the terminal name is the ticket itself (`chat-<base36>`), not terminalName("chat", ticket) = chat-chat-….
    expect(value("--name")).toBe(labels.ticket);
    expect(value("--name")).not.toMatch(/^chat-chat-/);
    expect(value("--name")).toMatch(/^[a-z0-9_-]{1,32}$/);
    expect(value("--cwd")).toBe(CWD_ALFA);
    expect(argv).toContain(`CLAUDE_CONFIG_DIR=${HOME_ACME}`);
    expect(argv.at(-1)).toBe("Read the retry queue and tell me what breaks.");
    for (const c of calls) expect(c.args).not.toContain("--force");
  });

  it("RF7: names the tab after the title (tabName with no ticket)", async () => {
    files();
    const calls = fake(terminals(), { spaces: [{ id: SP_CHATS, name: "acme · chats" }] });
    await (await chats()).openChat(input({ title: "Review The Mail-Service Retry" }));
    const renames = doCalls(calls, "tab.rename");
    expect(renames).toHaveLength(1);
    expect(flag(renames[0], "--id")).toBe(TB_CHAT);
    expect(flag(renames[0], "--name")).toBe(tabName(null, "Review The Mail-Service Retry"));
  });

  it("RF7: without that space, opens it in the repo and closes its placeholder tab after the session opens", async () => {
    files();
    const calls = fake(terminals(), { spaces: [{ id: "sp-x", name: "acme · chats old" }, { id: "sp-y", name: "claude · chats" }] });
    expect(await (await chats()).openChat(input())).toEqual({ ok: true, id: "t901" });
    const news = doCalls(calls, "space.new");
    expect(news).toHaveLength(1);
    expect(flag(news[0], "--name")).toBe("acme · chats");
    expect(flag(news[0], "--folder")).toBe(CWD_ALFA);
    expect(hcRun(hcRuns(calls)[0].args).labels["herdr.space"]).toBe(SP_NEW);
    const closes = doCalls(calls, "tab.close");
    expect(closes).toHaveLength(1);
    expect(flag(closes[0], "--id")).toBe(TB_PLACEHOLDER);
    expect(calls.indexOf(closes[0])).toBeGreaterThan(calls.indexOf(hcRuns(calls)[0]));
  });

  it("RF7: the default account's space is `claude · chats`", async () => {
    files();
    const calls = fake(terminals(), { spaces: [] });
    await (await chats()).openChat(input({ account: "claude" }));
    expect(flag(doCalls(calls, "space.new")[0], "--name")).toBe(spaceName("claude", "chats"));
    expect(hcRun(hcRuns(calls)[0].args).argv).toContain(`CLAUDE_CONFIG_DIR=${HOME_DEFAULT}`);
  });

  it("AC5: a chat of the default account (<home>/.claude) has no CLAUDE_CONFIG_DIR= in the `hc run` argv; one of claude-acme has its dir", async () => {
    files();
    vi.stubEnv("HOME", join(R, "Users/dev")); // HOME_DEFAULT is now <home>/.claude: the default account
    const m = await chats();
    let calls = fake(terminals(), { spaces: [{ id: SP_CHATS, name: spaceName("claude", "chats") }] });
    expect(await m.openChat(input({ account: "claude" }))).toEqual({ ok: true, id: "t901" });
    let { labels, argv } = hcRun(hcRuns(calls)[0].args);
    expect(labels.client).toBe("claude");
    expect(argv.some((a) => a.startsWith("CLAUDE_CONFIG_DIR="))).toBe(false);
    expect(argv.slice(0, 3)).toEqual(["env", "-u", "CLAUDE_CONFIG_DIR"]);

    calls = fake(terminals(), { spaces: [{ id: SP_CHATS, name: "acme · chats" }] });
    expect(await m.openChat(input())).toEqual({ ok: true, id: "t901" });
    ({ labels, argv } = hcRun(hcRuns(calls)[0].args));
    expect(labels.client).toBe("claude-acme");
    expect(argv).toContain(`CLAUDE_CONFIG_DIR=${HOME_ACME}`);
  });

  it("RF7: model and effort pass through when given; without them the session runs with --effort high", async () => {
    files();
    const m = await chats();
    let calls = fake(terminals(), { spaces: [{ id: SP_CHATS, name: "acme · chats" }] });
    await m.openChat(input({ model: "opus", effort: "xhigh" }));
    let argv = hcRun(hcRuns(calls)[0].args).argv;
    expect(argv.slice(argv.indexOf("--model"), argv.indexOf("--model") + 2)).toEqual(["--model", "opus"]);
    expect(argv.slice(argv.indexOf("--effort"), argv.indexOf("--effort") + 2)).toEqual(["--effort", "xhigh"]);
    calls = fake(terminals(), { spaces: [{ id: SP_CHATS, name: "acme · chats" }] });
    await m.openChat(input());
    argv = hcRun(hcRuns(calls)[0].args).argv;
    expect(argv).not.toContain("--model");
    expect(argv.slice(argv.indexOf("--effort"), argv.indexOf("--effort") + 2)).toEqual(["--effort", "high"]);
  });

  it("RF7: each call gets its own chat-<base36> ticket, also within the same millisecond", async () => {
    files();
    const m = await chats();
    const tickets: string[] = [];
    for (let i = 0; i < 3; i++) {
      const calls = fake(terminals(), { spaces: [{ id: SP_CHATS, name: "acme · chats" }] });
      await m.openChat(input());
      const { labels, value } = hcRun(hcRuns(calls)[0].args);
      expect(value("--name")).toMatch(/^[a-z0-9_-]{1,32}$/);
      tickets.push(labels.ticket);
    }
    expect(new Set(tickets).size).toBe(3);
  });

  it("AC23: the account's Linear token reaches the session through envFrom, never as a value in a command", async () => {
    files();
    const token = "test-token-0000000000WXYZ";
    write(join(R, "secrets.json"), JSON.stringify({ linear: { "claude-acme": token } }));
    chmodSync(join(R, "secrets.json"), 0o600);
    const calls = fake(terminals(), { spaces: [{ id: SP_CHATS, name: "acme · chats" }] });
    expect(await (await chats()).openChat(input())).toEqual({ ok: true, id: "t901" });
    const argv = hcRun(hcRuns(calls)[0].args).argv;
    expect(argv).toContain("/bin/sh");
    expect(argv).toContain("LINEAR_API_KEY");
    expect(argv.slice(argv.indexOf("LINEAR_API_KEY"))).toEqual(expect.arrayContaining(["linear", "claude-acme"]));
    expect(JSON.stringify(calls)).not.toContain(token);
  });

  it("AC23: an account without a token gets no envFrom wrapper", async () => {
    files();
    const calls = fake(terminals(), { spaces: [{ id: SP_CHATS, name: "acme · chats" }] });
    await (await chats()).openChat(input());
    const argv = hcRun(hcRuns(calls)[0].args).argv;
    expect(argv).not.toContain("/bin/sh");
    expect(argv.some((a) => a.startsWith("LINEAR_API_KEY"))).toBe(false);
  });

  it("RF7: the repo may be a repo of clients.<account>.repos in settings.json, with `~` and a trailing slash", async () => {
    files();
    write(join(WF, "settings.json"), JSON.stringify({ clients: { "claude-acme": { repos: ["~/www/mail-service/"] } } }));
    const m = await chats();
    let calls = fake(terminals(), { spaces: [{ id: SP_CHATS, name: "acme · chats" }] });
    expect(await m.openChat(input({ repo: "/Users/dev/www/mail-service" }))).toEqual({ ok: true, id: "t901" });
    expect(hcRun(hcRuns(calls)[0].args).value("--cwd")).toBe("/Users/dev/www/mail-service");
    calls = fake(terminals(), { spaces: [] });
    expect(await m.openChat(input({ repo: "~/www/app-alfa/" }))).toEqual({ ok: true, id: "t901" });
    expect(flag(doCalls(calls, "space.new")[0], "--folder")).toBe(CWD_ALFA);
    expect(hcRun(hcRuns(calls)[0].args).value("--cwd")).toBe(CWD_ALFA);
  });

  it("RNF1: refusals come before any command: forbidden, empty, bad_title, unknown_account, unknown_repo", async () => {
    files();
    write(join(WF, "settings.json"), JSON.stringify({ clients: { claude: { repos: ["/Users/dev/www/app-beta"] } } }));
    const m = await chats();
    const cases: [Record<string, unknown>, string][] = [
      [{ headers: { host: "dashboard-host.tail00000.ts.net" } }, "forbidden"],
      [{ headers: { host: "dashboard-host.tail00000.ts.net" }, text: "", title: "" }, "forbidden"],
      [{ text: "" }, "empty"],
      [{ text: " \n " }, "empty"],
      [{ text: "", title: "" }, "empty"],
      [{ title: "" }, "bad_title"],
      [{ title: "   " }, "bad_title"],
      [{ title: "x".repeat(81) }, "bad_title"],
      [{ title: "Review\nthe retry" }, "bad_title"],
      [{ title: "", account: "claude-nope" }, "bad_title"],
      [{ account: "claude-nope" }, "unknown_account"],
      [{ account: "" }, "unknown_account"],
      [{ account: "claude-nope", repo: "/tmp" }, "unknown_account"],
      [{ repo: "/Users/dev/www/elsewhere" }, "unknown_repo"],
      [{ repo: "/tmp" }, "unknown_repo"],
      [{ repo: "/Users/dev/www/app-alfa/../app-alfa" }, "unknown_repo"],
      [{ repo: "/Users/dev/www/app-alfa-acm-398" }, "unknown_repo"], // a worktree is not a repo of a state file
      [{ repo: "" }, "unknown_repo"],
    ];
    for (const [o, error] of cases) {
      const calls = fake();
      expect(await m.openChat(input(o) as Parameters<typeof m.openChat>[0]), JSON.stringify(o)).toEqual({ error });
      expect(calls, JSON.stringify(o)).toEqual([]);
    }
  });

  it("RF7: a title of 80 characters is allowed", async () => {
    files();
    fake(terminals(), { spaces: [{ id: SP_CHATS, name: "acme · chats" }] });
    expect(await (await chats()).openChat(input({ title: "x".repeat(80) }))).toEqual({ ok: true, id: "t901" });
  });

  it("RF7: a failing space.new or hc run gives hc_failed", async () => {
    files();
    const m = await chats();
    fake(terminals(), { spaces: [], spaceNew: "fail" });
    expect(await m.openChat(input())).toEqual({ error: "hc_failed" });
    fake(terminals(), { spaces: [{ id: SP_CHATS, name: "acme · chats" }], run: "fail" });
    expect(await m.openChat(input())).toEqual({ error: "hc_failed" });
  });
});

// ---------- AC29 ----------

describe("AC29: every write of lib/chats.ts checks the identity first", () => {
  const REQUESTS: [string, Headers | Record<string, string>][] = [
    ["a Tailscale login that is not the owner", new Headers({ "Tailscale-User-Login": "someone@example.com", host: "127.0.0.1:4400" })],
    ["a Tailscale login that is not the owner (plain object)", { "tailscale-user-login": "someone@example.com", host: "dashboard-host.tail00000.ts.net" }],
    ["another tailscale-* header without a login", new Headers({ "Tailscale-User-Name": "Alex", host: "127.0.0.1:4400" })],
    ["another tailscale-* header without a login (plain object)", { "tailscale-user-profile-pic": "https://example.com/a.png", host: "localhost:4400" }],
    ["a non-local host without Tailscale headers", new Headers({ host: "dashboard-host.tail00000.ts.net" })],
    ["a host that only looks local", { host: "127.0.0.1.example.com" }],
    ["no host at all", {}],
  ];
  const WRITERS: Record<string, (m: Awaited<ReturnType<typeof chats>>, headers: Headers | Record<string, string>) => Promise<unknown>> = {
    sendToChat: (m, headers) => m.sendToChat({ id: "t148", text: "hi", quotes: [PLAN_QUOTE], headers }),
    openChat: (m, headers) => m.openChat({ account: "claude-acme", repo: CWD_ALFA, title: "Review", text: "hi", headers }),
    // P8b: the one send of the work order page (lib/work-order-actions.ts) goes through here.
    sendToSession: (m, headers) => (m as unknown as SessionSender).sendToSession({ role: "planner", ticket: "ACM-399", text: "APPROVED", headers }),
  };

  for (const [writer, call] of Object.entries(WRITERS)) {
    for (const [name, headers] of REQUESTS) {
      it(`AC29: ${writer} refuses ${name} with forbidden and makes zero runner calls`, async () => {
        files();
        const calls = fake(terminals(), { spaces: [{ id: SP_CHATS, name: "acme · chats" }] });
        expect(await call(await chats(), headers)).toEqual({ error: "forbidden" });
        expect(calls).toEqual([]);
      });
    }
  }

  it("AC29: the owner's login and a local request pass the check of every writer", async () => {
    files();
    const m = await chats();
    for (const headers of [new Headers({ "Tailscale-User-Login": OWNER, host: "dashboard-host.tail00000.ts.net" }), LOCAL]) {
      for (const call of Object.values(WRITERS)) {
        fake(terminals(), { spaces: [{ id: SP_CHATS, name: "acme · chats" }] });
        expect(await call(m, headers)).not.toEqual({ error: "forbidden" });
      }
    }
  });

  it("AC29: the exported functions of lib/chats.ts are the three readers and the three checked writers", async () => {
    const m = (await chats()) as Record<string, unknown>;
    const fns = Object.keys(m).filter((k) => typeof m[k] === "function").sort();
    // P8b adds sendToSession: the work order page's one lookup and one send, checked like the other writers.
    expect(fns).toEqual(["formatMessage", "getChat", "listChats", "openChat", "sendToChat", "sendToSession"]);
  });
});

// ---------- sendToSession (JIDOKA-ENXUTO P8b) ----------
// sendToSession({ role, ticket, text, headers }): the live LOCAL Claude terminal whose `hc get` labels are
// `role=<role>` and `ticket=<ticket>`, then exactly one `hc send -- <address> <text>`. Never a terminal found by its
// name alone, never one of another machine. { ok: true } | { error: "forbidden" | "no_session" | "hc_failed" }.

type SessionSender = {
  sendToSession(i: { role: "planner" | "lead"; ticket: string; text: string; headers: Headers | Record<string, string> }): Promise<{ ok: true } | { error: string }>;
};
const session = async () => (await chats()) as unknown as SessionSender;

describe("sendToSession: one lookup by labels, one send", () => {
  it("RF11: the Planner of ACM-399 (labels role=planner, ticket=ACM-399) gets exactly `hc send -- t310 APPROVED`", async () => {
    files();
    const calls = fake();
    expect(await (await session()).sendToSession({ role: "planner", ticket: "ACM-399", text: "APPROVED", headers: LOCAL })).toEqual({ ok: true });
    expect(calls.filter((c) => c.args[0] === "send").map((c) => [c.cmd, ...c.args])).toEqual([["hc", "send", "--", "t310", "APPROVED"]]);
    expect(calls.flatMap((c) => c.args)).not.toContain("--force");
    // Another machine's terminal is never named.
    expect(calls.filter((c) => c.args.some((a) => a.includes("mac-two/")))).toEqual([]);
  });

  it("RF11: the Lead of ACM-398 is found by its labels, not by its name", async () => {
    files();
    const calls = fake();
    expect(await (await session()).sendToSession({ role: "lead", ticket: "ACM-398", text: "Re: a1 · decision · x: y", headers: LOCAL })).toEqual({ ok: true });
    expect(calls.filter((c) => c.args[0] === "send").map((c) => c.args[2])).toEqual(["t148"]);
  });

  it("RF11: a role or a ticket without a live labeled terminal is no_session, without a send", async () => {
    files();
    const calls = fake();
    const m = await session();
    expect(await m.sendToSession({ role: "lead", ticket: "ACM-399", text: "STOP", headers: LOCAL })).toEqual({ error: "no_session" });
    // t320 is named lead-acm-400, but its `hc get` fails: no labels, so no session.
    expect(await m.sendToSession({ role: "lead", ticket: "ACM-400", text: "STOP", headers: LOCAL })).toEqual({ error: "no_session" });
    expect(calls.filter((c) => c.args[0] === "send")).toEqual([]);
  });

  it("RF11: hc ls or hc send failing is hc_failed", async () => {
    files();
    const m = await session();
    fake(terminals(), { ls: "fail" });
    expect(await m.sendToSession({ role: "planner", ticket: "ACM-399", text: "STOP", headers: LOCAL })).toEqual({ error: "hc_failed" });
    const calls = fake(terminals(), { send: "fail" });
    expect(await m.sendToSession({ role: "planner", ticket: "ACM-399", text: "STOP", headers: LOCAL })).toEqual({ error: "hc_failed" });
    expect(calls.filter((c) => c.args[0] === "send")).toHaveLength(1);
  });
});

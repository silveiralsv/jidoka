// PLANO-SEM-PAI P2 · lib/work-order-actions.ts: pause, stop and resume a ticket, and "plan only this ticket" (D1).
// Contracts fixed here (the plan left the names and the result shape open):
// - `pauseTickets({ ids: string[], headers })` and `resumeTickets({ ids: string[], headers })` ->
//   `{ error: "forbidden" }` (the identity check first: nothing read, written or run) or
//   `{ ok: true; done: string[]; skipped: { id: string; reason: string }[] }`, `done` in the order of `ids`.
//   Skip reasons: "not_found" (no work order folder: unknown, a path, a plan record), "not_allowed" (pause: done,
//   cancelled, planning, designing, waiting_approval, a v1 file, or already paused), "not_paused" (resume: no `paused:`),
//   "write_failed".
// - pauseTickets writes only `paused: <now>` (never `updated:`: QUEUE-AGE, a pause must not move the ticket to the back
//   of the queue) and the Log line `paused by the user (dashboard)`: the
//   status stays, `pr:` stays, no hc call. The scheduler does the rest (send PAUSE, close the Lead): the same effect as
//   an LLM writing `paused:` by hand (AC20). Stop (Parar) is the same write on a ticket with live work (AC12).
// - resumeTickets writes `paused: none`, `pause_sent: none` and the Log line `resumed by the user (dashboard)`; the
//   `updated:` line stays byte for byte (QUEUE-AGE).
// - `planOnlyThisTicket({ id, headers }, deps?: IntakeDeps)`: only for a v2 ticket that waits `project_without_plan`
//   (a `plan:` with no record): writes `plan: none`, `status: planning` in its own folder (no new folder) and opens its
//   Planner (deps.openSession, role planner) -> `{ ok: true, id: <ticket>, address }`. Any other ticket:
//   `{ error: "not_waiting" }` with nothing written and no Herdr call; no folder: `not_found`.
// State files live in a temp folder; hc is a recording fake; Date is fixed at STAMP.
import { chmodSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { setRunner } from "../lib/sources/herdr";
import { readStates } from "../lib/sources/states";
import { decide } from "../runner/decide";
import { missing, snapshot } from "./helpers";
import { ALFA, LOCAL, OTHER, OWNER, STAMP, fakeHc, lead, planFile, sends, stateFile } from "./work-order-actions-fixtures";

type H = Record<string, string>;
type ListResult = { ok: true; done: string[]; skipped: { id: string; reason: string }[] } | { error: string };
type Mod = {
  pauseTickets(i: { ids: string[]; headers: H }): Promise<ListResult>;
  resumeTickets(i: { ids: string[]; headers: H }): Promise<ListResult>;
  planOnlyThisTicket(i: { id: string; headers: H }, deps?: unknown): Promise<{ ok: true; id: string; address: string } | { error: string }>;
};
const mod = async () => (await import("../lib/work-order-actions")) as unknown as Mod;

const NOW = new Date("2026-12-01T18:00:00-03:00");
const PAUSED_AT = "2026-12-01T17:00:00-0300";
const PR = "https://github.com/example-org/app-alfa/pull/9003";

function world(root: string) {
  stateFile(root, "ACM-9001", { status: "ready" });
  stateFile(root, "ACM-9002", { status: "implementing", lead: "lead-acm-9002" });
  stateFile(root, "ACM-9003", { status: "pr_open", lead: "lead-acm-9003", pr: PR });
  stateFile(root, "ACM-9004", { status: "blocked", lead: "lead-acm-9004" });
  stateFile(root, "ACM-9005", { status: "planning" });
  stateFile(root, "ACM-9006", { status: "designing" });
  stateFile(root, "ACM-9007", { status: "waiting_approval" });
  stateFile(root, "ACM-9008", { status: "done" });
  stateFile(root, "ACM-9009", { status: "cancelled" });
  stateFile(root, "ACM-9010", { status: "ready", paused: PAUSED_AT, pauseSent: "2026-12-01T17:01:00-0300" });
  stateFile(root, "ACM-9011", { status: "implementing", lead: "lead-acm-9011", paused: PAUSED_AT });
  stateFile(root, "ACM-9012", { status: "ready" });
  // A ticket whose project has no plan record (AC7), with its own repo and account.
  stateFile(root, "ACM-9020", { status: "ready", plan: "P-PARTNER-PORTAL", extra: ["client: claude-acme"] });
  // A v1 file, and a plan record with a ready ticket.
  stateFile(root, "ACM-9030", { kind: null, status: "implementing" });
  planFile(root, "ACM-9100");
  stateFile(root, "ACM-9101", { status: "ready", plan: "ACM-9100" });
}

const tmp = mkdtempSync(join(tmpdir(), "plano-sem-pai-pause-"));
afterAll(() => rmSync(tmp, { recursive: true, force: true }));
let n = 0;
let R = "";
let WF = "";
let calls: string[][] = [];

beforeEach(() => {
  R = join(tmp, `t-${++n}`);
  WF = join(R, "claude-workflows");
  world(WF);
  vi.stubEnv("HOME", "/Users/dev");
  vi.stubEnv("JIDOKA_WORKFLOWS", WF);
  vi.stubEnv("JIDOKA_VAULT", join(R, "vault"));
  vi.stubEnv("JIDOKA_CLAUDE_HOMES", join(R, "Users/dev/.claude"));
  vi.stubEnv("JIDOKA_DASHBOARD_OWNER", OWNER);
  vi.stubEnv("JIDOKA_HC", "");
  vi.stubEnv("JIDOKA_HERDR_APP", "");
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(NOW);
  calls = [];
  setRunner(fakeHc([lead("t902", "ACM-9002"), lead("t911", "ACM-9011")], calls));
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
  setRunner(missing);
});

const file = (folder: string) => join(WF, folder, "state.md");
const read = (folder: string) => readFileSync(file(folder), "utf8");
const fm = (text: string, key: string) => new RegExp(`^${key}: (.*)$`, "m").exec(text)?.[1];
const lastLog = (text: string) => text.split("\n").filter((l) => /^- \d{4}-/.test(l)).at(-1);
// The file without the given frontmatter keys, `updated:` and `line`: what must stay byte for byte.
const rest = (text: string, keys: string[], line?: string) =>
  text
    .split("\n")
    .filter((l) => !new RegExp(`^(${[...keys, "updated"].join("|")}):`).test(l) && l !== line)
    .join("\n");

// ---------- pauseTickets ----------

describe("pauseTickets: the user pauses (or stops) tickets; the state file is the only signal", () => {
  it("AC10: a ready ticket gets `paused: <now>` and the Log line; its status and every other byte stay; no hc call", async () => {
    const before = read("ACM-9001");
    expect(await (await mod()).pauseTickets({ ids: ["ACM-9001"], headers: LOCAL })).toEqual({ ok: true, done: ["ACM-9001"], skipped: [] });
    const after = read("ACM-9001");
    const line = `- ${STAMP} paused by the user (dashboard)`;
    expect(fm(after, "paused")).toBe(STAMP);
    expect(fm(after, "status")).toBe("ready");
    expect(lastLog(after)).toBe(line);
    expect(rest(after, ["paused"], line)).toBe(rest(before, ["paused"]));
    expect(calls).toEqual([]);
  });

  it("AC12: stopping a ticket with live work is the same write: implementing, blocked and pr_open keep their status, and pr_open keeps its pr", async () => {
    const r = await (await mod()).pauseTickets({ ids: ["ACM-9002", "ACM-9004", "ACM-9003"], headers: LOCAL });
    expect(r).toEqual({ ok: true, done: ["ACM-9002", "ACM-9004", "ACM-9003"], skipped: [] });
    expect(["ACM-9002", "ACM-9004", "ACM-9003"].map((t) => [fm(read(t), "status"), fm(read(t), "paused")])).toEqual([
      ["implementing", STAMP],
      ["blocked", STAMP],
      ["pr_open", STAMP],
    ]);
    expect(fm(read("ACM-9003"), "pr")).toBe(PR);
    expect(sends(calls)).toEqual([]); // the scheduler sends PAUSE, not the dashboard
  });

  it("AC11: two tickets picked in the selection bar are both paused", async () => {
    expect(await (await mod()).pauseTickets({ ids: ["ACM-9001", "ACM-9012"], headers: LOCAL })).toEqual({ ok: true, done: ["ACM-9001", "ACM-9012"], skipped: [] });
    expect([fm(read("ACM-9001"), "paused"), fm(read("ACM-9012"), "paused")]).toEqual([STAMP, STAMP]);
  });

  it("AC10: planning, finished, already paused and v1 tickets are skipped as not_allowed, unknown ids and a plan record as not_found; nothing of theirs is written", async () => {
    const skippedIds = ["ACM-9005", "ACM-9006", "ACM-9007", "ACM-9008", "ACM-9009", "ACM-9010", "ACM-9011", "ACM-9030", "ACM-9100", "ACM-9999", "../ACM-9001"];
    const before = skippedIds.filter((id) => !id.includes("/") && id !== "ACM-9999").map(read);
    const r = await (await mod()).pauseTickets({ ids: ["ACM-9001", ...skippedIds], headers: LOCAL });
    expect(r).toEqual({
      ok: true,
      done: ["ACM-9001"],
      skipped: [
        { id: "ACM-9005", reason: "not_allowed" },
        { id: "ACM-9006", reason: "not_allowed" },
        { id: "ACM-9007", reason: "not_allowed" },
        { id: "ACM-9008", reason: "not_allowed" },
        { id: "ACM-9009", reason: "not_allowed" },
        { id: "ACM-9010", reason: "not_allowed" },
        { id: "ACM-9011", reason: "not_allowed" },
        { id: "ACM-9030", reason: "not_allowed" },
        { id: "ACM-9100", reason: "not_found" },
        { id: "ACM-9999", reason: "not_found" },
        { id: "../ACM-9001", reason: "not_found" },
      ],
    });
    expect(skippedIds.filter((id) => !id.includes("/") && id !== "ACM-9999").map(read)).toEqual(before);
    expect(fm(read("ACM-9010"), "paused")).toBe(PAUSED_AT); // the first pause time stays
  });

  it("AC10: a ticket whose state file cannot be written is skipped as write_failed; the others are paused", async () => {
    const before = read("ACM-9012");
    chmodSync(join(WF, "ACM-9012"), 0o555);
    try {
      expect(await (await mod()).pauseTickets({ ids: ["ACM-9012", "ACM-9001"], headers: LOCAL })).toEqual({
        ok: true,
        done: ["ACM-9001"],
        skipped: [{ id: "ACM-9012", reason: "write_failed" }],
      });
    } finally {
      chmodSync(join(WF, "ACM-9012"), 0o755);
    }
    expect(read("ACM-9012")).toBe(before);
    expect(readdirSync(join(WF, "ACM-9012"))).toEqual(["state.md"]);
  });

  it("RNF1: forbidden first: no file read result, no write, no hc call", async () => {
    const before = snapshot(R);
    expect(await (await mod()).pauseTickets({ ids: ["ACM-9001", "ACM-9002"], headers: OTHER })).toEqual({ error: "forbidden" });
    expect(await (await mod()).resumeTickets({ ids: ["ACM-9010"], headers: { host: "dashboard-host.tail00000.ts.net" } })).toEqual({ error: "forbidden" });
    expect(snapshot(R)).toEqual(before);
    expect(calls).toEqual([]);
  });
});

describe("QUEUE-AGE: pausing and resuming keep the state file's `updated:` line", () => {
  const updatedLine = (text: string) => text.split("\n").filter((l) => l.startsWith("updated:"));

  it("QUEUE-AGE: pauseTickets leaves the `updated:` line byte-identical", async () => {
    const before = updatedLine(read("ACM-9001"));
    expect(before).toEqual(["updated: 2026-12-01T16:00:00-0300"]);
    expect(await (await mod()).pauseTickets({ ids: ["ACM-9001"], headers: LOCAL })).toMatchObject({ done: ["ACM-9001"] });
    expect(updatedLine(read("ACM-9001"))).toEqual(before);
  });

  it("QUEUE-AGE: stopping live work (pauseTickets on implementing) leaves the `updated:` line byte-identical", async () => {
    const before = updatedLine(read("ACM-9002"));
    await (await mod()).pauseTickets({ ids: ["ACM-9002"], headers: LOCAL });
    expect(updatedLine(read("ACM-9002"))).toEqual(before);
  });

  it("QUEUE-AGE: resumeTickets leaves the `updated:` line byte-identical", async () => {
    const before = updatedLine(read("ACM-9010"));
    expect(await (await mod()).resumeTickets({ ids: ["ACM-9010"], headers: LOCAL })).toMatchObject({ done: ["ACM-9010"] });
    expect(updatedLine(read("ACM-9010"))).toEqual(before);
  });
});

// ---------- resumeTickets ----------

describe("resumeTickets: the user resumes paused tickets", () => {
  it("AC10: a paused ticket gets `paused: none` and `pause_sent: none` and the Log line; its status and every other byte stay; no hc call", async () => {
    const before = read("ACM-9010");
    expect(await (await mod()).resumeTickets({ ids: ["ACM-9010"], headers: LOCAL })).toEqual({ ok: true, done: ["ACM-9010"], skipped: [] });
    const after = read("ACM-9010");
    const line = `- ${STAMP} resumed by the user (dashboard)`;
    expect(fm(after, "paused")).toBe("none");
    expect(fm(after, "pause_sent")).toBe("none");
    expect(fm(after, "status")).toBe("ready");
    expect(lastLog(after)).toBe(line);
    expect(rest(after, ["paused", "pause_sent"], line)).toBe(rest(before, ["paused", "pause_sent"]));
    expect(calls).toEqual([]);
  });

  it("AC12: a stopped ticket (paused with live work) resumes the same way", async () => {
    expect(await (await mod()).resumeTickets({ ids: ["ACM-9011"], headers: LOCAL })).toMatchObject({ ok: true, done: ["ACM-9011"] });
    expect(fm(read("ACM-9011"), "paused")).toBe("none");
  });

  it("AC10: a ticket that is not paused is not_paused, an unknown id and a plan record not_found; nothing of theirs is written", async () => {
    const before = ["ACM-9001", "ACM-9008", "ACM-9100"].map(read);
    expect(await (await mod()).resumeTickets({ ids: ["ACM-9001", "ACM-9010", "ACM-9008", "ACM-9100", "ACM-9999"], headers: LOCAL })).toEqual({
      ok: true,
      done: ["ACM-9010"],
      skipped: [
        { id: "ACM-9001", reason: "not_paused" },
        { id: "ACM-9008", reason: "not_paused" },
        { id: "ACM-9100", reason: "not_found" },
        { id: "ACM-9999", reason: "not_found" },
      ],
    });
    expect(["ACM-9001", "ACM-9008", "ACM-9100"].map(read)).toEqual(before);
  });
});

// ---------- the scheduler reads what the dashboard wrote ----------

describe("AC10 / AC20: decide obeys the pause the dashboard wrote", () => {
  const decideNow = async (maxParallel = 1) =>
    decide({
      states: await readStates(),
      sessions: [],
      prs: {},
      clientOf: (repo) => (repo === ALFA ? "claude-acme" : null),
      maxParallel: () => maxParallel,
      weekUsed: () => 0,
      priority: (t) => ({ "ACM-9001": 1, "ACM-9012": 2, "ACM-9101": 3 })[t] ?? null,
    });
  const starts = (out: ReturnType<typeof decide>) => out.actions.flatMap((a) => (a.type === "start_lead" ? [a.ticket] : []));

  it("AC10: one place: ACM-9001 starts; paused, ACM-9012 (the next by priority) starts; resumed, ACM-9001 starts again", async () => {
    const m = await mod();
    expect(starts(await decideNow())).toEqual(["ACM-9001"]);
    await m.pauseTickets({ ids: ["ACM-9001"], headers: LOCAL });
    expect(starts(await decideNow())).toEqual(["ACM-9012"]);
    await m.resumeTickets({ ids: ["ACM-9001"], headers: LOCAL });
    expect(starts(await decideNow())).toEqual(["ACM-9001"]);
    expect(calls).toEqual([]);
  });

  it("QUEUE-AGE: two ready tickets of equal priority: the older one, paused then resumed, still starts first", async () => {
    // ACM-9013 is older than ACM-9014; both are the only tickets with a priority, so they come first.
    stateFile(WF, "ACM-9013", { status: "ready" });
    stateFile(WF, "ACM-9014", { status: "ready" });
    const age = (folder: string, at: string) => writeFileSync(file(folder), read(folder).replace(/^updated: .*$/m, `updated: ${at}`));
    age("ACM-9013", "2026-12-01T10:00:00-0300");
    age("ACM-9014", "2026-12-01T11:00:00-0300");
    const decideEqual = async () =>
      decide({
        states: await readStates(),
        sessions: [],
        prs: {},
        clientOf: (repo) => (repo === ALFA ? "claude-acme" : null),
        maxParallel: () => 1,
        weekUsed: () => 0,
        priority: (t) => ({ "ACM-9013": 1, "ACM-9014": 1 })[t] ?? null,
      });
    expect(starts(await decideEqual())).toEqual(["ACM-9013"]);
    const m = await mod();
    await m.pauseTickets({ ids: ["ACM-9013"], headers: LOCAL });
    expect(starts(await decideEqual())).toEqual(["ACM-9014"]);
    await m.resumeTickets({ ids: ["ACM-9013"], headers: LOCAL });
    expect(starts(await decideEqual())).toEqual(["ACM-9013"]);
  });

  it("AC10: a paused ticket is never started, even with free places", async () => {
    await (await mod()).pauseTickets({ ids: ["ACM-9001", "ACM-9012"], headers: LOCAL });
    const s = starts(await decideNow(10));
    expect(s).not.toContain("ACM-9001");
    expect(s).not.toContain("ACM-9012");
    expect(s).toContain("ACM-9101");
  });
});

// ---------- planOnlyThisTicket (D1) ----------

const ACCOUNTS = [{ name: "claude-acme", configDir: "/Users/dev/.claude-acme", default: false }];
const intakeDeps = () => ({
  workflows: WF,
  now: NOW,
  readStates: vi.fn(async () => readStates()),
  listAccounts: vi.fn(async () => ACCOUNTS),
  knownRepos: vi.fn(async () => [ALFA]),
  listSpaces: vi.fn(async () => []),
  openSpace: vi.fn(async () => ({ space: "sp00000000000000000000000000000new", tab: "tb0001", terminal: "t1" })),
  openSession: vi.fn(async (o: Record<string, unknown>) => (void o, { address: "t42", tab: "tb0002" })),
  closeTab: vi.fn(async () => {}),
  sessionEnvFrom: vi.fn(async () => ({})),
});

describe("D1: planOnlyThisTicket takes a ticket out of a project without plan and plans it alone", () => {
  it("D1: a ticket waiting project_without_plan gets `plan: none` and `planning` in its own folder, and its Planner opens", async () => {
    const d = intakeDeps();
    // Opening the Planner may write <workflows>/.runner/spaces.json: dot folders are not work order folders.
    const visible = () => readdirSync(WF).filter((f) => !f.startsWith(".")).sort();
    const folders = visible();
    expect(await (await mod()).planOnlyThisTicket({ id: "ACM-9020", headers: LOCAL }, d)).toEqual({ ok: true, id: "ACM-9020", address: "t42" });
    const after = read("ACM-9020");
    expect(fm(after, "plan")).toBe("none");
    expect(fm(after, "status")).toBe("planning");
    expect(visible()).toEqual(folders); // the same folder, no new one
    expect(d.openSession).toHaveBeenCalledTimes(1);
    expect(d.openSession.mock.calls[0][0]).toMatchObject({ role: "planner", ticket: "ACM-9020" });
  });

  it("D1: after it, the scheduler no longer holds the ticket on project_without_plan", async () => {
    await (await mod()).planOnlyThisTicket({ id: "ACM-9020", headers: LOCAL }, intakeDeps());
    const out = decide({ states: await readStates(), sessions: [], prs: {}, clientOf: () => "claude-acme", maxParallel: () => 10, weekUsed: () => 0 });
    expect(out.waiting.filter((w) => w.ticket === "ACM-9020")).toEqual([]);
  });

  it("D1: refused for every other ticket (not_waiting) and for no work order (not_found): nothing written, no Herdr call", async () => {
    const d = intakeDeps();
    const m = await mod();
    const before = snapshot(R);
    for (const id of ["ACM-9001", "ACM-9002", "ACM-9005", "ACM-9007", "ACM-9008", "ACM-9010", "ACM-9030", "ACM-9101"])
      expect(await m.planOnlyThisTicket({ id, headers: LOCAL }, d), id).toEqual({ error: "not_waiting" });
    for (const id of ["ACM-9100", "ACM-9999", "../ACM-9020", "P-PARTNER-PORTAL"]) expect(await m.planOnlyThisTicket({ id, headers: LOCAL }, d), id).toEqual({ error: "not_found" });
    expect(await m.planOnlyThisTicket({ id: "ACM-9020", headers: OTHER }, d)).toEqual({ error: "forbidden" });
    expect(snapshot(R)).toEqual(before);
    expect(d.openSession).not.toHaveBeenCalled();
    expect(d.openSpace).not.toHaveBeenCalled();
    expect(calls).toEqual([]);
  });
});

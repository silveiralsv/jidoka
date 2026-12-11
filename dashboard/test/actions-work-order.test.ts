// JIDOKA-ENXUTO P8b · app/actions.ts: the work order page's server actions, thin over lib/work-order-actions.ts.
// approvePlanAction({ id }), stopPlanAction({ id }), requestChangesAction({ id, text }), answerAskAction({ id, ask,
// text }), resumeParentAction({ id }), pauseParentAction({ id }): headers from next/headers, the input coerced, one
// server log line with the result and the LENGTH of any text (`chars`), never the text.
// AC29 (forbidden for the three non-owner shapes) is in actions-auth.test.ts, whose table covers these six.
// next/headers is mocked; every `@/` import of app/actions.ts goes to the real module; hc is a recording fake.
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { headers } from "next/headers";
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { setRunner } from "../lib/sources/herdr";
import { missing } from "./helpers";
import { LOCAL, OWNER, STAMP, fakeHc, lead, planner, sends, stateFile } from "./work-order-actions-fixtures";

vi.mock("next/headers", () => ({ headers: vi.fn(), cookies: vi.fn() }));

// vitest does not resolve the `@/` alias of tsconfig: every `@/` import of app/actions.ts goes to the real module.
const ROOT = fileURLToPath(new URL("../", import.meta.url));
for (const [, p] of readFileSync(`${ROOT}app/actions.ts`, "utf8").matchAll(/from\s+["']@\/([^"']+)["']/g))
  vi.doMock(`@/${p}`, () => vi.importActual(`${ROOT}${p}`));

const actions = (await import("../app/actions")) as unknown as Record<string, (input?: unknown) => Promise<unknown>>;
const NEW = ["approvePlanAction", "stopPlanAction", "requestChangesAction", "answerAskAction", "resumeParentAction", "pauseParentAction"];

const tmp = mkdtempSync(join(tmpdir(), "enxuto-wo-server-actions-"));
afterAll(() => rmSync(tmp, { recursive: true, force: true }));
let n = 0;
let WF = "";
let calls: string[][] = [];
let lines: string[] = [];

const TERMS = [planner("t810", "ACM-9810"), planner("t850", "ACM-9850"), lead("t148", "ACM-9820")];

beforeEach(() => {
  const R = join(tmp, `t-${++n}`);
  WF = join(R, "claude-workflows");
  stateFile(WF, "ACM-9810", {
    status: "waiting_approval",
    score: "6",
    asks: ["- 2026-12-01T16:30:00-0300 · a1 · decision · keep the old XLSX export next to the CSV, or drop it?"],
  });
  stateFile(WF, "ACM-9820", {
    status: "implementing",
    asks: ["- 2026-12-01T17:30:00-0300 · a3 · deviation · the invoice route also needs the reply-to header"],
  });
  stateFile(WF, "ACM-9850", { status: "planning", score: "9", log: ["2026-12-01T17:50:00-0300 veto window open until 2026-12-01T18:00:00-0300"] });
  stateFile(WF, "ACM-9900", { type: "project", shape: "parent", status: "on_hold" });
  stateFile(WF, "ACM-9901", { shape: "child", parent: "ACM-9900", status: "ready" });
  stateFile(WF, "ACM-9930", { type: "project", shape: "parent", status: "running" });
  vi.stubEnv("HOME", "/Users/dev");
  vi.stubEnv("JIDOKA_WORKFLOWS", WF);
  vi.stubEnv("JIDOKA_VAULT", join(R, "vault"));
  vi.stubEnv("JIDOKA_CLAUDE_HOMES", join(R, "Users/dev/.claude"));
  vi.stubEnv("JIDOKA_SECRETS", join(R, "secrets.json"));
  vi.stubEnv("JIDOKA_DASHBOARD_OWNER", OWNER);
  vi.stubEnv("JIDOKA_HC", "");
  vi.stubEnv("JIDOKA_HERDR_APP", "");
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-12-01T18:00:00-03:00"));
  calls = [];
  setRunner(fakeHc(TERMS, calls));
  vi.mocked(headers).mockResolvedValue(new Headers({ "tailscale-user-login": OWNER, host: "dashboard-host.tail00000.ts.net" }) as never);
  lines = [];
  for (const k of ["log", "info", "warn", "error", "debug"] as const)
    vi.spyOn(console, k).mockImplementation((...a: unknown[]) => {
      lines.push(a.map((x) => (typeof x === "string" ? x : JSON.stringify(x))).join(" "));
    });
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
  setRunner(missing);
});

// The JSON object of a log line.
const fieldsOf = (line: string) => JSON.parse(/\{.*\}\s*$/.exec(line)?.[0] ?? "null") as Record<string, unknown> | null;

describe("the six server actions of the work order page", () => {
  it("AC29: app/actions.ts exports the six new actions", () => {
    for (const name of NEW) expect(typeof actions[name], name).toBe("function");
  });

  it("AC20: approvePlanAction({ id }) reaches approvePlan: one `hc send -- t810 APPROVED`, one log line with the result", async () => {
    expect(await actions.approvePlanAction({ id: "ACM-9810" })).toEqual({ ok: true });
    expect(sends(calls)).toEqual([["hc", "send", "--", "t810", "APPROVED"]]);
    expect(lines).toHaveLength(1);
    expect(fieldsOf(lines[0])).toMatchObject({ result: "ok" });
  });

  it("AC20: stopPlanAction({ id }) reaches stopPlan: one `hc send -- t850 STOP`", async () => {
    expect(await actions.stopPlanAction({ id: "ACM-9850" })).toEqual({ ok: true });
    expect(sends(calls)).toEqual([["hc", "send", "--", "t850", "STOP"]]);
    expect(lines).toHaveLength(1);
  });

  it("RF11: requestChangesAction logs the length of the text, never the text", async () => {
    const text = "  Split T3 in two: SendHub first, then Herald.  ";
    expect(await actions.requestChangesAction({ id: "ACM-9810", text })).toEqual({ ok: true });
    expect(sends(calls)).toEqual([["hc", "send", "--", "t810", `CHANGES: ${text.trim()}`]]);
    expect(lines).toHaveLength(1);
    expect(fieldsOf(lines[0])).toMatchObject({ result: "ok", chars: text.trim().length });
    for (const word of ["Split", "SendHub", "Herald"]) expect(lines[0]).not.toContain(word);
  });

  it("RF11: answerAskAction({ id, ask, text }) answers the Lead's ask; the log has the length, never the text", async () => {
    const text = "Add the reply-to header in this ticket";
    expect(await actions.answerAskAction({ id: "ACM-9820", ask: "a3", text })).toEqual({ ok: true });
    expect(sends(calls)).toEqual([["hc", "send", "--", "t148", `Re: a3 · deviation · the invoice route also needs the reply-to header: ${text}`]]);
    expect(lines).toHaveLength(1);
    expect(fieldsOf(lines[0])).toMatchObject({ result: "ok", chars: text.length });
    expect(lines[0]).not.toContain("reply-to");
  });

  it("RF11: a refusal is logged too, with the error as the result", async () => {
    expect(await actions.answerAskAction({ id: "ACM-9810", ask: "a9", text: "Yes" })).toEqual({ error: "stale" });
    expect(lines).toHaveLength(1);
    expect(fieldsOf(lines[0])).toMatchObject({ result: "stale" });
    expect(sends(calls)).toEqual([]);
  });

  it("RF10: resumeParentAction({ id }) writes the parent's state file and runs no hc", async () => {
    expect(await actions.resumeParentAction({ id: "ACM-9900" })).toEqual({ ok: true });
    const text = readFileSync(join(WF, "ACM-9900", "state.md"), "utf8");
    expect(text).toMatch(/^status: ready$/m);
    expect(text).toContain(`- ${STAMP} resumed by the user (dashboard)`);
    expect(calls).toEqual([]);
    expect(lines).toHaveLength(1);
  });

  it("RF10: pauseParentAction({ id }) writes on_hold and runs no hc", async () => {
    expect(await actions.pauseParentAction({ id: "ACM-9930" })).toEqual({ ok: true });
    const text = readFileSync(join(WF, "ACM-9930", "state.md"), "utf8");
    expect(text).toMatch(/^status: on_hold$/m);
    expect(text).toContain(`- ${STAMP} paused by the user (dashboard)`);
    expect(calls).toEqual([]);
  });

  it("RNF1: the input is coerced: nothing, a string or wrong types give an error result, never a throw, never a send", async () => {
    vi.mocked(headers).mockResolvedValue(new Headers(LOCAL) as never);
    for (const name of NEW)
      for (const input of [undefined, null, "ACM-9810", { id: 9810 }, { id: ["ACM-9810"], ask: 3, text: { a: 1 } }]) {
        const result = await actions[name](input);
        expect(result, `${name} ${JSON.stringify(input)}`).toEqual({ error: expect.any(String) });
      }
    expect(sends(calls)).toEqual([]);
  });
});

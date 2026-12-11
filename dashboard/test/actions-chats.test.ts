// JIDOKA-ENXUTO P9/P10 · the chat server actions of app/actions.ts, thin over lib/chats.ts:
// - sendChatMessage({ id, text, quotes? }) -> sendToChat({ id, text, quotes, headers })
// - startChat({ account, repo, title, text, model?, effort? }) -> openChat({ ...same, headers })
// Each one coerces its input (a non-string is "", a non-array `quotes` is [], unknown keys are dropped), passes the
// request headers of next/headers (never headers from the input), logs ONE line with the result and the length of the
// text (never the text, never a quote) and returns what the lib returned.
// Here lib/chats.ts is replaced by spies, so the test sees exactly what the action passes. The identity check and the
// real lib are in actions-auth.test.ts.
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { headers } from "next/headers";
import { afterEach, beforeEach, describe, expect, it, vi, type MockInstance } from "vitest";
import { NOW } from "./helpers";

const lib = vi.hoisted(() => ({ sendToChat: vi.fn(), openChat: vi.fn() }));
vi.mock("next/headers", () => ({ headers: vi.fn(), cookies: vi.fn() }));
// app/actions.ts may import lib/chats as `@/lib/chats` or `../lib/chats`: both get the spies.
vi.mock("../lib/chats", async (orig) => ({ ...(await orig<object>()), ...lib }));
vi.mock("@/lib/chats", async () => ({ ...(await vi.importActual<object>("../lib/chats")), ...lib }));

// vitest does not resolve the `@/` alias of tsconfig: every other `@/` import of app/actions.ts goes to the real module.
const ROOT = fileURLToPath(new URL("../", import.meta.url));
for (const [, p] of readFileSync(`${ROOT}app/actions.ts`, "utf8").matchAll(/from\s+["']@\/([^"']+)["']/g))
  if (p !== "lib/chats") vi.doMock(`@/${p}`, () => vi.importActual(`${ROOT}${p}`));

type Quote = { file: string; section: string; text: string };
type Actions = {
  sendChatMessage: (input: unknown) => Promise<unknown>;
  startChat: (input: unknown) => Promise<unknown>;
};
const actions = (await import("../app/actions")) as unknown as Actions;

const OWNER = "dev@example.com";
// The request: the owner over Tailscale.
const REQUEST = { host: "dashboard-host.tail00000.ts.net", "tailscale-user-login": OWNER };
const QUOTE: Quote = { file: "plan.md", section: "T3 · Contracts", text: "SendHub first, then Herald." };
const QUOTE_2: Quote = { file: "goal.md", section: "01 Requirements", text: "RF6 Quote the plan." };
const TEXT = "Confirm the retry order of mail-service"; // 39 characters, no surrounding whitespace

const sameHeaders = (passed: unknown, expected: Record<string, string>) =>
  expect([...new Headers(passed as HeadersInit).entries()].sort()).toEqual([...new Headers(expected).entries()].sort());

let logs: MockInstance[] = [];
const logLines = () => logs.flatMap((s) => s.mock.calls.map((args) => args.map((a) => (typeof a === "string" ? a : JSON.stringify(a))).join(" ")));

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(NOW); // a fixed clock, so a number in the log line's time cannot pass for the length
  vi.stubEnv("JIDOKA_DASHBOARD_OWNER", OWNER);
  vi.mocked(headers).mockResolvedValue(new Headers(REQUEST) as never);
  lib.sendToChat.mockReset().mockResolvedValue({ ok: true });
  lib.openChat.mockReset().mockResolvedValue({ ok: true, id: "t901" });
  logs = (["log", "info", "warn", "error", "debug"] as const).map((m) => vi.spyOn(console, m).mockImplementation(() => {}));
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe("sendChatMessage: thin over sendToChat", () => {
  it("AC12: calls sendToChat once with id, text, quotes and the request headers, and returns its result", async () => {
    const result = { ok: true };
    lib.sendToChat.mockResolvedValue(result);
    expect(await actions.sendChatMessage({ id: "t148", text: TEXT, quotes: [QUOTE] })).toBe(result);
    expect(lib.sendToChat).toHaveBeenCalledTimes(1);
    const arg = lib.sendToChat.mock.calls[0][0];
    expect(Object.keys(arg).sort()).toEqual(["headers", "id", "quotes", "text"]);
    expect(arg).toMatchObject({ id: "t148", text: TEXT, quotes: [QUOTE] });
    sameHeaders(arg.headers, REQUEST);
    expect(lib.openChat).not.toHaveBeenCalled();
  });

  it("AC9: two quotes go to the one sendToChat call, in order", async () => {
    await actions.sendChatMessage({ id: "t148", text: TEXT, quotes: [QUOTE, QUOTE_2] });
    expect(lib.sendToChat).toHaveBeenCalledTimes(1);
    expect(lib.sendToChat.mock.calls[0][0].quotes).toEqual([QUOTE, QUOTE_2]);
  });

  it("AC12: an error of the lib is returned as it is", async () => {
    lib.sendToChat.mockResolvedValue({ error: "not_found" });
    expect(await actions.sendChatMessage({ id: "t999", text: TEXT })).toEqual({ error: "not_found" });
  });

  it("AC29: unknown keys are dropped; `headers` in the input never replaces the request headers", async () => {
    const foreign = { host: "dashboard-host.tail00000.ts.net", "tailscale-user-login": "someone@example.com" };
    vi.mocked(headers).mockResolvedValue(new Headers(foreign) as never);
    await actions.sendChatMessage({ id: "t148", text: TEXT, quotes: [], headers: { host: "127.0.0.1:4400" }, force: true, address: "t1" });
    const arg = lib.sendToChat.mock.calls[0][0];
    expect(Object.keys(arg).sort()).toEqual(["headers", "id", "quotes", "text"]);
    sameHeaders(arg.headers, foreign);
  });

  it("AC12: a non-string id or text becomes an empty string", async () => {
    for (const bad of [148, null, undefined, {}, ["t148"], true]) {
      lib.sendToChat.mockClear();
      await actions.sendChatMessage({ id: bad, text: bad, quotes: [QUOTE] });
      expect(lib.sendToChat.mock.calls[0][0]).toMatchObject({ id: "", text: "", quotes: [QUOTE] });
    }
  });

  it("AC9: a non-array `quotes` (or none) becomes []", async () => {
    for (const bad of ["plan.md", {}, null, undefined, 3, { 0: QUOTE, length: 1 }]) {
      lib.sendToChat.mockClear();
      await actions.sendChatMessage({ id: "t148", text: TEXT, quotes: bad });
      expect(lib.sendToChat.mock.calls[0][0].quotes).toEqual([]);
    }
    lib.sendToChat.mockClear();
    await actions.sendChatMessage({ id: "t148", text: TEXT });
    expect(lib.sendToChat.mock.calls[0][0].quotes).toEqual([]);
  });

  it("AC12: an input that is not an object gives empty values", async () => {
    for (const bad of [null, undefined, "t148", 7]) {
      lib.sendToChat.mockClear();
      await actions.sendChatMessage(bad);
      const arg = lib.sendToChat.mock.calls[0][0];
      expect(arg).toMatchObject({ id: "", text: "", quotes: [] });
      sameHeaders(arg.headers, REQUEST);
    }
  });

  it("AC12: one log line per call, with the result and the length of the text, never the text or a quote", async () => {
    await actions.sendChatMessage({ id: "t148", text: TEXT, quotes: [QUOTE, QUOTE_2] });
    const lines = logLines();
    expect(lines).toHaveLength(1);
    expect(lines[0]).toMatch(new RegExp(`(^|\\D)${TEXT.length}(\\D|$)`));
    expect(lines[0]).toContain("ok");
    for (const secret of [TEXT, "retry order", QUOTE.text, QUOTE.section, QUOTE_2.text, QUOTE_2.section]) expect(lines[0]).not.toContain(secret);
  });

  it("AC12: a refused send is logged once too, with its error", async () => {
    for (const error of ["forbidden", "not_found", "hc_failed"]) {
      for (const s of logs) s.mockClear();
      lib.sendToChat.mockResolvedValue({ error });
      await actions.sendChatMessage({ id: "t148", text: TEXT });
      const lines = logLines();
      expect(lines).toHaveLength(1);
      expect(lines[0]).toContain(error);
      expect(lines[0]).not.toContain(TEXT);
    }
  });
});

describe("startChat: thin over openChat", () => {
  const INPUT = { account: "claude-acme", repo: "/Users/dev/www/app-alfa", title: "Review the retry", text: TEXT, model: "opus", effort: "high" };

  it("RF7: calls openChat once with account, repo, title, text, model, effort and the request headers, and returns its result", async () => {
    const result = { ok: true, id: "t901" };
    lib.openChat.mockResolvedValue(result);
    expect(await actions.startChat(INPUT)).toBe(result);
    expect(lib.openChat).toHaveBeenCalledTimes(1);
    const arg = lib.openChat.mock.calls[0][0];
    expect(Object.keys(arg).sort()).toEqual(["account", "effort", "headers", "model", "repo", "text", "title"]);
    expect(arg).toMatchObject(INPUT);
    sameHeaders(arg.headers, REQUEST);
    expect(lib.sendToChat).not.toHaveBeenCalled();
  });

  it("RF7: without model and effort, the lib gets them empty (it applies its defaults)", async () => {
    const rest = { account: INPUT.account, repo: INPUT.repo, title: INPUT.title, text: INPUT.text };
    await actions.startChat(rest);
    const arg = lib.openChat.mock.calls[0][0];
    expect(arg).toMatchObject(rest);
    expect(arg.model ?? "").toBe("");
    expect(arg.effort ?? "").toBe("");
  });

  it("RF7: an error of the lib is returned as it is", async () => {
    lib.openChat.mockResolvedValue({ error: "unknown_repo" });
    expect(await actions.startChat(INPUT)).toEqual({ error: "unknown_repo" });
  });

  it("AC29: unknown keys are dropped; `headers` in the input never replaces the request headers", async () => {
    const foreign = { host: "dashboard-host.tail00000.ts.net" };
    vi.mocked(headers).mockResolvedValue(new Headers(foreign) as never);
    await actions.startChat({ ...INPUT, headers: { host: "127.0.0.1:4400" }, configDir: "/Users/dev/.claude-acme", ticket: "ACM-398", prompt: "x" });
    const arg = lib.openChat.mock.calls[0][0];
    for (const k of Object.keys(arg)) expect(["account", "effort", "headers", "model", "repo", "text", "title"]).toContain(k);
    sameHeaders(arg.headers, foreign);
  });

  it("RF7: a non-string field becomes an empty string", async () => {
    for (const bad of [1, null, undefined, {}, ["claude"], false]) {
      lib.openChat.mockClear();
      await actions.startChat({ account: bad, repo: bad, title: bad, text: bad, model: bad, effort: bad });
      const arg = lib.openChat.mock.calls[0][0];
      expect(arg).toMatchObject({ account: "", repo: "", title: "", text: "" });
      expect(arg.model ?? "").toBe("");
      expect(arg.effort ?? "").toBe("");
    }
  });

  it("RF7: an input that is not an object gives empty values", async () => {
    for (const bad of [null, undefined, "claude", 7]) {
      lib.openChat.mockClear();
      await actions.startChat(bad);
      expect(lib.openChat.mock.calls[0][0]).toMatchObject({ account: "", repo: "", title: "", text: "" });
    }
  });

  it("RF7: one log line per call, with the result and the length of the text, never the text", async () => {
    await actions.startChat(INPUT);
    let lines = logLines();
    expect(lines).toHaveLength(1);
    expect(lines[0]).toMatch(new RegExp(`(^|\\D)${TEXT.length}(\\D|$)`));
    expect(lines[0]).toContain("ok");
    expect(lines[0]).not.toContain(TEXT);
    expect(lines[0]).not.toContain("retry order");

    for (const s of logs) s.mockClear();
    lib.openChat.mockResolvedValue({ error: "unknown_account" });
    await actions.startChat(INPUT);
    lines = logLines();
    expect(lines).toHaveLength(1);
    expect(lines[0]).toContain("unknown_account");
    expect(lines[0]).not.toContain(TEXT);
  });
});

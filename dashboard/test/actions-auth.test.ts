// JIDOKA-ENXUTO RNF1 / AC29 · every server action of app/actions.ts that writes checks the identity first. The list of
// actions comes from the module itself, so an action added later without the check fails here. The only exception is
// setLanguage (a cookie of the person's own browser). The three refused shapes are the ones of lib/auth.ts: a
// Tailscale login that is not the owner's, another `tailscale-*` header without a login, a non-local host without any
// Tailscale header. A refusal returns { error: "forbidden" }, runs no command and writes no file.
// Then the owner's path through the real lib/chats.ts: one `hc send -- <address> <message>` with the quotes (AC8, AC9,
// AC12). Every command goes to a fake runner; every file is in a temp folder.
import { mkdirSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { headers } from "next/headers";
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { setRunner as setHerdrRunner } from "../lib/sources/herdr";
import { snapshot, type Run } from "./helpers";

vi.mock("next/headers", () => ({ headers: vi.fn(), cookies: vi.fn() }));

// vitest does not resolve the `@/` alias of tsconfig: every `@/` import of app/actions.ts goes to the real module.
const ROOT = fileURLToPath(new URL("../", import.meta.url));
for (const [, p] of readFileSync(`${ROOT}app/actions.ts`, "utf8").matchAll(/from\s+["']@\/([^"']+)["']/g))
  vi.doMock(`@/${p}`, () => vi.importActual(`${ROOT}${p}`));

const actions = (await import("../app/actions")) as unknown as Record<string, unknown>;
type Action = (input: unknown) => Promise<unknown>;

// The one exported function that needs no identity check. Keep this list exactly as it is.
const ALLOW = ["setLanguage"];
// The writers added by later rounds: they must be exported, and they must be checked. P8b (approve, answer and resume
// from the work order page) adds the last six.
const NEW = [
  "sendChatMessage",
  "startChat",
  "approvePlanAction",
  "stopPlanAction",
  "requestChangesAction",
  "answerAskAction",
  // PLANO-SEM-PAI P2: the ticket pause, resume and plan-only replace resumeParentAction and pauseParentAction.
  "pauseTicketsAction",
  "resumeTicketsAction",
  "planOnlyThisTicketAction",
];
const EXPORTED = Object.keys(actions).filter((k) => typeof actions[k] === "function");
const CHECKED = [...new Set([...EXPORTED.filter((k) => !ALLOW.includes(k)), ...NEW])].sort();

const OWNER = "dev@example.com";
const REFUSED: [string, Record<string, string>][] = [
  ["a Tailscale login that is not the owner's", { "tailscale-user-login": "someone@example.com", host: "127.0.0.1:4400" }],
  ["another tailscale-* header without a login", { "tailscale-user-name": "Alex", host: "127.0.0.1:4400" }],
  ["a non-local host without Tailscale headers", { host: "dashboard-host.tail00000.ts.net" }],
];

const PLAN_QUOTE = { file: "plan.md", section: "T3 · Contracts", text: "SendHub first, then Herald." };
const GOAL_QUOTE = { file: "goal.md", section: "01 Requirements", text: "RF6 Quote the plan.\nKeep the section." };
// A valid input of each known action; an action added later gets {} (the check must come before any input check).
const INPUTS: Record<string, unknown> = {
  sendChatMessage: { id: "t148", text: "Please confirm.", quotes: [PLAN_QUOTE] },
  startChat: { account: "claude-acme", repo: "/Users/dev/www/app-alfa", title: "Review the retry", text: "Review the mail-service retry" },
  approvePlanAction: { id: "ACM-399" },
  stopPlanAction: { id: "ACM-399" },
  requestChangesAction: { id: "ACM-399", text: "Split T3 in two." },
  answerAskAction: { id: "ACM-399", ask: "a1", text: "SendHub" },
  pauseTicketsAction: { ids: ["ACM-398"] },
  resumeTicketsAction: { ids: ["ACM-398"] },
  planOnlyThisTicketAction: { id: "ACM-398" },
};

const LS = {
  terminals: [
    {
      address: "t148",
      agent: "claude-code",
      cwd: "/Users/dev/www/app-alfa-acm-398",
      name: "lead-acm-398",
      state: "live",
      status: "working",
      where: "acme · Billing retry flow / ACM-398 send invoice emails",
    },
  ],
};

const tmp = mkdtempSync(join(tmpdir(), "enxuto-actions-"));
afterAll(() => rmSync(tmp, { recursive: true, force: true }));
let n = 0;
let R = "";
let calls: string[][] = [];

// Every command of every runner is recorded. hc answers `ls` and `send`; anything else fails.
const fake: Run = async (cmd, args) => {
  calls.push([cmd, ...args]);
  if (cmd === "hc" && args[0] === "ls") return JSON.stringify(LS);
  if (cmd === "hc" && args[0] === "send") return "";
  throw new Error(`unexpected command: ${cmd} ${args.join(" ")}`);
};

const request = (h: Record<string, string>) => vi.mocked(headers).mockResolvedValue(new Headers(h) as never);

beforeEach(() => {
  R = join(tmp, `t-${++n}`);
  for (const d of ["claude-workflows", "Users/dev/.claude/projects", "Users/dev/.claude-acme/projects"]) mkdirSync(join(R, d), { recursive: true });
  vi.stubEnv("HOME", "/Users/dev");
  vi.stubEnv("JIDOKA_WORKFLOWS", join(R, "claude-workflows"));
  vi.stubEnv("JIDOKA_VAULT", join(R, "vault"));
  vi.stubEnv("JIDOKA_CLAUDE_HOMES", `${join(R, "Users/dev/.claude")},${join(R, "Users/dev/.claude-acme")}`);
  vi.stubEnv("JIDOKA_SECRETS", join(R, "secrets.json"));
  vi.stubEnv("JIDOKA_DASHBOARD_OWNER", OWNER);
  vi.stubEnv("JIDOKA_HC", "");
  vi.stubEnv("JIDOKA_HERDR_APP", "");
  calls = [];
  setHerdrRunner(fake);
  vi.spyOn(console, "log").mockImplementation(() => {});
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe("AC29: every write action of app/actions.ts checks the identity first", () => {
  it("AC29: the allow-list is exactly setLanguage, and every other exported function is checked", () => {
    expect(ALLOW).toEqual(["setLanguage"]);
    expect(EXPORTED).toContain("setLanguage");
    // The new writers are exported functions of the module (so the table below covers them).
    expect(EXPORTED).toEqual(expect.arrayContaining(NEW));
    expect(CHECKED).toEqual(EXPORTED.filter((k) => !ALLOW.includes(k)).sort());
  });

  // P13 (RF16): the two writers of the CTO pages are gone with them, not left unused.
  it("AC27: app/actions.ts exports neither sendToCto nor saveSetting", () => {
    expect(EXPORTED).not.toContain("sendToCto");
    expect(EXPORTED).not.toContain("saveSetting");
  });

  for (const name of CHECKED) {
    for (const [shape, h] of REFUSED) {
      it(`AC29: ${name} refuses ${shape} with forbidden, zero runner calls and no file written`, async () => {
        expect(typeof actions[name]).toBe("function");
        request(h);
        const before = snapshot(R);
        expect(await (actions[name] as Action)(INPUTS[name] ?? {})).toEqual({ error: "forbidden" });
        expect(calls).toEqual([]);
        expect(snapshot(R)).toEqual(before);
      });
    }
  }
});

describe("the owner's path of sendChatMessage, through the real lib/chats.ts", () => {
  const MESSAGE = [
    "> plan.md · T3 · Contracts",
    "> SendHub first, then Herald.",
    "",
    "> goal.md · 01 Requirements",
    "> RF6 Quote the plan.",
    "> Keep the section.",
    "",
    "Please confirm.",
  ].join("\n");

  it("AC12: the owner's Tailscale login sends exactly one `hc send -- t148 <message>`, without --force", async () => {
    request({ "tailscale-user-login": OWNER, host: "dashboard-host.tail00000.ts.net" });
    const send = actions.sendChatMessage as Action;
    expect(await send({ id: "t148", text: "Please confirm.", quotes: [PLAN_QUOTE, GOAL_QUOTE] })).toEqual({ ok: true });
    const sends = calls.filter((c) => c[1] === "send");
    expect(sends).toEqual([["hc", "send", "--", "t148", MESSAGE]]);
    expect(calls.flat()).not.toContain("--force");
  });

  it("AC8: the sent text carries the file, the section and the excerpt of the quote", async () => {
    request({ host: "127.0.0.1:4400" });
    await (actions.sendChatMessage as Action)({ id: "t148", text: "Why Herald second?", quotes: [PLAN_QUOTE] });
    const sent = calls.find((c) => c[1] === "send")?.[4] ?? "";
    expect(sent).toContain("plan.md");
    expect(sent).toContain("T3 · Contracts");
    expect(sent).toContain("SendHub first, then Herald.");
    expect(sent.endsWith("Why Herald second?")).toBe(true);
  });

  it("AC9: two quotes go in the same message, in one send", async () => {
    request({ host: "127.0.0.1:4400" });
    await (actions.sendChatMessage as Action)({ id: "t148", text: "", quotes: [PLAN_QUOTE, GOAL_QUOTE] });
    const sends = calls.filter((c) => c[1] === "send");
    expect(sends).toHaveLength(1);
    expect(sends[0][4].match(/^> (plan|goal)\.md · /gm)).toHaveLength(2);
  });

  it("AC12: a chat that is not live gives not_found and no send", async () => {
    request({ host: "127.0.0.1:4400" });
    expect(await (actions.sendChatMessage as Action)({ id: "t999", text: "hi" })).toEqual({ error: "not_found" });
    expect(calls.filter((c) => c[1] === "send")).toEqual([]);
  });

  it("RF7: startChat reaches openChat for the owner: an empty first message is refused before any command", async () => {
    request({ "tailscale-user-login": OWNER, host: "dashboard-host.tail00000.ts.net" });
    expect(await (actions.startChat as Action)({ account: "claude-acme", repo: "/Users/dev/www/app-alfa", title: "Review", text: "   " })).toEqual({
      error: "empty",
    });
    expect(calls).toEqual([]);
  });
});

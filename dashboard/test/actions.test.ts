// JIDOKA-ENXUTO UI-PLAN (P8, P11, P12) · app/actions.ts: the server actions (thin: headers from next/headers, coerce
// the input, one log line with the result and lengths only).
// - New actions: planLink, resolvePlanLink, saveClientSettings, saveLinearTokenSetting, clearLinearTokenSetting. Each
//   takes one object (contract fixed). ACCOUNT-SKILL: saveRepoSkillSetting is removed; saveClientSettings carries
//   `onPrOpen` (a skill name or null) to saveClient.
// - AC29: built from the module's own exports, with the allow-list exactly ["setLanguage"]: every other export returns
//   `{ error: "forbidden" }` for the three non-owner request shapes of lib/auth.ts, with zero runner calls, zero fetch
//   calls and zero file writes.
// - AC23: the token action never logs more than the last 4 characters of the token; no action logs a title or a URL's
//   query string.
// next/headers is mocked; the `@/` imports of the file are mapped to the real modules (vitest has no `@/` alias).
// Everything lives in a temp folder; fetch is a stub; hc and herdr-app go through a recording runner.
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { setRunner } from "../lib/sources/herdr";
import { missing, snapshot } from "./helpers";
import { realTmp } from "./runner-fixtures";

const h = vi.hoisted(() => ({ current: {} as Record<string, string> }));
vi.mock("next/headers", () => ({
  headers: async () => new Headers(h.current),
  cookies: async () => ({ set: () => {}, get: () => undefined }),
}));

// `@/x` -> the real `../x`, for app/actions.ts and every file it reaches through `@/`.
function mapAliases(file: string, seen = new Set<string>()) {
  for (const [, spec] of readFileSync(file, "utf8").matchAll(/from\s+["'](@\/[^"']+)["']/g)) {
    if (seen.has(spec)) continue;
    seen.add(spec);
    const rel = `../${spec.slice(2)}`;
    vi.doMock(spec, () => import(/* @vite-ignore */ rel));
    const real = [".ts", ".tsx", "/index.ts"].map((e) => fileURLToPath(new URL(rel + e, import.meta.url))).find(existsSync);
    if (real) mapAliases(real, seen);
  }
}
mapAliases(fileURLToPath(new URL("../app/actions.ts", import.meta.url)));

const actions = async () => (await import("../app/actions")) as unknown as Record<string, (input?: unknown) => Promise<unknown>>;

const TOKEN = "test-token-aaaaaaaaWXYZ";
const LOCAL = { host: "127.0.0.1:4400" };
const NON_OWNERS: [string, Record<string, string>][] = [
  ["a Tailscale login that is not the owner", { "tailscale-user-login": "someone@example.com", host: "dashboard-host.tail00000.ts.net" }],
  ["another tailscale-* header without a login", { "tailscale-user-name": "Alex", host: "127.0.0.1:4400" }],
  ["a non-local host without Tailscale headers", { host: "dashboard-host.tail00000.ts.net" }],
];
const NEW_ACTIONS = ["planLink", "resolvePlanLink", "saveClientSettings", "saveLinearTokenSetting", "clearLinearTokenSetting"];

let root: string;
let home: string;
let W: string;
let ALFA: string;
let runs: string[][];
let fetchSpy: ReturnType<typeof vi.fn>;

// One input that has every field any action reads.
const ANY = () => ({
  url: "https://linear.app/acme/issue/ACM-7120/export-contracts-as-pdf",
  account: "claude-acme",
  repo: ALFA,
  skill: "pr-babysit",
  onPrOpen: "pr-babysit",
  token: TOKEN,
  maxParallel: 2,
  autoIntake: true,
  repos: [ALFA],
  model: "opus",
  effort: "high",
  ref: "app-alfa:a1",
  at: null,
  ask: "approve?",
  text: "yes",
  id: "t1",
  title: "Export contracts as PDF",
});

const viewerReply = () =>
  new Response(JSON.stringify({ data: { viewer: { id: "u1", name: "Alex", displayName: "alex", email: "dev@example.com", organization: { id: "o1", name: "Acme", urlKey: "acme" } } } }), {
    status: 200,
    headers: { "content-type": "application/json" },
  });

beforeEach(() => {
  root = realTmp("jidoka-actions-");
  home = join(root, "home");
  W = join(root, "workflows");
  ALFA = join(home, "www", "app-alfa");
  const homes = ["claude", "claude-acme"].map((n) => join(home, `.${n}`));
  for (const d of [ALFA, W, join(root, "skills", "pr-babysit"), ...homes.map((x) => join(x, "projects"))]) mkdirSync(d, { recursive: true });
  vi.stubEnv("HOME", home);
  vi.stubEnv("JIDOKA_WORKFLOWS", W);
  vi.stubEnv("JIDOKA_CLAUDE_HOMES", homes.join(","));
  vi.stubEnv("JIDOKA_SKILLS_DIR", join(root, "skills"));
  vi.stubEnv("JIDOKA_SECRETS", join(root, "secrets", "secrets.json"));
  vi.stubEnv("JIDOKA_DASHBOARD_OWNER", "dev@example.com");
  vi.stubEnv("JIDOKA_HC", "");
  vi.stubEnv("JIDOKA_HERDR_APP", "");
  runs = [];
  setRunner(async (cmd, args) => {
    runs.push([cmd, ...args]);
    throw new Error(`unexpected command: ${cmd}`);
  });
  fetchSpy = vi.fn(async () => viewerReply());
  vi.stubGlobal("fetch", fetchSpy);
  h.current = { ...LOCAL };
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  setRunner(missing);
  rmSync(root, { recursive: true, force: true });
});

// Every console line written while `fn` runs.
async function logged(fn: () => Promise<unknown>) {
  const lines: string[] = [];
  const spies = (["log", "info", "warn", "error", "debug"] as const).map((k) =>
    vi.spyOn(console, k).mockImplementation((...a: unknown[]) => {
      lines.push(a.map((x) => (typeof x === "string" ? x : JSON.stringify(x))).join(" "));
    }),
  );
  try {
    return { result: await fn(), lines };
  } finally {
    for (const s of spies) s.mockRestore();
  }
}

describe("AC29: every action but setLanguage checks the identity first", () => {
  it("app/actions.ts exports the five new actions", async () => {
    const m = await actions();
    for (const name of NEW_ACTIONS) expect(typeof m[name], name).toBe("function");
  });

  for (const [name, headers] of NON_OWNERS)
    it(`AC29: ${name}: every exported action except setLanguage returns forbidden, with zero runner calls, fetch calls and file writes`, async () => {
      const m = await actions();
      const fns = Object.keys(m).filter((k) => typeof m[k] === "function" && k !== "setLanguage");
      expect(fns.length).toBeGreaterThanOrEqual(2 + NEW_ACTIONS.length);
      h.current = headers;
      for (const fn of fns) {
        const before = snapshot(root);
        const { result } = await logged(() => m[fn](ANY()));
        expect(result, fn).toEqual({ error: "forbidden" });
        expect(snapshot(root), `${fn} wrote a file`).toEqual(before);
      }
      expect(runs).toEqual([]);
      expect(fetchSpy).not.toHaveBeenCalled();
    });

  it("the owner's login and a local request pass the check of every new action", async () => {
    const m = await actions();
    for (const headers of [LOCAL, { "tailscale-user-login": "dev@example.com", host: "dashboard-host.tail00000.ts.net" }]) {
      h.current = headers;
      for (const fn of NEW_ACTIONS) {
        const input = fn === "resolvePlanLink" || fn === "planLink" ? { ...ANY(), url: "https://tracker.example.com/acme/tickets/ACM-512/fix-login-redirect" } : ANY();
        const { result } = await logged(() => m[fn](input));
        expect(result, `${fn} ${JSON.stringify(headers)}`).not.toEqual({ error: "forbidden" });
      }
    }
  });
});

describe("AC23: what the actions log", () => {
  // The 5-character windows that reach into the token's secret part (after the neutral `test-token-` prefix): a log line
  // may say "token", never 5 characters of the token's own tail.
  const windows = (s: string) => Array.from({ length: s.length - 4 }, (_, i) => s.slice(i, i + 5)).filter((_, i) => i + 5 > "test-token-".length);

  it("AC23: saveLinearTokenSetting logs one line with no more than the last 4 characters of the token, and returns no token", async () => {
    const m = await actions();
    const { result, lines } = await logged(() => m.saveLinearTokenSetting({ account: "claude-acme", token: TOKEN }));

    expect(result).toEqual({ ok: true, workspace: "Acme", last4: "WXYZ" });
    expect(lines).toHaveLength(1);
    for (const w of windows(TOKEN)) expect(lines.join("\n")).not.toContain(w);
    // the token went to Linear in the Authorization header, nowhere else
    expect(fetchSpy).toHaveBeenCalledTimes(1);
  });

  it("AC23: a token Linear rejects: linear_auth, one line, still no part of the token", async () => {
    fetchSpy.mockImplementation(async () => new Response(JSON.stringify({ errors: [{ message: "Authentication required", extensions: { code: "AUTHENTICATION_ERROR" } }] }), { status: 401 }));
    const m = await actions();
    const { result, lines } = await logged(() => m.saveLinearTokenSetting({ account: "claude-acme", token: TOKEN }));

    expect(result).toEqual({ error: "linear_auth" });
    expect(lines).toHaveLength(1);
    for (const w of windows(TOKEN)) expect(lines.join("\n")).not.toContain(w);
    expect(existsSync(join(root, "secrets", "secrets.json"))).toBe(false);
  });

  it("AC23: clearLinearTokenSetting logs one line and no token", async () => {
    const m = await actions();
    await logged(() => m.saveLinearTokenSetting({ account: "claude-acme", token: TOKEN }));
    const { result, lines } = await logged(() => m.clearLinearTokenSetting({ account: "claude-acme" }));
    expect(result).toEqual({ ok: true });
    expect(lines).toHaveLength(1);
    for (const w of windows(TOKEN)) expect(lines.join("\n")).not.toContain(w);
  });

  it("planLink and resolvePlanLink log one line each, without the title or the URL's query string", async () => {
    const url = "https://tracker.example.com/acme/tickets/ACM-512/fix-login-redirect?session=qwerty12345";
    const m = await actions();
    for (const [fn, input] of [
      ["resolvePlanLink", { url }],
      ["planLink", { url, account: "claude-acme", repo: ALFA }],
    ] as const) {
      const { lines } = await logged(() => m[fn](input));
      expect(lines, fn).toHaveLength(1);
      for (const bad of ["qwerty12345", "session=", "fix login redirect"]) expect(lines[0], fn).not.toContain(bad);
    }
  });

  it("resolvePlanLink returns the resolved link to the owner (the title is for the screen, not the log)", async () => {
    const m = await actions();
    expect(await m.resolvePlanLink({ url: "https://tracker.example.com/acme/tickets/ACM-512/fix-login-redirect" })).toEqual({
      ticket: "ACM-512",
      title: "fix login redirect",
      url: "https://tracker.example.com/acme/tickets/ACM-512/fix-login-redirect",
      kind: "other",
      suggestedAccount: null,
      children: null,
    });
  });
});

// ---------- ACCOUNT-SKILL: the account's post-PR skill goes through saveClientSettings ----------

describe("ACCOUNT-SKILL: saveClientSettings carries onPrOpen; saveRepoSkillSetting is gone", () => {
  const saved = () => JSON.parse(readFileSync(join(W, "settings.json"), "utf8"));
  beforeEach(() => writeFileSync(join(root, "skills", "pr-babysit", "SKILL.md"), "---\nname: pr-babysit\ndescription: Watch one open pull request until it merges.\n---\n"));

  it("AC-REMOVED: app/actions.ts no longer exports saveRepoSkillSetting", async () => {
    expect("saveRepoSkillSetting" in (await actions())).toBe(false);
  });

  it("AC-ACTION: the owner saves the account's skill: clients.<account>.onPrOpen = { skill }, nothing under repos, one log line", async () => {
    const m = await actions();
    const { result, lines } = await logged(() => m.saveClientSettings({ account: "claude-acme", onPrOpen: "pr-babysit" }));
    expect(result).toEqual({ ok: true });
    expect(saved()).toEqual({ clients: { "claude-acme": { onPrOpen: { skill: "pr-babysit" } } } });
    expect(lines).toHaveLength(1);
  });

  it("AC-ACTION: onPrOpen null saves the explicit none, { skill: null }", async () => {
    const m = await actions();
    await logged(() => m.saveClientSettings({ account: "claude-acme", onPrOpen: "pr-babysit" }));
    const { result } = await logged(() => m.saveClientSettings({ account: "claude-acme", onPrOpen: null }));
    expect(result).toEqual({ ok: true });
    expect(saved().clients["claude-acme"].onPrOpen).toEqual({ skill: null });
  });

  it("AC-ACTION: a skill that is not installed is unknown_skill; nothing written", async () => {
    const m = await actions();
    const { result } = await logged(() => m.saveClientSettings({ account: "claude-acme", onPrOpen: "acme-gone" }));
    expect(result).toEqual({ error: "unknown_skill" });
    expect(existsSync(join(W, "settings.json"))).toBe(false);
  });
});

// ---------- SHORTCUT: the Shortcut token actions, on the path of the Linear ones ----------

describe("SHORTCUT: saveShortcutTokenSetting and clearShortcutTokenSetting", () => {
  const windows = (s: string) => Array.from({ length: s.length - 4 }, (_, i) => s.slice(i, i + 5)).filter((_, i) => i + 5 > "test-token-".length);
  const memberReply = () =>
    new Response(JSON.stringify({ id: "00000000-0000-4000-8000-000000000101", name: "Alex", mention_name: "alex", role: "member", is_owner: false, workspace2: { name: "Acme", url_slug: "acme" }, organization2: { id: "o1" } }), {
      status: 200,
      headers: { "content-type": "application/json" },
    });

  it("app/actions.ts exports both, each taking one object", async () => {
    const m = await actions();
    for (const name of ["saveShortcutTokenSetting", "clearShortcutTokenSetting"]) expect(typeof m[name], name).toBe("function");
  });

  it("the owner saves a token: validated with Shortcut (Shortcut-Token header, no Authorization), one log line, no part of the token", async () => {
    fetchSpy.mockImplementation(async () => memberReply());
    const m = await actions();
    const { result, lines } = await logged(() => m.saveShortcutTokenSetting({ account: "claude-acme", token: TOKEN }));

    expect(result).toEqual({ ok: true, workspace: "Acme", last4: "WXYZ" });
    expect(lines).toHaveLength(1);
    for (const w of windows(TOKEN)) expect(lines.join("\n")).not.toContain(w);
    expect(fetchSpy).toHaveBeenCalledTimes(1);
    const [url, init] = fetchSpy.mock.calls[0] as [string, RequestInit];
    expect(String(url)).toBe("https://api.app.shortcut.com/api/v3/member");
    const h = new Headers(init.headers);
    expect(h.get("shortcut-token")).toBe(TOKEN);
    expect(h.has("authorization")).toBe(false);
  });

  it("a token Shortcut rejects (401): shortcut_auth, one line, nothing stored", async () => {
    fetchSpy.mockImplementation(async () => new Response(JSON.stringify({ message: "Unauthorized" }), { status: 401 }));
    const m = await actions();
    const { result, lines } = await logged(() => m.saveShortcutTokenSetting({ account: "claude-acme", token: TOKEN }));
    expect(result).toEqual({ error: "shortcut_auth" });
    expect(lines).toHaveLength(1);
    for (const w of windows(TOKEN)) expect(lines.join("\n")).not.toContain(w);
    expect(existsSync(join(root, "secrets", "secrets.json"))).toBe(false);
  });

  it("clearShortcutTokenSetting logs one line and no token", async () => {
    fetchSpy.mockImplementation(async () => memberReply());
    const m = await actions();
    await logged(() => m.saveShortcutTokenSetting({ account: "claude-acme", token: TOKEN }));
    const { result, lines } = await logged(() => m.clearShortcutTokenSetting({ account: "claude-acme" }));
    expect(result).toEqual({ ok: true });
    expect(lines).toHaveLength(1);
    for (const w of windows(TOKEN)) expect(lines.join("\n")).not.toContain(w);
  });
});

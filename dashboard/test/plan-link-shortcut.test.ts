// SHORTCUT · lib/plan-link.ts `resolveLink(url, deps)` with a Shortcut URL. deps gain `{ shortcutWorkspace,
// shortcutToken, createShortcut }` next to the Linear ones.
// - A Shortcut story or epic URL (lib/shortcut.ts parseShortcutUrl) whose workspace equals the saved Shortcut workspace
//   urlKey of an account (the first in listAccounts order): that account is the suggestion and its Shortcut token
//   resolves it. Story -> ticket `sc-<id>`, kind issue; epic -> ticket `sc-epic-<id>`, kind project, children = its
//   stories. Errors: shortcut_auth (ShortcutError auth), shortcut_unavailable (any other throw), not_found (null).
// - No such account: the loose link of today (kind other, no suggestion, no call), with ticket `sc-<id>` / `sc-epic-<id>`.
// Every client is a fake; every token is fake. The modules are loaded per test.
import { describe, expect, it, vi } from "vitest";

const resolve = async (url: string, d: unknown) => (await import("../lib/plan-link")).resolveLink(url, d as never);
const ShortcutError = async () => (await import("../lib/shortcut")).ShortcutError;

const TOKEN = "test-token-aaaaaaaaWXYZ";
const OTHER = "test-token-bbbbbbbbQRST";
const LINEAR = "test-token-ccccccccMNOP";
const SAFE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;
const ACCOUNTS = [
  { name: "claude", configDir: "/Users/dev/.claude" },
  { name: "claude-acme", configDir: "/Users/dev/.claude-acme" },
  { name: "claude-beta", configDir: "/Users/dev/.claude-beta" },
];

const STORY_URL = "https://app.shortcut.com/acme/story/101/fix-the-login";
const STORY = { kind: "issue", identifier: "sc-101", title: "Fix the login", url: STORY_URL };
const EPIC_URL = "https://app.shortcut.com/acme/epic/7/billing-retry-flow";
const EPIC = {
  kind: "project",
  name: "Billing retry flow",
  url: EPIC_URL,
  identifier: "sc-epic-7",
  issues: [201, 202, 203].map((id) => ({ identifier: `sc-${id}`, title: `Story ${id}`, url: `https://app.shortcut.com/acme/story/${id}` })),
};

type Saved = { linear?: Record<string, { name: string; urlKey: string }>; shortcut?: Record<string, { name: string; urlKey: string }> };
function deps(resolved: unknown = STORY, saved: Saved = { shortcut: { "claude-acme": { name: "Acme", urlKey: "acme" }, "claude-beta": { name: "Beta Labs", urlKey: "beta-labs" } } }) {
  const scTokens: Record<string, string> = { "claude-acme": TOKEN, "claude-beta": OTHER };
  const resolveUrl = vi.fn(async (url: string) => (void url, resolved instanceof Error ? Promise.reject(resolved) : resolved));
  const linearResolve = vi.fn();
  return {
    listAccounts: vi.fn(async () => ACCOUNTS),
    linearWorkspace: vi.fn(async (a: string) => saved.linear?.[a] ?? null),
    linearToken: vi.fn(async (a: string) => (saved.linear?.[a] ? LINEAR : null)),
    createLinear: vi.fn((o: { token: string }) => (void o, { resolveUrl: linearResolve, viewer: vi.fn(), notifications: vi.fn(), myTodo: vi.fn() })),
    shortcutWorkspace: vi.fn(async (a: string) => saved.shortcut?.[a] ?? null),
    shortcutToken: vi.fn(async (a: string) => (saved.shortcut?.[a] ? (scTokens[a] ?? null) : null)),
    createShortcut: vi.fn((o: { token: string }) => (void o, { resolveUrl, member: vi.fn(), myTodo: vi.fn() })),
    resolveUrl,
  };
}
const tokensUsed = (d: ReturnType<typeof deps>) => d.createShortcut.mock.calls.map((c) => c[0].token);

describe("resolveLink: a Shortcut URL of a saved workspace", () => {
  it("a story: ticket sc-<id>, kind issue, the workspace's account is the suggestion and only its token is used", async () => {
    const d = deps();
    expect(await resolve(STORY_URL, d)).toEqual({ ticket: "sc-101", title: "Fix the login", url: STORY_URL, kind: "issue", suggestedAccount: "claude-acme", children: null });
    expect(tokensUsed(d)).toEqual([TOKEN]);
    expect(d.resolveUrl).toHaveBeenCalledWith(STORY_URL);
    expect(d.createLinear).not.toHaveBeenCalled();
  });

  it("a story URL with no slug resolves the same, with the API's url", async () => {
    const d = deps();
    expect(await resolve("https://app.shortcut.com/acme/story/101", d)).toMatchObject({ ticket: "sc-101", title: "Fix the login", url: STORY_URL, kind: "issue" });
  });

  it("an epic: ticket sc-epic-<id>, kind project, children = its number of stories", async () => {
    const d = deps(EPIC);
    expect(await resolve(EPIC_URL, d)).toEqual({ ticket: "sc-epic-7", title: "Billing retry flow", url: EPIC_URL, kind: "project", suggestedAccount: "claude-acme", children: 3 });
  });

  it("another workspace suggests its own account and uses only that account's token", async () => {
    const url = "https://app.shortcut.com/beta-labs/story/42/fix-the-export";
    const d = deps({ kind: "issue", identifier: "sc-42", title: "Fix the export", url });
    expect(await resolve(url, d)).toMatchObject({ ticket: "sc-42", suggestedAccount: "claude-beta", kind: "issue" });
    expect(tokensUsed(d)).toEqual([OTHER]);
  });

  it("two accounts with the same workspace: the first in listAccounts order", async () => {
    const ws = { name: "Acme", urlKey: "acme" };
    const d = deps(STORY, { shortcut: { claude: ws, "claude-acme": ws } });
    d.shortcutToken.mockImplementation(async (a: string) => ({ claude: OTHER, "claude-acme": TOKEN })[a] ?? null);
    expect(await resolve(STORY_URL, d)).toMatchObject({ suggestedAccount: "claude" });
    expect(tokensUsed(d)).toEqual([OTHER]);
  });

  it("every ticket is a safe folder name", async () => {
    for (const [url, r, ticket] of [
      [STORY_URL, STORY, "sc-101"],
      [EPIC_URL, EPIC, "sc-epic-7"],
    ] as const) {
      const out = (await resolve(url, deps(r))) as { ticket: string };
      expect(out.ticket).toBe(ticket);
      expect(SAFE.test(out.ticket)).toBe(true);
    }
  });

  it("not_found when Shortcut resolves nothing", async () => {
    expect(await resolve(STORY_URL, deps(null))).toEqual({ error: "not_found" });
  });

  it("shortcut_auth for an auth error; shortcut_unavailable for a rate limit, a network or an API error", async () => {
    const E = await ShortcutError();
    expect(await resolve(STORY_URL, deps(new E("auth", "Shortcut: HTTP 401")))).toEqual({ error: "shortcut_auth" });
    for (const kind of ["rate_limited", "network", "api"] as const) expect(await resolve(STORY_URL, deps(new E(kind, `Shortcut: ${kind}`))), kind).toEqual({ error: "shortcut_unavailable" });
  });
});

describe("resolveLink: a Shortcut URL of no saved Shortcut workspace", () => {
  it("a story: the loose link with ticket sc-<id>, no suggestion, no call", async () => {
    const url = "https://app.shortcut.com/gama/story/101/fix-the-login";
    const d = deps();
    expect(await resolve(url, d)).toEqual({ ticket: "sc-101", title: "fix the login", url, kind: "other", suggestedAccount: null, children: null });
    expect(d.createShortcut).not.toHaveBeenCalled();
    expect(d.createLinear).not.toHaveBeenCalled();
  });

  it("an epic: the loose link with ticket sc-epic-<id>", async () => {
    const url = "https://app.shortcut.com/gama/epic/7/billing-retry-flow";
    const d = deps(EPIC);
    expect(await resolve(url, d)).toMatchObject({ ticket: "sc-epic-7", kind: "other", suggestedAccount: null, children: null });
    expect(d.createShortcut).not.toHaveBeenCalled();
  });

  it("a story URL with no slug still gets ticket sc-<id>", async () => {
    expect(await resolve("https://app.shortcut.com/gama/story/101", deps())).toMatchObject({ ticket: "sc-101", kind: "other" });
  });

  it("a Linear workspace with the same urlKey does not count: no Linear or Shortcut call", async () => {
    const d = deps(STORY, { linear: { "claude-acme": { name: "Acme", urlKey: "acme" } } });
    expect(await resolve(STORY_URL, d)).toMatchObject({ ticket: "sc-101", kind: "other", suggestedAccount: null });
    expect(d.createShortcut).not.toHaveBeenCalled();
    expect(d.createLinear).not.toHaveBeenCalled();
  });

  it("a Shortcut workspace with the same urlKey does not resolve a Linear URL", async () => {
    const url = "https://linear.app/acme/issue/ACM-7120/export-contracts-as-pdf";
    const d = deps();
    expect(await resolve(url, d)).toMatchObject({ ticket: "ACM-7120", kind: "other", suggestedAccount: null });
    expect(d.createShortcut).not.toHaveBeenCalled();
    expect(d.createLinear).not.toHaveBeenCalled();
  });
});

describe("the real dependencies of the Planejar action (lib/intake.ts intakeDeps)", () => {
  it("include shortcutWorkspace, shortcutToken and createShortcut", async () => {
    const d = (await import("../lib/intake")).intakeDeps() as unknown as Record<string, unknown>;
    for (const k of ["shortcutWorkspace", "shortcutToken", "createShortcut"]) expect(typeof d[k], k).toBe("function");
  });
});

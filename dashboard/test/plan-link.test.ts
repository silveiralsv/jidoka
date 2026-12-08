// JIDOKA-ENXUTO UI-PLAN (P8) · lib/plan-link.ts `resolveLink(url, deps)`: what the "Planejar" input does with a pasted
// link (AC6). deps `{ listAccounts, linearWorkspace, linearToken, createLinear }`.
// - A Linear URL whose workspace segment equals an account's saved workspace urlKey: that account is the suggestion and
//   its token resolves the issue (ticket = identifier) or the project (ticket `P-<SLUG>`, children = its issues).
// - A Linear URL of no saved workspace, or any other http(s) URL: `kind: "other"`, no Linear call.
// - Not http(s), longer than 2000 characters, or with whitespace: bad_url, no call at all.
// Every Linear client is a fake; every token is fake. The module is loaded per test.
import { describe, expect, it, vi } from "vitest";
import { LinearError } from "../lib/linear";

const resolve = async (url: string, d: unknown) => (await import("../lib/plan-link")).resolveLink(url, d as never);

const TOKEN = "test-token-aaaaaaaaWXYZ";
const OTHER = "test-token-bbbbbbbbQRST";
const SAFE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;
const ACCOUNTS = [
  { name: "claude", configDir: "/Users/dev/.claude" },
  { name: "claude-acme", configDir: "/Users/dev/.claude-acme" },
  { name: "claude-beta", configDir: "/Users/dev/.claude-beta" },
];
const WS: Record<string, { name: string; urlKey: string }> = {
  "claude-acme": { name: "Acme", urlKey: "acme" },
  "claude-beta": { name: "Beta Labs", urlKey: "beta-labs" },
};
const TOKENS: Record<string, string> = { "claude-acme": TOKEN, "claude-beta": OTHER };

const ISSUE_URL = "https://linear.app/acme/issue/ACM-7120/export-contracts-as-pdf";
const ISSUE = { kind: "issue", identifier: "ACM-7120", title: "Export contracts as PDF", url: ISSUE_URL, team: "ACM", project: null, parent: null };
const issues = (n: number) => Array.from({ length: n }, (_, i) => ({ identifier: `ACM-${7200 + i}`, title: `Child ${i}`, stateType: "unstarted" }));

function deps(resolved: unknown = ISSUE) {
  const resolveUrl = vi.fn(async (url: string) => (void url, resolved instanceof Error ? Promise.reject(resolved) : resolved));
  return {
    listAccounts: vi.fn(async () => ACCOUNTS),
    linearWorkspace: vi.fn(async (a: string) => WS[a] ?? null),
    linearToken: vi.fn(async (a: string) => TOKENS[a] ?? null),
    createLinear: vi.fn((o: { token: string }) => (void o, { resolveUrl, viewer: vi.fn(), notifications: vi.fn(), myTodo: vi.fn() })),
    // SHORTCUT: no account has a saved Shortcut workspace in these tests.
    shortcutWorkspace: vi.fn(async (a: string) => (void a, null)),
    shortcutToken: vi.fn(async (a: string) => (void a, null)),
    createShortcut: vi.fn((o: { token: string }) => (void o, { resolveUrl: vi.fn(), member: vi.fn(), myTodo: vi.fn() })),
    resolveUrl,
  };
}
const tokensUsed = (d: ReturnType<typeof deps>) => d.createLinear.mock.calls.map((c) => c[0].token);

describe("resolveLink: a Linear URL of a saved workspace", () => {
  it("AC6: an issue: the account of the workspace is the suggestion, its token resolves the ticket", async () => {
    const d = deps();
    expect(await resolve(ISSUE_URL, d)).toEqual({
      ticket: "ACM-7120",
      title: "Export contracts as PDF",
      url: ISSUE_URL,
      kind: "issue",
      suggestedAccount: "claude-acme",
      children: null,
    });
    expect(tokensUsed(d)).toEqual([TOKEN]);
    expect(d.resolveUrl).toHaveBeenCalledWith(ISSUE_URL);
  });

  it("AC6: another workspace suggests its own account and uses only that account's token", async () => {
    const url = "https://linear.app/beta-labs/issue/BET-42/fix-the-export";
    const d = deps({ ...ISSUE, identifier: "BET-42", title: "Fix the export", url });
    expect(await resolve(url, d)).toMatchObject({ ticket: "BET-42", suggestedAccount: "claude-beta", kind: "issue" });
    expect(tokensUsed(d)).toEqual([OTHER]);
  });

  it("a project: ticket P-<SLUG> from its name, children = its number of issues", async () => {
    const url = "https://linear.app/acme/project/quotes-move-the-carrier-lines-0a1b2c3d4e5f/overview";
    const d = deps({ kind: "project", id: "p1", name: "Quotes: move the carrier lines", url: "https://linear.app/acme/project/quotes-move-the-carrier-lines-0a1b2c3d4e5f", issues: issues(3) });
    expect(await resolve(url, d)).toEqual({
      ticket: "P-QUOTES-MOVE-THE-CARRIER-LINES",
      title: "Quotes: move the carrier lines",
      url: "https://linear.app/acme/project/quotes-move-the-carrier-lines-0a1b2c3d4e5f",
      kind: "project",
      suggestedAccount: "claude-acme",
      children: 3,
    });
  });

  it("a project with a long name: the slug is cut to at most 40 characters, with no dash at the end", async () => {
    const name = "Billing retry flow for every failed invoice of the last quarter";
    const full = "BILLING-RETRY-FLOW-FOR-EVERY-FAILED-INVOICE-OF-THE-LAST-QUARTER";
    const d = deps({ kind: "project", id: "p2", name, url: "https://linear.app/acme/project/billing-retry-0a1b", issues: [] });
    const out = (await resolve("https://linear.app/acme/project/billing-retry-0a1b", d)) as { ticket: string; children: number };

    expect(out.ticket).toMatch(/^P-[A-Z0-9]+(?:-[A-Z0-9]+)*$/);
    expect(out.ticket.length).toBeLessThanOrEqual(42);
    expect(full.startsWith(out.ticket.slice(2))).toBe(true);
    expect(out.ticket.length).toBeGreaterThan(30);
    expect(out.children).toBe(0);
  });

  it("a project name with accents and symbols still gives a safe ticket", async () => {
    const d = deps({ kind: "project", id: "p3", name: "Integração · faturas (v2) 🚀", url: "https://linear.app/acme/project/integracao-0a1b", issues: issues(1) });
    const out = (await resolve("https://linear.app/acme/project/integracao-0a1b", d)) as { ticket: string };
    expect(out.ticket).toMatch(/^P-[A-Z0-9]+(?:-[A-Z0-9]+)*$/);
    expect(SAFE.test(out.ticket)).toBe(true);
  });

  it("not_found when Linear resolves nothing", async () => {
    expect(await resolve(ISSUE_URL, deps(null))).toEqual({ error: "not_found" });
  });

  it("linear_auth for an auth error; linear_unavailable for a rate limit or a network error", async () => {
    expect(await resolve(ISSUE_URL, deps(new LinearError("auth", "Linear: Authentication required")))).toEqual({ error: "linear_auth" });
    expect(await resolve(ISSUE_URL, deps(new LinearError("rate_limited", "Linear: Rate limit exceeded", 30)))).toEqual({ error: "linear_unavailable" });
    expect(await resolve(ISSUE_URL, deps(new LinearError("network", "Linear request failed: fetch failed")))).toEqual({ error: "linear_unavailable" });
  });
});

describe("resolveLink: a Linear URL of no saved workspace", () => {
  it("is still accepted as kind other, with no suggestion and no Linear call", async () => {
    const d = deps();
    expect(await resolve("https://linear.app/gama/issue/GAM-12/fix-the-login", d)).toEqual({
      ticket: "GAM-12",
      title: "fix the login",
      url: "https://linear.app/gama/issue/GAM-12/fix-the-login",
      kind: "other",
      suggestedAccount: null,
      children: null,
    });
    expect(d.createLinear).not.toHaveBeenCalled();
    expect(d.linearToken).not.toHaveBeenCalledWith("claude-acme");
  });
});

describe("resolveLink: any other http(s) URL", () => {
  const other = async (url: string) => {
    const d = deps();
    const out = await resolve(url, d);
    expect(d.createLinear).not.toHaveBeenCalled();
    return out as { ticket: string; title: string; url: string; kind: string; suggestedAccount: string | null; children: number | null };
  };

  it("title from the last path segment, ticket from the segment that looks like an id (case kept)", async () => {
    const url = "https://tracker.example.com/acme/tickets/ACM-512/fix-login-redirect";
    expect(await other(url)).toEqual({ ticket: "ACM-512", title: "fix login redirect", url, kind: "other", suggestedAccount: null, children: null });
  });

  it("a trailing slash, a query and a fragment do not change the title or the ticket", async () => {
    for (const url of ["https://tracker.example.com/acme/tickets/ACM-512/fix-login-redirect/", "https://tracker.example.com/acme/tickets/ACM-512/fix-login-redirect?from=board#top"])
      expect(await other(url), url).toMatchObject({ ticket: "ACM-512", title: "fix login redirect", kind: "other" });
  });

  it("the LAST segment that looks like an id wins; case is kept", async () => {
    expect((await other("https://tracker.example.com/ACM-1/sub/acm-22/notes")).ticket).toBe("acm-22");
  });

  it("no id-like segment: the ticket is made from the title (contract fixed: non-safe runs become one dash)", async () => {
    expect(await other("https://notes.example.com/specs/billing-retry-flow")).toMatchObject({ ticket: "billing-retry-flow", title: "billing retry flow" });
  });

  it("no path: the title is the host", async () => {
    const out = await other("https://docs.example.com/");
    expect(out.title).toBe("docs.example.com");
    expect(SAFE.test(out.ticket)).toBe(true);
  });

  it("http is accepted too", async () => {
    expect(await other("http://tracker.example.com/acme/tickets/ACM-513/old-tracker")).toMatchObject({ ticket: "ACM-513", kind: "other" });
  });

  it("a URL of exactly 2000 characters is accepted, and its ticket is still a safe folder name", async () => {
    const url = `https://example.com/${"a".repeat(2000 - "https://example.com/".length)}`;
    expect(url.length).toBe(2000);
    const out = await other(url);
    expect(out.kind).toBe("other");
    expect(SAFE.test(out.ticket)).toBe(true);
  });

  it("every ticket of another URL is a safe folder name", async () => {
    for (const url of [
      "https://tracker.example.com/acme/tickets/ACM-512/fix-login-redirect",
      "https://notes.example.com/specs/Billing%20retry%20flow",
      "https://notes.example.com/specs/.hidden",
      "https://notes.example.com/-/..",
      "https://example.com/a/b/c/d/e/f/g/h/i/j/k/l/m/n/o/p/q/r/s/t/u/v/w/x/y/z/AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA",
    ])
      expect(SAFE.test((await other(url)).ticket), url).toBe(true);
  });
});

describe("resolveLink: bad_url", () => {
  for (const url of [
    "",
    "not a url",
    "ftp://example.com/ACM-1",
    "javascript:alert(1)",
    "file:///etc/passwd",
    "https://example.com/a\nb",
    "https://example.com/a b",
    `https://example.com/${"a".repeat(2000)}`,
  ])
    it(`bad_url for ${JSON.stringify(url.length > 60 ? `${url.slice(0, 40)}… (${url.length} chars)` : url)}, with no lookup at all`, async () => {
      const d = deps();
      expect(await resolve(url, d)).toEqual({ error: "bad_url" });
      for (const f of [d.createLinear, d.linearToken, d.linearWorkspace, d.listAccounts]) expect(f).not.toHaveBeenCalled();
    });
});

// ---------- SHORTCUT safety net: Linear and loose URLs keep their behavior ----------

describe("SHORTCUT safety net: resolveLink", () => {
  it("a Linear URL never asks for a Shortcut token or client", async () => {
    const d = deps();
    expect(await resolve(ISSUE_URL, d)).toMatchObject({ ticket: "ACM-7120", kind: "issue", suggestedAccount: "claude-acme" });
    expect(d.createShortcut).not.toHaveBeenCalled();
    expect(d.shortcutToken).not.toHaveBeenCalled();
  });

  for (const url of ["http://app.shortcut.com/acme/story/101/fix-the-login", "https://app.shortcut.com.evil.example/acme/story/101/fix-the-login", "https://evil.example/app.shortcut.com/acme/story/101/fix-the-login"])
    it(`${url} is not a Shortcut URL: the loose link of today, no Shortcut or Linear call`, async () => {
      const d = deps();
      expect(await resolve(url, d)).toEqual({ ticket: "fix-the-login", title: "fix the login", url, kind: "other", suggestedAccount: null, children: null });
      expect(d.createShortcut).not.toHaveBeenCalled();
      expect(d.createLinear).not.toHaveBeenCalled();
    });
});

// SHORTCUT · lib/notifications.ts: Shortcut has no notifications API (shortcut-contract.md), so the Notificações page
// shows a Shortcut-only account (a Shortcut token, no Linear token) as `state: "shortcut_only"`, not `no_token`: it
// says Shortcut has no notifications and does not ask for a Linear token. deps gain `shortcutToken`.
// An account with a Linear token is as today, whatever its Shortcut token; an account with neither is `no_token`.
// Linear is a fake; every token is fake. Modules are reset per test, so the 60 s cache starts empty.
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Notification } from "../lib/linear";

const LINEAR = "test-token-aaaaaaaaWXYZ";
const SC = "test-token-bbbbbbbbQRST";
const ACCOUNTS = [
  { name: "claude", configDir: "/Users/dev/.claude" },
  { name: "claude-acme", configDir: "/Users/dev/.claude-acme" },
  { name: "claude-beta", configDir: "/Users/dev/.claude-beta" },
];
const ITEM: Notification = {
  id: "n1",
  type: "issueAssignedToYou",
  category: "assignments",
  createdAt: new Date("2026-12-07T11:00:00Z"),
  read: false,
  actor: "Alex",
  kind: "issue",
  ref: "ACM-7120",
  title: "Export contracts as PDF",
  url: "https://linear.app/acme/issue/ACM-7120/export-contracts-as-pdf",
  comment: null,
};

let mod: typeof import("../lib/notifications");

// claude: neither token; claude-acme: Shortcut only; claude-beta: Linear and Shortcut.
function deps() {
  return {
    listAccounts: vi.fn(async () => ACCOUNTS),
    linearToken: vi.fn(async (a: string) => ({ "claude-beta": LINEAR })[a] ?? null),
    linearWorkspace: vi.fn(async (a: string) => ({ "claude-beta": { name: "Beta Labs", urlKey: "beta-labs" } })[a] ?? null),
    shortcutToken: vi.fn(async (a: string) => ({ "claude-acme": SC, "claude-beta": SC })[a] ?? null),
    createLinear: vi.fn(({ token }: { token: string }) => (void token, { notifications: vi.fn(async () => [ITEM]), viewer: vi.fn(), myTodo: vi.fn(), resolveUrl: vi.fn() })),
    readStates: vi.fn(async () => []),
    now: () => Date.parse("2026-12-07T12:00:00Z"),
  };
}

beforeEach(async () => {
  vi.resetModules();
  mod = await import("../lib/notifications");
});

describe("getNotifications with Shortcut tokens", () => {
  it("a Shortcut-only account is shortcut_only, with no items and no request", async () => {
    const d = deps();
    const out = await mod.getNotifications(d as never);
    expect(out.find((g) => g.account === "claude-acme")).toMatchObject({ account: "claude-acme", state: "shortcut_only", items: [] });
    expect(d.createLinear.mock.calls.map((c) => c[0].token)).toEqual([LINEAR]);
  });

  it("an account with both tokens shows its Linear notifications as today", async () => {
    const out = await mod.getNotifications(deps() as never);
    expect(out.find((g) => g.account === "claude-beta")).toMatchObject({ account: "claude-beta", workspace: "Beta Labs", state: "ok", items: [{ id: "n1" }] });
  });

  it("an account with neither token is still no_token", async () => {
    const out = await mod.getNotifications(deps() as never);
    expect(out.find((g) => g.account === "claude")).toEqual({ account: "claude", workspace: null, state: "no_token", items: [] });
  });

  it("nothing returned holds 5 characters of the Shortcut token, and unreadCount counts only Linear items", async () => {
    const out = await mod.getNotifications(deps() as never);
    expect(out.map((g) => g.state)).toEqual(["no_token", "shortcut_only", "ok"]);
    const text = JSON.stringify(out.map(({ state, ...rest }) => (void state, rest)));
    for (let i = 0; i + 5 <= SC.length; i++) if (i + 5 > "test-token-".length) expect(text).not.toContain(SC.slice(i, i + 5));
    expect(mod.unreadCount(out)).toBe(1);
  });
});

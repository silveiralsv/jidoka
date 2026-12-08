// JIDOKA-ENXUTO UI-PLAN (P12) · lib/notifications.ts: the Notificações screen's data (AC24).
// - `getNotifications(deps?)`, deps `{ listAccounts, linearToken, linearWorkspace, createLinear, readStates, now }`
//   (`now: () => number`, ms): one entry per account `{ account, workspace, state, items }`; `no_token` makes no
//   request; `auth` / `unavailable` from LinearError kinds; items = lib/linear.ts notifications in the same order and
//   count, each with `workOrder` = the folder of the state whose ticket is the issue identifier, else null. Results are
//   kept 60 s per account; an `auth` result is not kept.
// - `unreadCount(groups)`: unread items across accounts (the sidebar badge).
// Linear is a fake; every token is fake. Modules are reset per test, so the 60 s cache starts empty.
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Notification } from "../lib/linear";
import { wo } from "./runner-fixtures";

const TOKEN = "test-token-aaaaaaaaWXYZ";
const OTHER = "test-token-bbbbbbbbQRST";
const T0 = Date.parse("2026-12-07T12:00:00Z");
const ACCOUNTS = [
  { name: "claude", configDir: "/Users/dev/.claude" },
  { name: "claude-acme", configDir: "/Users/dev/.claude-acme" },
  { name: "claude-beta", configDir: "/Users/dev/.claude-beta" },
];

const n = (id: string, ref: string | null, read: boolean, kind: Notification["kind"] = "issue"): Notification => ({
  id,
  type: kind === "issue" ? "issueAssignedToYou" : "projectUpdateCreated",
  category: kind === "issue" ? "assignments" : "postsAndUpdates",
  createdAt: new Date("2026-12-07T11:00:00Z"),
  read,
  actor: "Alex",
  kind,
  ref,
  title: ref ? `Title of ${ref}` : null,
  url: ref ? `https://linear.app/acme/issue/${ref}/title` : null,
  comment: null,
});
const ACME_ITEMS = [n("n1", "ACM-7120", false), n("n2", "ACM-9999", true), n("n3", "ACM-7121", false), n("n4", "Quotes", false, "project"), n("n5", null, true, "other")];
const BETA_ITEMS = [n("b1", "BET-42", false)];

let mod: typeof import("../lib/notifications");
let LinearError: typeof import("../lib/linear").LinearError;
let clock: number;

function deps(o: { acme?: Notification[] | Error; beta?: Notification[] | Error } = {}) {
  const lists: Record<string, Notification[] | Error> = { [TOKEN]: o.acme ?? ACME_ITEMS, [OTHER]: o.beta ?? BETA_ITEMS };
  const fetched: string[] = [];
  return {
    listAccounts: vi.fn(async () => ACCOUNTS),
    linearToken: vi.fn(async (a: string) => ({ "claude-acme": TOKEN, "claude-beta": OTHER })[a] ?? null),
    linearWorkspace: vi.fn(async (a: string) => ({ "claude-acme": { name: "Acme", urlKey: "acme" }, "claude-beta": { name: "Beta Labs", urlKey: "beta-labs" } })[a] ?? null),
    createLinear: vi.fn(({ token }: { token: string }) => ({
      notifications: vi.fn(async () => {
        fetched.push(token);
        const r = lists[token];
        if (r instanceof Error) throw r;
        return r;
      }),
      viewer: vi.fn(),
      myTodo: vi.fn(),
      resolveUrl: vi.fn(),
    })),
    // SHORTCUT: no account has a Shortcut token in these tests.
    shortcutToken: vi.fn(async (a: string) => (void a, null)),
    readStates: vi.fn(async () => [wo("ACM-7120"), wo("ACM-7121", { folder: "ACM-7121-v2" }), wo("Quotes")]),
    now: () => clock,
    fetched,
  };
}
const get = (d: ReturnType<typeof deps>) => mod.getNotifications(d as never);

beforeEach(async () => {
  vi.resetModules();
  mod = await import("../lib/notifications");
  LinearError = (await import("../lib/linear")).LinearError;
  clock = T0;
});

describe("getNotifications", () => {
  it("AC24: one entry per account, in listAccounts order; an account without a token is no_token and makes no request", async () => {
    const d = deps();
    const out = await get(d);

    expect(out.map((g) => g.account)).toEqual(["claude", "claude-acme", "claude-beta"]);
    expect(out[0]).toEqual({ account: "claude", workspace: null, state: "no_token", items: [] });
    expect(d.createLinear.mock.calls.map((c) => c[0].token).sort()).toEqual([TOKEN, OTHER]);
  });

  it("AC24: the items are the API's, same order and count, each with the work order of its issue", async () => {
    const out = await get(deps());
    const acme = out.find((g) => g.account === "claude-acme")!;

    expect(acme.state).toBe("ok");
    expect(acme.workspace).toBe("Acme");
    expect(acme.items.map((i) => i.id)).toEqual(ACME_ITEMS.map((i) => i.id));
    expect(acme.items).toEqual(
      ACME_ITEMS.map((i, k) => ({ ...i, workOrder: ["ACM-7120", null, "ACM-7121-v2", null, null][k] })),
    );
    expect(out.find((g) => g.account === "claude-beta")).toEqual({ account: "claude-beta", workspace: "Beta Labs", state: "ok", items: BETA_ITEMS.map((i) => ({ ...i, workOrder: null })) });
  });

  it("only an issue links a work order: a project named like a state's ticket does not", async () => {
    const acme = (await get(deps())).find((g) => g.account === "claude-acme")!;
    expect(acme.items.find((i) => i.id === "n4")?.workOrder).toBeNull();
  });

  it("auth from a LinearError of kind auth; unavailable from rate_limited or network; the other account is still ok", async () => {
    for (const [kind, state] of [
      ["auth", "auth"],
      ["rate_limited", "unavailable"],
      ["network", "unavailable"],
    ] as const) {
      vi.resetModules();
      mod = await import("../lib/notifications");
      LinearError = (await import("../lib/linear")).LinearError;
      const out = await get(deps({ acme: new LinearError(kind, `Linear: ${kind}`) }));
      expect(out.find((g) => g.account === "claude-acme"), kind).toEqual({ account: "claude-acme", workspace: "Acme", state, items: [] });
      expect(out.find((g) => g.account === "claude-beta")?.state).toBe("ok");
    }
  });

  it("kept 60 s per account: a refresh 10 s later makes no request; 61 s later it asks again", async () => {
    const d = deps();
    await get(d);
    clock = T0 + 10_000;
    const again = await get(d);
    expect(d.fetched.sort()).toEqual([TOKEN, OTHER].sort());
    expect(again.find((g) => g.account === "claude-acme")?.items).toHaveLength(ACME_ITEMS.length);

    clock = T0 + 61_000;
    await get(d);
    expect(d.fetched.filter((t) => t === TOKEN)).toHaveLength(2);
    expect(d.fetched.filter((t) => t === OTHER)).toHaveLength(2);
  });

  it("an auth result is not kept: the next refresh asks again", async () => {
    const d = deps({ acme: new LinearError("auth", "Linear: Authentication required") });
    await get(d);
    clock = T0 + 10_000;
    await get(d);
    expect(d.fetched.filter((t) => t === TOKEN)).toHaveLength(2);
    expect(d.fetched.filter((t) => t === OTHER)).toHaveLength(1);
  });

  it("AC23: nothing returned holds 5 characters of a token", async () => {
    const ok = await get(deps());
    clock = T0 + 61_000;
    const auth = await get(deps({ acme: new LinearError("auth", `Linear: bad key ${TOKEN}`) }));
    expect(auth.find((g) => g.account === "claude-acme")?.state).toBe("auth");
    // every string value but the fixed `state` word (`no_token` holds the word "token" of the fake tokens' prefix)
    const values = (v: unknown, key = ""): string[] =>
      typeof v === "string" ? (key === "state" ? [] : [v]) : Array.isArray(v) ? v.flatMap((x) => values(x)) : v && typeof v === "object" ? Object.entries(v).flatMap(([k, x]) => values(x, k)) : [];
    const out = values([ok, auth]).join("\n");
    for (const t of [TOKEN, OTHER]) for (let i = 0; i + 5 <= t.length; i++) expect(out).not.toContain(t.slice(i, i + 5));
  });
});

describe("unreadCount", () => {
  it("AC24: the unread items across accounts, for the sidebar badge", async () => {
    const out = await get(deps());
    expect(mod.unreadCount(out)).toBe(4); // n1, n3, n4 of claude-acme and b1 of claude-beta
  });

  it("0 for no group, or only accounts without a token", async () => {
    expect(mod.unreadCount([])).toBe(0);
    expect(mod.unreadCount([{ account: "claude", workspace: null, state: "no_token", items: [] }] as never)).toBe(0);
  });
});

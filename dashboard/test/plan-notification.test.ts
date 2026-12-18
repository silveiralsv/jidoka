// PLANO-SEM-PAI P1: joinPlan is now joinPlan(input, plan id); a parent work order is now a plan record (kind: plan).
// JIDOKA-FLUXO "planejar vários" · the server path that plans a Linear notification row (plan.md, Contracts):
// `planNotificationItem(input: { account; id; headers }, deps?)` in lib/notifications.ts (named here; the action
// planNotification of app/actions.ts calls it, see actions-plan-notification.test.ts).
// - The owner check first (canSend): `forbidden`, nothing read and nothing planned.
// - The notification is found again by id in the account's notifications, through the same 60 s cache as
//   getNotifications (a call within the minute asks Linear for no notification list). Never a title, URL or ticket
//   from the browser: the input's extra fields are ignored.
// - Not found (unknown id, another account's id, an account without a Linear token), not an issue, or an issue that
//   already has a work order: `not_found`. An unknown account plans nothing.
// - repo = deps.intakeRepo(account); null: `unknown_repo`.
// - Then the join-or-plan path of planFromLink: the issue's parent / project from Linear (createLinear({ token })
//   .resolveUrl(notification.url), as resolveLink reads it), findPlan on the states: joinPlan(input, <plan id>), else
//   planWorkOrder(input). input = { ticket: <issue identifier>, title, url (the notification's), account, repo,
//   request: "<title> <url>", autoIntake: false }. The result of planWorkOrder / joinPlan comes back as it is.
// Deps: the ones of getNotifications plus { intakeRepo, planWorkOrder, joinPlan }. Linear is a fake; every token is
// fake. Modules are reset per test, so the cache starts empty.
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Notification } from "../lib/linear";
import type { State } from "../lib/sources/states";
import { planRecord, ticketWo, wo } from "./runner-fixtures";

type Mod = {
  getNotifications: (deps: unknown) => Promise<unknown>;
  planNotificationItem: (input: unknown, deps: unknown) => Promise<unknown>;
};
let mod: Mod;

const TOKEN = "test-token-aaaaaaaaWXYZ";
const OTHER = "test-token-bbbbbbbbQRST";
const T0 = Date.parse("2026-12-08T12:00:00-03:00");
const LOCAL = { host: "127.0.0.1:4400" };
const NON_OWNER = { "tailscale-user-login": "someone@example.com", host: "dashboard-host.tail00000.ts.net" };
const ALFA = "/Users/dev/www/app-alfa";
const ACCOUNTS = [
  { name: "claude", configDir: "/Users/dev/.claude", default: true },
  { name: "claude-acme", configDir: "/Users/dev/.claude-acme", default: false },
  { name: "claude-beta", configDir: "/Users/dev/.claude-beta", default: false },
];

const n = (id: string, ref: string | null, kind: Notification["kind"] = "issue", workspace = "acme"): Notification => ({
  id,
  type: kind === "issue" ? "issueMention" : "projectUpdateCreated",
  category: kind === "issue" ? "mentions" : "postsAndUpdates",
  createdAt: new Date("2026-12-08T11:00:00-03:00"),
  read: false,
  actor: "Alex",
  kind,
  ref,
  title: ref ? `Title of ${ref}` : null,
  url: ref ? (kind === "issue" ? `https://linear.app/${workspace}/issue/${ref}/title-of-it` : `https://linear.app/${workspace}/project/quotes-1a2b3c`) : null,
  comment: kind === "issue" ? "can you add the tax id to the header?" : null,
});

const ACME = [n("n-461", "ACM-461"), n("n-453", "ACM-453"), n("n-440", "ACM-440"), n("n-proj", "Quotes redesign", "project"), n("n-other", null, "other")];
const BETA = [n("b-95", "BET-95", "issue", "beta")];
// What Linear says of each issue: its parent (ACM-453 is a child of ACM-414, which has a plan).
const PARENT: Record<string, string | null> = { "ACM-461": null, "ACM-453": "ACM-414", "ACM-440": null, "BET-95": null };

function deps(o: { repo?: string | null; states?: State[] } = {}) {
  const lists: Record<string, Notification[]> = { [TOKEN]: ACME, [OTHER]: BETA };
  const fetched: string[] = [];
  const all = [...ACME, ...BETA];
  const resolveUrl = vi.fn(async (url: string) => {
    const hit = all.find((x) => x.url === url && x.kind === "issue");
    if (!hit?.ref) return null;
    return { kind: "issue", identifier: hit.ref, title: hit.title, url: hit.url, team: hit.ref.split("-")[0], project: null, parent: PARENT[hit.ref] ?? null };
  });
  const states = o.states ?? [planRecord("ACM-414"), wo("ACM-440", { status: "planning" })];
  return {
    listAccounts: vi.fn(async () => ACCOUNTS),
    linearToken: vi.fn(async (a: string) => ({ "claude-acme": TOKEN, "claude-beta": OTHER })[a] ?? null),
    linearWorkspace: vi.fn(async (a: string) => ({ "claude-acme": { name: "Acme", urlKey: "acme" }, "claude-beta": { name: "Beta Labs", urlKey: "beta" } })[a] ?? null),
    shortcutToken: vi.fn(async () => null),
    shortcutWorkspace: vi.fn(async () => null),
    createShortcut: vi.fn(),
    createLinear: vi.fn(({ token }: { token: string }) => ({
      notifications: vi.fn(async () => {
        fetched.push(token);
        return lists[token] ?? [];
      }),
      resolveUrl,
      myTodo: vi.fn(async () => []),
      viewer: vi.fn(),
    })),
    readStates: vi.fn(async () => states),
    now: vi.fn(() => T0),
    intakeRepo: vi.fn(async (a: string) => (o.repo === undefined ? ({ "claude-acme": ALFA, "claude-beta": "/Users/dev/www/app-beta" } as Record<string, string>)[a] ?? null : o.repo)),
    planWorkOrder: vi.fn(async (i: { ticket: string }) => ({ ok: true, id: i.ticket, address: "t50" })),
    joinPlan: vi.fn(async (i: { ticket: string }, plan: string) => ({ ok: true, id: i.ticket, joined: plan })),
    fetched,
    resolveUrl,
  };
}

beforeEach(async () => {
  vi.resetModules();
  mod = (await import("../lib/notifications")) as unknown as Mod;
});

const plan = (input: Record<string, unknown>, d: ReturnType<typeof deps>) => mod.planNotificationItem({ headers: LOCAL, ...input }, d);
const nothingPlanned = (d: ReturnType<typeof deps>) => {
  expect(d.planWorkOrder).not.toHaveBeenCalled();
  expect(d.joinPlan).not.toHaveBeenCalled();
};

describe("planNotificationItem: the owner check comes first", () => {
  it("a visitor who is not the owner gets forbidden, before anything is read or planned", async () => {
    const d = deps();
    expect(await mod.planNotificationItem({ account: "claude-acme", id: "n-461", headers: NON_OWNER }, d)).toEqual({ error: "forbidden" });
    for (const f of [d.listAccounts, d.linearToken, d.linearWorkspace, d.createLinear, d.readStates, d.intakeRepo, d.planWorkOrder, d.joinPlan, d.resolveUrl])
      expect(f).not.toHaveBeenCalled();
    expect(d.fetched).toEqual([]);
  });
});

describe("planNotificationItem: a plan, or a join of the parent that has one", () => {
  it("an issue with no parent plan: planWorkOrder on intakeRepo(account), autoIntake false, title and url from the notification", async () => {
    const d = deps();
    const r = await plan({ account: "claude-acme", id: "n-461", title: "Injected title", url: "https://evil.example.com/x", ticket: "ACM-999" }, d);
    expect(r).toEqual({ ok: true, id: "ACM-461", address: "t50" });
    expect(d.intakeRepo).toHaveBeenCalledWith("claude-acme");
    expect(d.joinPlan).not.toHaveBeenCalled();
    expect(d.planWorkOrder).toHaveBeenCalledTimes(1);
    expect(d.planWorkOrder.mock.calls[0][0]).toMatchObject({
      ticket: "ACM-461",
      title: "Title of ACM-461",
      url: "https://linear.app/acme/issue/ACM-461/title-of-it",
      account: "claude-acme",
      repo: ALFA,
      request: "Title of ACM-461 https://linear.app/acme/issue/ACM-461/title-of-it",
      autoIntake: false,
    });
    expect(JSON.stringify(d.planWorkOrder.mock.calls[0][0])).not.toMatch(/Injected|evil|ACM-999/);
  });

  it("an issue whose parent has a plan joins it: joinPlan(input, the parent's state), no Planner", async () => {
    const d = deps();
    expect(await plan({ account: "claude-acme", id: "n-453" }, d)).toEqual({ ok: true, id: "ACM-453", joined: "ACM-414" });
    expect(d.planWorkOrder).not.toHaveBeenCalled();
    expect(d.joinPlan).toHaveBeenCalledTimes(1);
    const [input, parent] = d.joinPlan.mock.calls[0];
    expect(input).toMatchObject({ ticket: "ACM-453", title: "Title of ACM-453", url: "https://linear.app/acme/issue/ACM-453/title-of-it", account: "claude-acme", autoIntake: false });
    expect(parent).toBe("ACM-414");
  });

  it("D3: a closed plan record is no plan: a plan of its own (plan: none)", async () => {
    const d = deps({ states: [planRecord("ACM-414", { closed: new Date("2026-12-05T10:00:00-03:00") })] });
    expect(await plan({ account: "claude-acme", id: "n-453" }, d)).toEqual({ ok: true, id: "ACM-453", address: "t50" });
    expect(d.joinPlan).not.toHaveBeenCalled();
  });

  it("AC5: the parent has no plan record: joinPlan(input, the parent id), no Planner", async () => {
    const d = deps({ states: [] });
    expect(await plan({ account: "claude-acme", id: "n-453" }, d)).toEqual({ ok: true, id: "ACM-453", joined: "ACM-414" });
    expect(d.planWorkOrder).not.toHaveBeenCalled();
  });

  it("each row on its own account: a claude-beta notification plans on claude-beta's repo", async () => {
    const d = deps();
    expect(await plan({ account: "claude-beta", id: "b-95" }, d)).toEqual({ ok: true, id: "BET-95", address: "t50" });
    expect(d.planWorkOrder.mock.calls[0][0]).toMatchObject({ ticket: "BET-95", account: "claude-beta", repo: "/Users/dev/www/app-beta", autoIntake: false });
  });

  it.each([["exists"], ["hc_failed"]] as const)("a planWorkOrder error %s comes back as { error } (the batch shows it on the row)", async (code) => {
    const d = deps();
    d.planWorkOrder.mockResolvedValueOnce({ error: code } as never);
    expect(await plan({ account: "claude-acme", id: "n-461" }, d)).toEqual({ error: code });
  });
});

describe("planNotificationItem: the id is looked up again", () => {
  it("uses the notifications cache: within the minute after the page's read, no new notification request", async () => {
    const d = deps();
    await mod.getNotifications(d);
    expect(d.fetched.filter((t) => t === TOKEN)).toHaveLength(1);
    d.now.mockReturnValue(T0 + 5_000);
    expect(await plan({ account: "claude-acme", id: "n-461" }, d)).toMatchObject({ ok: true, id: "ACM-461" });
    expect(d.fetched.filter((t) => t === TOKEN)).toHaveLength(1);
  });

  it.each([
    ["an unknown id", { account: "claude-acme", id: "n-999" }],
    ["another account's id", { account: "claude-acme", id: "b-95" }],
    ["an issue that already has a work order", { account: "claude-acme", id: "n-440" }],
    ["a project notification", { account: "claude-acme", id: "n-proj" }],
    ["a notification with no issue", { account: "claude-acme", id: "n-other" }],
    ["an account without a Linear token", { account: "claude", id: "n-461" }],
    ["an empty id", { account: "claude-acme", id: "" }],
  ])("%s: not_found, nothing planned", async (_, input) => {
    const d = deps();
    expect(await plan(input, d)).toEqual({ error: "not_found" });
    nothingPlanned(d);
  });

  it("an issue whose work order lives in another folder (a state with that ticket) is not_found too", async () => {
    const d = deps({ states: [wo("ACM-461-v2", { ticket: "ACM-461", folder: "ACM-461-v2" })] });
    expect(await plan({ account: "claude-acme", id: "n-461" }, d)).toEqual({ error: "not_found" });
    nothingPlanned(d);
  });

  it("an unknown account: an error, nothing planned", async () => {
    const d = deps();
    const r = (await plan({ account: "claude-gama", id: "n-461" }, d)) as { error?: string };
    expect(["unknown_account", "not_found"]).toContain(r.error);
    nothingPlanned(d);
  });
});

describe("planNotificationItem: the repo", () => {
  it("intakeRepo null: unknown_repo, nothing planned", async () => {
    const d = deps({ repo: null });
    expect(await plan({ account: "claude-acme", id: "n-461" }, d)).toEqual({ error: "unknown_repo" });
    nothingPlanned(d);
  });
});

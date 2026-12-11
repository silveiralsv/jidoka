// JIDOKA-FLUXO "planejar vários" · the server action planNotification({ account, id }) of app/actions.ts, thin over
// lib/notifications.ts planNotificationItem({ account, id, headers }): it coerces its input (a non-string is "", other
// keys are dropped, so no title or URL from the browser reaches the lib), passes the request headers of next/headers,
// logs one line and returns what the lib returned. The refusals of a visitor who is not the owner come from
// actions-auth.test.ts (it checks every exported action); the lib's own rules from plan-notification.test.ts.
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { headers } from "next/headers";
import { afterEach, beforeEach, describe, expect, it, vi, type MockInstance } from "vitest";

const lib = vi.hoisted(() => ({ planNotificationItem: vi.fn() }));
vi.mock("next/headers", () => ({ headers: vi.fn(), cookies: vi.fn() }));
// app/actions.ts may import lib/notifications as `@/lib/notifications` or `../lib/notifications`: both get the spy.
vi.mock("../lib/notifications", async (orig) => ({ ...(await orig<object>()), ...lib }));
vi.mock("@/lib/notifications", async () => ({ ...(await vi.importActual<object>("../lib/notifications")), ...lib }));

// vitest does not resolve the `@/` alias of tsconfig: every other `@/` import of app/actions.ts goes to the real module.
const ROOT = fileURLToPath(new URL("../", import.meta.url));
for (const [, p] of readFileSync(`${ROOT}app/actions.ts`, "utf8").matchAll(/from\s+["']@\/([^"']+)["']/g))
  if (p !== "lib/notifications") vi.doMock(`@/${p}`, () => vi.importActual(`${ROOT}${p}`));

const actions = (await import("../app/actions")) as unknown as Record<string, ((input: unknown) => Promise<unknown>) | undefined>;

const OWNER = "dev@example.com";
const REQUEST = { host: "dashboard-host.tail00000.ts.net", "tailscale-user-login": OWNER };

const sameHeaders = (passed: unknown, expected: Record<string, string>) =>
  expect([...new Headers(passed as HeadersInit).entries()].sort()).toEqual([...new Headers(expected).entries()].sort());

let logs: MockInstance[] = [];
const logLines = () => logs.flatMap((s) => s.mock.calls.map((args) => args.map((a) => (typeof a === "string" ? a : JSON.stringify(a))).join(" ")));

beforeEach(() => {
  vi.stubEnv("JIDOKA_DASHBOARD_OWNER", OWNER);
  vi.mocked(headers).mockResolvedValue(new Headers(REQUEST) as never);
  lib.planNotificationItem.mockReset().mockResolvedValue({ ok: true, id: "ACM-461", address: "t50" });
  logs = (["log", "info", "warn", "error", "debug"] as const).map((m) => vi.spyOn(console, m).mockImplementation(() => {}));
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe("planNotification: thin over planNotificationItem", () => {
  it("app/actions.ts exports planNotification", () => {
    expect(typeof actions.planNotification).toBe("function");
  });

  it("the owner's call: planNotificationItem once with account, id and the request headers; its result comes back", async () => {
    const result = { ok: true, id: "ACM-461", address: "t50" };
    lib.planNotificationItem.mockResolvedValue(result);
    expect(await actions.planNotification!({ account: "claude-acme", id: "n-461" })).toBe(result);
    expect(lib.planNotificationItem).toHaveBeenCalledTimes(1);
    const arg = lib.planNotificationItem.mock.calls[0][0];
    expect(Object.keys(arg).sort()).toEqual(["account", "headers", "id"]);
    expect(arg).toMatchObject({ account: "claude-acme", id: "n-461" });
    sameHeaders(arg.headers, REQUEST);
  });

  it("a title, a URL or headers in the input never reach the lib", async () => {
    await actions.planNotification!({ account: "claude-acme", id: "n-461", title: "Injected", url: "https://evil.example.com/x", headers: { host: "127.0.0.1" } });
    const arg = lib.planNotificationItem.mock.calls[0][0];
    expect(Object.keys(arg).sort()).toEqual(["account", "headers", "id"]);
    sameHeaders(arg.headers, REQUEST);
  });

  it("a non-string field is \"\"", async () => {
    await actions.planNotification!({ account: 7, id: null });
    expect(lib.planNotificationItem.mock.calls[0][0]).toMatchObject({ account: "", id: "" });
  });

  it("a join and an error of the lib come back as they are", async () => {
    const joined = { ok: true, id: "ACM-453", joined: "ACM-414" };
    lib.planNotificationItem.mockResolvedValueOnce(joined).mockResolvedValueOnce({ error: "not_found" });
    expect(await actions.planNotification!({ account: "claude-acme", id: "n-453" })).toBe(joined);
    expect(await actions.planNotification!({ account: "claude-acme", id: "n-999" })).toEqual({ error: "not_found" });
  });

  it("one log line per call, naming the action and the result, never a title or a URL", async () => {
    lib.planNotificationItem.mockResolvedValue({ ok: true, id: "ACM-461", address: "t50" });
    await actions.planNotification!({ account: "claude-acme", id: "n-461", title: "Injected title", url: "https://linear.app/acme/issue/ACM-461/x?secret=1" });
    const lines = logLines();
    expect(lines).toHaveLength(1);
    expect(lines[0]).toContain("planNotification");
    expect(lines[0]).not.toContain("Injected title");
    expect(lines[0]).not.toContain("secret=1");
  });
});

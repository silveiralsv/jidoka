// JIDOKA-TASKS B5 / B6 · the server actions of the board screens (app/actions.ts). Each takes one object, reads the
// headers from next/headers and passes them on, and writes ONE `[jidoka] send` log line with the result and never any
// part of a token. actions-auth.test.ts builds its forbidden checks from the module's exports, so each new export is
// refused for the three non-owner shapes there too. Contracts (input -> lib call):
// - saveBoardAction({ id, name?, accounts?, autoIntake?, maxParallel?, onPrOpen? })  -> lib/boards.ts saveBoard
// - createBoardAction({ name, tracker?, token?, accounts })                       -> lib/board-settings.ts createBoardWithSource
// - deleteBoardAction({ id })                                                     -> lib/boards.ts deleteBoard
// - saveBoardSourceAction({ board, tracker, token })                              -> lib/board-settings.ts saveBoardSource
// - removeBoardSourceAction({ board, tracker })                                   -> lib/board-settings.ts removeBoardSource
// - rememberRepoAction({ id, key, repo })                                         -> lib/boards.ts rememberRepo
// - migrateBoardsAction()                                                         -> lib/board-migrate.ts migrateBoards({ headers, now })
//   (owner only; returns the report)
// - planNotification({ account?, board?, id }) passes `board` to planNotificationItem (a board group's row).
// next/headers is mocked; the `@/` imports are mapped to the real modules; everything lives in a temp folder; fetch
// is a stub.
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { setRunner } from "../lib/sources/herdr";
import { missing } from "./helpers";
import { realTmp } from "./runner-fixtures";

const h = vi.hoisted(() => ({ current: {} as Record<string, string> }));
vi.mock("next/headers", () => ({
  headers: async () => new Headers(h.current),
  cookies: async () => ({ set: () => {}, get: () => undefined }),
}));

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

const NEW = ["saveBoardAction", "createBoardAction", "deleteBoardAction", "saveBoardSourceAction", "removeBoardSourceAction", "rememberRepoAction", "migrateBoardsAction"];
const TOKEN = "test-token-aaaaQ7R8";
const LOCAL = { host: "127.0.0.1:4400" };

let root: string;
let W: string;
let ALFA: string;

beforeEach(() => {
  root = realTmp("actions-boards-");
  const home = join(root, "home");
  W = join(root, "workflows");
  ALFA = join(home, "www", "app-alfa");
  const homes = ["claude", "claude-acme", "claude-beta"].map((n) => join(home, `.${n}`));
  for (const d of [ALFA, W, join(root, "skills", "pr-babysit"), ...homes.map((x) => join(x, "projects"))]) mkdirSync(d, { recursive: true });
  writeFileSync(join(root, "skills", "pr-babysit", "SKILL.md"), "---\nname: pr-babysit\ndescription: A skill.\n---\n");
  writeFileSync(join(W, "settings.json"), JSON.stringify({ boards: { acme: { name: "Acme", accounts: ["claude-acme"] } } }));
  vi.stubEnv("HOME", home);
  vi.stubEnv("JIDOKA_WORKFLOWS", W);
  vi.stubEnv("JIDOKA_CLAUDE_HOMES", homes.join(","));
  vi.stubEnv("JIDOKA_SKILLS_DIR", join(root, "skills"));
  vi.stubEnv("JIDOKA_SECRETS", join(root, "secrets", "secrets.json"));
  vi.stubEnv("JIDOKA_DASHBOARD_OWNER", "dev@example.com");
  vi.stubEnv("JIDOKA_HC", "");
  vi.stubEnv("JIDOKA_HERDR_APP", "");
  setRunner(async (cmd) => {
    throw new Error(`unexpected command: ${cmd}`);
  });
  // Every tracker request is refused: a token never gets stored here.
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => new Response(JSON.stringify({ errors: [{ message: "Authentication required", extensions: { code: "AUTHENTICATION_ERROR" } }] }), { status: 401 })),
  );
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
const settings = () => JSON.parse(readFileSync(join(W, "settings.json"), "utf8"));
const holds = (s: string, token: string) => {
  for (let i = 0; i + 5 <= token.length; i++) if (s.includes(token.slice(i, i + 5))) return true;
  return false;
};

describe("B5: the board actions", () => {
  it("app/actions.ts exports every board action", async () => {
    const m = await actions();
    for (const name of NEW) expect(typeof m[name], name).toBe("function");
  });

  it("app/actions.ts exports no planAssigned any more (the assigned block left Notificações)", async () => {
    expect((await actions()).planAssigned).toBeUndefined();
  });

  it("createBoardAction without a token creates the board: one log line, the result", async () => {
    const m = await actions();
    const { result, lines } = await logged(() => m.createBoardAction({ name: "Beta", accounts: ["claude-beta"] }));
    expect(result).toEqual({ ok: true, id: "beta", workspace: null, last4: null, tasks: null });
    expect(settings().boards.beta).toMatchObject({ name: "Beta", accounts: ["claude-beta"] });
    expect(lines.filter((l) => l.startsWith("[jidoka] send"))).toHaveLength(1);
  });

  it("AC12: createBoardAction with a token Linear refuses: linear_auth, nothing created, no part of the token logged", async () => {
    const m = await actions();
    const { result, lines } = await logged(() => m.createBoardAction({ name: "Beta", tracker: "linear", token: TOKEN, accounts: ["claude-beta"] }));
    expect(result).toEqual({ error: "linear_auth" });
    expect(settings().boards.beta).toBeUndefined();
    expect(lines).toHaveLength(1);
    expect(holds(lines.join("\n"), TOKEN)).toBe(false);
  });

  it("AC12: saveBoardSourceAction: linear_auth, one log line, no part of the token", async () => {
    const m = await actions();
    const { result, lines } = await logged(() => m.saveBoardSourceAction({ board: "acme", tracker: "linear", token: TOKEN }));
    expect(result).toEqual({ error: "linear_auth" });
    expect(lines).toHaveLength(1);
    expect(lines[0]).toMatch(/^\[jidoka\] send /);
    expect(holds(lines[0], TOKEN)).toBe(false);
    expect(existsSync(join(root, "secrets", "secrets.json"))).toBe(false);
  });

  it("saveBoardAction, removeBoardSourceAction, rememberRepoAction and deleteBoardAction reach their lib function", async () => {
    const m = await actions();
    expect(await m.saveBoardAction({ id: "acme", name: "Acme Corp" })).toEqual({ ok: true });
    expect(settings().boards.acme.name).toBe("Acme Corp");
    expect(await m.saveBoardAction({ id: "gama", name: "Gama" })).toEqual({ error: "unknown_board" });
    expect(await m.removeBoardSourceAction({ board: "gama", tracker: "linear" })).toEqual({ error: "unknown_board" });
    expect(await m.rememberRepoAction({ id: "acme", key: "linear:ACM", repo: ALFA })).toEqual({ ok: true });
    expect(settings().boards.acme.repos).toEqual({ "linear:ACM": ALFA });
    expect(await m.deleteBoardAction({ id: "acme" })).toEqual({ ok: true });
    expect(settings().boards.acme).toBeUndefined();
  });

  it("each board action writes exactly one log line", async () => {
    const m = await actions();
    const calls: [string, unknown][] = [
      ["saveBoardAction", { id: "acme", maxParallel: 2 }],
      ["removeBoardSourceAction", { board: "acme", tracker: "shortcut" }],
      ["rememberRepoAction", { id: "acme", key: "linear:ACM", repo: ALFA }],
      ["deleteBoardAction", { id: "acme" }],
    ];
    for (const [name, input] of calls) {
      const { lines } = await logged(() => m[name](input));
      expect(lines.filter((l) => l.startsWith("[jidoka] send")), name).toHaveLength(1);
    }
  });

  it("migrateBoardsAction: the owner gets the migration report; one log line", async () => {
    const m = await actions();
    const { result, lines } = await logged(() => m.migrateBoardsAction());
    expect(result).toMatchObject({ created: expect.any(Array), skipped: expect.any(Array) });
    expect(lines.filter((l) => l.startsWith("[jidoka] send"))).toHaveLength(1);
  });
});

describe("B6: planNotification sends the board of a board group", () => {
  it("planNotification({ board, id }) reaches planNotificationItem with the board: an unknown board is not_found, not unknown_account", async () => {
    const m = await actions();
    expect(await m.planNotification({ board: "gama", id: "n-1" })).toEqual({ error: "not_found" });
  });

  it("planNotification({ account, id }) keeps the per-account path: an unknown account is unknown_account", async () => {
    const m = await actions();
    expect(await m.planNotification({ account: "claude-zeta", id: "n-1" })).toEqual({ error: "unknown_account" });
  });
});

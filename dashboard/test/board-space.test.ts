// One Herdr space per board (lib/herdr.ts boardSpace): the Planners and Leads of a board's accounts open in it, each in
// its own tab. An account in no board keeps one space per work order.
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Board } from "../lib/boards";
import { boardSpace } from "../lib/herdr";
import { planWorkOrder } from "../lib/intake";
import { readStates } from "../lib/sources/states";
import { apply } from "../runner/apply";
import { realTmp } from "./runner-fixtures";

const NOW = new Date("2026-12-07T22:30:00Z");
const SP_NEW = "sp00000000000000000000000000000new";
const SP_BOARD = "sp000000000000000000000000000board";
const BOARD = { id: "acme", name: "Acme", accounts: ["claude-acme", "claude-acme2"] } as Board;
const ACCOUNTS = [
  { name: "claude-acme", configDir: "/Users/dev/.claude-acme", default: false },
  { name: "claude-beta", configDir: "/Users/dev/.claude-beta", default: false },
];

let root: string;
let W: string;
let R: string;
const spaces = () => JSON.parse(readFileSync(join(W, ".runner", "spaces.json"), "utf8"));
const setSpaces = (map: Record<string, string>) => {
  mkdirSync(join(W, ".runner"), { recursive: true });
  writeFileSync(join(W, ".runner", "spaces.json"), JSON.stringify(map));
};
const herdr = (open: { id: string; name: string }[] = []) => ({
  listSpaces: vi.fn(async () => open.map((s) => ({ ...s, tabs: [] }))),
  openSpace: vi.fn(async () => ({ space: SP_NEW, tab: "tb0001", terminal: "t1" })),
  openSession: vi.fn(async () => ({ address: "t7", tab: "tb0002" })),
  closeTab: vi.fn(async () => {}),
});

beforeEach(() => {
  root = realTmp("jidoka-board-space-");
  W = join(root, "workflows");
  R = join(root, "www", "app-alfa");
  mkdirSync(W, { recursive: true });
  mkdirSync(`${R}-acm-1`, { recursive: true }); // the worktree exists: no git call
  vi.stubEnv("JIDOKA_WORKFLOWS", W);
});
afterEach(() => {
  vi.unstubAllEnvs();
  rmSync(root, { recursive: true, force: true });
});

describe("boardSpace", () => {
  it("no space yet: a new one named like the board, in the folder, recorded as board:<id>", async () => {
    const h = herdr();
    expect(await boardSpace(W, BOARD, R, h)).toEqual({ space: SP_NEW, placeholder: null }); // the `board` tab stays
    expect(h.openSpace).toHaveBeenCalledWith({ name: "Acme", folder: R, tab: "board" });
    expect(spaces()).toEqual({ "board:acme": SP_NEW });
  });
  it("the recorded space while the app still has it: no new space, no placeholder, other entries kept", async () => {
    setSpaces({ "board:acme": SP_BOARD, "ACM-9": "sp-other" });
    const h = herdr([{ id: SP_BOARD, name: "renamed by hand" }]);
    expect(await boardSpace(W, BOARD, R, h)).toEqual({ space: SP_BOARD, placeholder: null });
    expect(h.openSpace).not.toHaveBeenCalled();
    expect(spaces()).toEqual({ "board:acme": SP_BOARD, "ACM-9": "sp-other" });
  });
  it("the recorded space is gone: an open space with the board's name is taken, else a new one", async () => {
    setSpaces({ "board:acme": "sp-closed" });
    const h = herdr([{ id: SP_BOARD, name: "Acme" }]);
    expect(await boardSpace(W, BOARD, R, h)).toEqual({ space: SP_BOARD, placeholder: null });
    expect(h.openSpace).not.toHaveBeenCalled();
    expect(spaces()).toEqual({ "board:acme": SP_BOARD });

    setSpaces({ "board:acme": "sp-closed" });
    expect((await boardSpace(W, BOARD, R, herdr())).space).toBe(SP_NEW);
  });
});

describe("start_lead", () => {
  const state = (ticket: string) => {
    mkdirSync(join(W, ticket), { recursive: true });
    writeFileSync(join(W, ticket, "state.md"), `---\nticket: ${ticket}\ntitle: "Fix the mail-service retry"\nkind: work_order\nshape: single\nrepo: ${R}\nstatus: ready\n---\n\n## Log\n`);
  };
  const ctx = (h: ReturnType<typeof herdr>, boardOf?: (client: string) => Board | null) =>
    ({
      workflows: W, now: NOW, readStates: () => readStates(), updateState: vi.fn(async () => {}), clientOf: () => "claude-acme", postPrSkill: () => null,
      sessionEnvFrom: async () => ({}), listAccounts: async () => ACCOUNTS, findSession: vi.fn(async () => null), run: vi.fn(async () => ""), boardOf, ...h,
    }) as unknown as Parameters<typeof apply>[1];

  it("a client of a board: the Lead opens in the board's space, in a tab with its ticket", async () => {
    state("ACM-1");
    setSpaces({ "board:acme": SP_BOARD });
    const h = herdr([{ id: SP_BOARD, name: "Acme" }]);
    await apply({ type: "start_lead", ticket: "ACM-1" }, ctx(h, () => BOARD));
    expect(h.openSpace).not.toHaveBeenCalled();
    expect(h.openSession).toHaveBeenCalledWith(expect.objectContaining({ space: SP_BOARD, tab: "ACM-1 fix the mail-service retry", role: "lead" }));
    expect(h.closeTab).not.toHaveBeenCalled();
    expect(spaces()).toEqual({ "board:acme": SP_BOARD }); // no entry per work order
  });
  it("the first Lead of a board opens the board's space and keeps its first tab, `board`", async () => {
    state("ACM-1");
    const h = herdr();
    await apply({ type: "start_lead", ticket: "ACM-1" }, ctx(h, () => BOARD));
    expect(h.openSpace).toHaveBeenCalledWith({ name: "Acme", folder: R, tab: "board" });
    expect(h.openSession).toHaveBeenCalledWith(expect.objectContaining({ space: SP_NEW }));
    expect(h.closeTab).not.toHaveBeenCalled();
  });
  it("a client in no board: one space per work order, as before", async () => {
    state("ACM-1");
    const h = herdr();
    await apply({ type: "start_lead", ticket: "ACM-1" }, ctx(h, () => null));
    expect(h.openSpace).toHaveBeenCalledWith({ name: "acme · Fix the mail-service retry", folder: R });
    expect(spaces()).toEqual({ "ACM-1": SP_NEW });
  });
});

describe("planWorkOrder", () => {
  const deps = (h: ReturnType<typeof herdr>, boards: Board[]) => ({
    workflows: W, now: NOW, readStates: async () => readStates(), listAccounts: async () => ACCOUNTS, knownRepos: async () => [R],
    sessionEnvFrom: async () => ({}), listBoards: async () => boards, ...h,
  });
  const input = (account: string) => ({ ticket: "ACM-2", title: "Export contracts as PDF", url: null, account, repo: R, request: "Export contracts as PDF", autoIntake: false });

  it("an account of a board: the Planner opens in the board's space, in a tab with its ticket and `plano`", async () => {
    setSpaces({ "board:acme": SP_BOARD });
    const h = herdr([{ id: SP_BOARD, name: "Acme" }]);
    expect(await planWorkOrder(input("claude-acme"), deps(h, [BOARD]) as never)).toMatchObject({ ok: true });
    expect(h.openSpace).not.toHaveBeenCalled();
    expect(h.openSession).toHaveBeenCalledWith(expect.objectContaining({ space: SP_BOARD, tab: "ACM-2 plano export contracts as", role: "planner" }));
    expect(h.closeTab).not.toHaveBeenCalled();
    expect(spaces()).toEqual({ "board:acme": SP_BOARD });
  });
  it("an account in no board: a space of the work order's own, with the `plano` tab", async () => {
    const h = herdr();
    expect(await planWorkOrder(input("claude-beta"), deps(h, [BOARD]) as never)).toMatchObject({ ok: true });
    expect(h.openSpace).toHaveBeenCalledWith({ name: "beta · ACM-2 Export contracts as PDF", folder: R });
    expect(h.openSession).toHaveBeenCalledWith(expect.objectContaining({ space: SP_NEW, tab: "plano" }));
    expect(spaces()).toEqual({ "ACM-2": SP_NEW });
  });
});

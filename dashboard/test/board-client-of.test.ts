// The account a new Lead runs on (lib/boards.ts boardClientOf): the repo's own account says which board the repo is
// on, and the Lead goes to that board's account with the most weekly limit left, the rule of a new ticket
// (pickAccount). Before this, every Lead of a repo went to the account that ran the repo most, even at its limit.
import { describe, expect, it } from "vitest";
import { boardClientOf, type Board } from "../lib/boards";
import type { State } from "../lib/sources/states";
import { decide } from "../runner/decide";
import { wo } from "./runner-fixtures";

const ALFA = "/Users/dev/www/app-alfa";
const BETA = "/Users/dev/www/app-beta";
// app-alfa ran most on claude-acme2; app-beta on claude-beta, which is on no board.
const REPO_CLIENT = (repo: string | null) => (repo === ALFA ? "claude-acme2" : repo === BETA ? "claude-beta" : null);
const ACME = { id: "acme", name: "Acme", accounts: ["claude-acme", "claude-acme2"], maxParallel: 5 } as unknown as Board;
const used = (m: Record<string, number | null>) => (account: string) => m[account] ?? null;

describe("boardClientOf", () => {
  it("sends a repo of a board to the board's account with the most weekly limit left", () => {
    const clientOf = boardClientOf(REPO_CLIENT, [ACME], used({ "claude-acme": 23, "claude-acme2": 100 }));
    expect(clientOf(ALFA)).toBe("claude-acme");
  });

  it("keeps the repo's own account while it has the most limit left", () => {
    const clientOf = boardClientOf(REPO_CLIENT, [ACME], used({ "claude-acme": 80, "claude-acme2": 10 }));
    expect(clientOf(ALFA)).toBe("claude-acme2");
  });

  it("keeps the repo's own account when every account of the board is at its limit", () => {
    const clientOf = boardClientOf(REPO_CLIENT, [ACME], used({ "claude-acme": 100, "claude-acme2": 100 }));
    expect(clientOf(ALFA)).toBe("claude-acme2");
  });

  it("leaves a repo whose account is on no board, and a repo with no account", () => {
    const clientOf = boardClientOf(REPO_CLIENT, [ACME], used({ "claude-beta": 100 }));
    expect(clientOf(BETA)).toBe("claude-beta");
    expect(clientOf("/Users/dev/www/app-gama")).toBeNull();
    expect(clientOf(null)).toBeNull();
  });

  it("with it, decide starts a ready work order that waited on the limit of the repo's own account", () => {
    const weekUsed = used({ "claude-acme": 23, "claude-acme2": 100 });
    const states = [wo("ACM-1", { repo: ALFA })] as State[];
    const base = { states, sessions: [], prs: {}, maxParallel: () => 5, weekUsed };
    const before = decide({ ...base, clientOf: REPO_CLIENT } as Parameters<typeof decide>[0]);
    expect(before.waiting).toEqual([{ ticket: "ACM-1", reason: "account_limit" }]);
    const after = decide({ ...base, clientOf: boardClientOf(REPO_CLIENT, [ACME], weekUsed) } as Parameters<typeof decide>[0]);
    expect(after.waiting).toEqual([]);
    expect(JSON.stringify(after.actions)).toContain("ACM-1");
  });
});

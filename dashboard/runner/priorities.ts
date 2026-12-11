// The priority of each ticket assigned to the user, from the trackers (read-only): the scheduler starts the work
// orders with the highest priority first (runner/decide.ts). One ask per token: each board's, and each account's that
// is in no board. A source that fails gives nothing; its tickets have no priority until the next ask.
import type { Account } from "../lib/accounts";
import type { Board } from "../lib/boards";
import type { Tracker } from "../lib/secrets";

type Client = { myTasks: () => Promise<{ identifier: string; priority: number | null }[]> };
export type PriorityDeps = {
  listBoards: () => Promise<Board[]>;
  listAccounts: () => Promise<Account[]>;
  boardToken: (board: string, tracker: Tracker) => Promise<string | null>;
  linearToken: (account: string) => Promise<string | null>;
  shortcutToken: (account: string) => Promise<string | null>;
  createLinear: (o: { token: string }) => Client;
  createShortcut: (o: { token: string }) => Client;
};

const key = (ticket: string) => ticket.toUpperCase();

export async function readPriorities(d: PriorityDeps): Promise<(ticket: string) => number | null> {
  const boards = await d.listBoards();
  const boarded = new Set(boards.flatMap((b) => b.accounts));
  const accounts = (await d.listAccounts()).filter((a) => !boarded.has(a.name));
  const tokens = await Promise.all([
    ...boards.flatMap((b) => [d.boardToken(b.id, "linear").then((t) => ["linear", t] as const), d.boardToken(b.id, "shortcut").then((t) => ["shortcut", t] as const)]),
    ...accounts.flatMap((a) => [d.linearToken(a.name).then((t) => ["linear", t] as const), d.shortcutToken(a.name).then((t) => ["shortcut", t] as const)]),
  ]);
  const lists = await Promise.all(
    tokens.map(([tracker, token]) => (token ? (tracker === "linear" ? d.createLinear : d.createShortcut)({ token }).myTasks().catch(() => []) : [])),
  );
  const found = new Map<string, number>();
  for (const t of lists.flat()) if (t.priority !== null && !found.has(key(t.identifier))) found.set(key(t.identifier), t.priority);
  return (ticket) => found.get(key(ticket)) ?? null;
}

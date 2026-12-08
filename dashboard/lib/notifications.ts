// The Notificações screen's data (AC24): per account, its Linear notifications through its own token, each issue's
// work order, and the unread count for the sidebar badge. Shortcut has no notifications API: an account with only a
// Shortcut token is `shortcut_only`. Reads only; nothing here holds or returns a token's text.
import { listAccounts, type Account } from "./accounts";
import { matchesClient } from "./clients";
import { createLinear, LinearError, type Notification } from "./linear";
import { linearToken, linearWorkspace, shortcutToken } from "./secrets";
import { readStates, stateByTicket, type State } from "./sources/states";

export type NotificationItem = Notification & { workOrder: string | null }; // the folder of the issue's work order
export type NotificationGroup = {
  account: string;
  workspace: string | null;
  state: "ok" | "no_token" | "shortcut_only" | "auth" | "unavailable";
  items: NotificationItem[];
};

type Deps = {
  listAccounts: () => Promise<Account[]>;
  linearToken: (account: string) => Promise<string | null>;
  linearWorkspace: (account: string) => Promise<{ name: string } | null>;
  shortcutToken?: (account: string) => Promise<string | null>; // left out: no account has a Shortcut token
  createLinear: typeof createLinear;
  readStates: () => Promise<State[]>;
  now: () => number;
};
const DEFAULTS: Deps = { listAccounts, linearToken, linearWorkspace, shortcutToken, createLinear, readStates, now: Date.now };

type Fetched = { state: "ok" | "auth" | "unavailable"; items: Notification[] };
const KEEP_MS = 60_000;
// One request per token per minute, shared by concurrent calls (the sidebar badge and the page). An `auth` result is
// dropped once it lands, so a fixed token shows at once.
const cache = new Map<string, { at: number; result: Promise<Fetched> }>();

function fetchOnce(token: string, deps: Deps): Promise<Fetched> {
  const now = deps.now();
  const hit = cache.get(token);
  if (hit && now - hit.at < KEEP_MS) return hit.result;
  const result: Promise<Fetched> = deps
    .createLinear({ token })
    .notifications()
    .then(
      (items) => ({ state: "ok" as const, items }),
      (e) => ({ state: e instanceof LinearError && e.kind === "auth" ? ("auth" as const) : ("unavailable" as const), items: [] }),
    );
  const entry = { at: now, result };
  cache.set(token, entry);
  void result.then((r) => {
    if (r.state === "auth" && cache.get(token) === entry) cache.delete(token);
  });
  return result;
}

// One group per account, in listAccounts order. An account without a usable Linear token makes no request: it is
// `shortcut_only` with a Shortcut token, else `no_token`.
export async function getNotifications(deps: Deps = DEFAULTS): Promise<NotificationGroup[]> {
  const [accounts, states] = await Promise.all([deps.listAccounts(), deps.readStates()]);
  const byTicket = stateByTicket(states);
  return Promise.all(
    accounts.map(async ({ name }): Promise<NotificationGroup> => {
      const token = await deps.linearToken(name);
      if (!token) return { account: name, workspace: null, state: (await deps.shortcutToken?.(name)) ? "shortcut_only" : "no_token", items: [] };
      const [workspace, { state, items }] = await Promise.all([deps.linearWorkspace(name), fetchOnce(token, deps)]);
      return {
        account: name,
        workspace: workspace?.name ?? null,
        state,
        // Only an issue is a ticket; a project named like a ticket links nothing.
        items: items.map((n) => ({ ...n, workOrder: n.kind === "issue" && n.ref ? (byTicket.get(n.ref)?.folder ?? null) : null })),
      };
    }),
  );
}

export const unreadCount = (groups: NotificationGroup[]) => groups.reduce((n, g) => n + g.items.filter((i) => !i.read).length, 0);

// The Notificações page by client: the account's group ("all": every group; null: none), for the notifications and the
// assigned tickets (lib/assigned.ts). The badge stays global.
export const filterNotifications = <G extends { account: string }>(groups: G[], client: string | null) => groups.filter((g) => matchesClient(g.account, client));

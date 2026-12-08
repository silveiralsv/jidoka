// The Notificações screen's data (AC24): per account, its Linear notifications through its own token, each issue's
// work order, and the unread count for the sidebar badge. Shortcut has no notifications API: an account with only a
// Shortcut token is `shortcut_only`. Nothing here holds or returns a token's text. planNotificationItem plans the issue
// of one notification row (the batch Planejar of the page).
import { listAccounts, type Account } from "./accounts";
import { canSend } from "./auth";
import { intakeRepo } from "./client-settings";
import { matchesClient } from "./clients";
import { joinParent, planWorkOrder, type IntakeInput, type IntakeResult, type JoinResult } from "./intake";
import { createLinear, LinearError, type Notification } from "./linear";
import { findParent } from "./parent-match";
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

type PlanDeps = Deps & {
  intakeRepo: (account: string) => Promise<string | null>;
  planWorkOrder: (input: IntakeInput) => Promise<IntakeResult>;
  joinParent: (input: IntakeInput, parent: State) => Promise<JoinResult>;
};
const PLAN_DEFAULTS: PlanDeps = { ...DEFAULTS, intakeRepo, planWorkOrder: (input) => planWorkOrder(input), joinParent: (input, parent) => joinParent(input, parent) };

// The Planejar of a notification row: the owner check first, then the notification is found again by id in the
// account's notifications (the 60 s cache; never a title or URL from the browser), then the planFromLink path on the
// account's repo: a join of the parent that already has a plan (the parent read from Linear), else a plan that waits
// for the user's approval. A Linear that refuses or does not answer plans nothing.
export async function planNotificationItem(
  input: { account: string; id: string; headers: Headers | Record<string, string> },
  deps: PlanDeps = PLAN_DEFAULTS,
): Promise<IntakeResult | JoinResult | { error: "forbidden" | "not_found" | "unknown_account" | "unknown_repo" | "linear_auth" | "linear_unavailable" }> {
  if (!canSend(input.headers)) return { error: "forbidden" };
  if (!(await deps.listAccounts()).some((a) => a.name === input.account)) return { error: "unknown_account" };
  const token = input.id ? await deps.linearToken(input.account) : null;
  if (!token) return { error: "not_found" };
  const [{ items }, states] = await Promise.all([fetchOnce(token, deps), deps.readStates()]);
  const n = items.find((x) => x.id === input.id);
  if (!n || n.kind !== "issue" || !n.ref || !n.url || stateByTicket(states).has(n.ref)) return { error: "not_found" };
  const repo = await deps.intakeRepo(input.account);
  if (!repo) return { error: "unknown_repo" };
  let issue;
  try {
    issue = await deps.createLinear({ token }).resolveUrl(n.url);
  } catch (e) {
    return { error: e instanceof LinearError && e.kind === "auth" ? "linear_auth" : "linear_unavailable" };
  }
  if (issue?.kind !== "issue") return { error: "not_found" };
  const title = n.title ?? n.ref;
  const plan: IntakeInput = { ticket: n.ref, title, url: n.url, account: input.account, repo, request: `${title} ${n.url}`, autoIntake: false };
  const parent = findParent(issue, states);
  return parent ? deps.joinParent(plan, parent) : deps.planWorkOrder(plan);
}

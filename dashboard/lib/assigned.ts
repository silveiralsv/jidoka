// The tickets assigned to the user that have no work order yet, per account (RF2): the Todo issues of each account's
// Linear token and the Todo stories of its Shortcut token, as the auto intake reads them (runner/intake.ts), for the
// Notificações page and its Planejar. A ticket whose parent already has a plan joins it (lib/parent-match.ts). Nothing
// here holds or returns a token's text.
import { listAccounts, type Account } from "./accounts";
import { canSend } from "./auth";
import { intakeRepo, readClientSettings, type ClientSettings } from "./client-settings";
import { joinParent, planWorkOrder, type IntakeInput, type IntakeResult, type JoinResult } from "./intake";
import { createLinear, LinearError, type TodoIssue } from "./linear";
import { findParent } from "./parent-match";
import { linearToken, shortcutToken } from "./secrets";
import { createShortcut, ShortcutError, type TodoStory } from "./shortcut";
import { readStates, type State } from "./sources/states";

export type Tracker = "linear" | "shortcut";
export type AssignedItem = { tracker: Tracker; identifier: string; title: string; url: string; updatedAt: Date | null; joins: string | null };
export type AssignedGroup = { account: string; items: AssignedItem[]; errors: string[] };
export type AssignedDeps = {
  listAccounts: () => Promise<Account[]>;
  linearToken: (account: string) => Promise<string | null>;
  createLinear: (o: { token: string }) => { myTodo: () => Promise<TodoIssue[]> };
  shortcutToken: (account: string) => Promise<string | null>;
  createShortcut: (o: { token: string }) => { myTodo: () => Promise<TodoStory[]> };
  readStates: () => Promise<State[]>;
  now: () => number;
};
export type PlanDeps = AssignedDeps & {
  readClientSettings: () => Promise<ClientSettings>;
  intakeRepo?: (account: string) => Promise<string | null>; // default: the account's first saved repo
  planWorkOrder: (input: IntakeInput) => Promise<IntakeResult>;
  joinParent: (input: IntakeInput, parent: State) => Promise<JoinResult>;
};

const DEFAULTS: PlanDeps = {
  listAccounts,
  linearToken,
  createLinear,
  shortcutToken,
  createShortcut,
  readStates,
  now: Date.now,
  readClientSettings,
  intakeRepo,
  planWorkOrder: (input) => planWorkOrder(input),
  joinParent: (input, parent) => joinParent(input, parent),
};

type Todo = TodoIssue | TodoStory;
const NAME: Record<Tracker, string> = { linear: "Linear", shortcut: "Shortcut" };
const KEEP_MS = 60_000;
// The trackers' answers per account and tracker for a minute, shared by concurrent calls; a failed answer is dropped.
const cache = new Map<string, { at: number; todo: Promise<Todo[]> }>();

function todoOnce(key: string, now: number, ask: () => Promise<Todo[]>): Promise<Todo[]> {
  const hit = cache.get(key);
  if (hit && now - hit.at < KEEP_MS) return hit.todo;
  const entry = { at: now, todo: ask() };
  cache.set(key, entry);
  entry.todo.catch(() => cache.get(key) === entry && cache.delete(key));
  return entry.todo;
}

// One account's Todo tickets, Linear's then Shortcut's, each with its tracker; null without a token. A failed tracker
// is an error line "<Tracker> <kind>", never its message (it could quote a request).
async function todoOf(account: string, deps: AssignedDeps): Promise<{ todo: { tracker: Tracker; t: Todo }[]; errors: string[] } | null> {
  const [linear, shortcut] = await Promise.all([deps.linearToken(account), deps.shortcutToken(account)]);
  const trackers = [
    ...(linear ? [{ tracker: "linear" as const, ask: () => deps.createLinear({ token: linear }).myTodo() }] : []),
    ...(shortcut ? [{ tracker: "shortcut" as const, ask: () => deps.createShortcut({ token: shortcut }).myTodo() }] : []),
  ];
  if (!trackers.length) return null;
  const now = deps.now();
  const answers = await Promise.all(
    trackers.map(({ tracker, ask }) =>
      todoOnce(`${tracker}\u0000${account}`, now, ask).then(
        (list) => ({ todo: list.map((t) => ({ tracker, t })), error: null }),
        (e) => ({ todo: [], error: `${NAME[tracker]} ${e instanceof LinearError || e instanceof ShortcutError ? e.kind : "unavailable"}` }),
      ),
    ),
  );
  return { todo: answers.flatMap((a) => a.todo), errors: answers.flatMap((a) => (a.error ? [a.error] : [])) };
}

// A ticket with a state folder, or a state in any folder, already has its work order.
const takenBy = (states: State[]) => new Set(states.flatMap((s) => [s.ticket, s.folder]));

// One group per account with a Linear or a Shortcut token, in listAccounts order. The states are read on every call, so
// a ticket planned meanwhile leaves the list at once.
export async function listAssigned(deps: AssignedDeps = DEFAULTS): Promise<AssignedGroup[]> {
  const [accounts, states] = await Promise.all([deps.listAccounts(), deps.readStates()]);
  const taken = takenBy(states);
  const groups = await Promise.all(
    accounts.map(async ({ name }): Promise<AssignedGroup | null> => {
      const of = await todoOf(name, deps);
      if (!of) return null;
      const items = of.todo
        .filter(({ t }) => !taken.has(t.identifier))
        .map(({ tracker, t }) => ({ tracker, identifier: t.identifier, title: t.title, url: t.url, updatedAt: t.updatedAt, joins: findParent(t, states)?.ticket ?? null }));
      return { account: name, items, errors: of.errors };
    }),
  );
  return groups.filter((g) => g !== null);
}

// The Planejar of an assigned ticket: the owner check first, then the ticket is taken again from the account's tracker
// list (never a title or URL from the browser), then a plan on the account's first repo that waits for the user's
// approval, or a join of the parent that already has a plan.
export async function planAssignedTicket(
  input: { account: string; tracker: string; identifier: string; headers: Headers | Record<string, string> },
  deps: PlanDeps = DEFAULTS,
): Promise<IntakeResult | JoinResult | { error: "forbidden" | "not_found" | "unknown_account" | "unknown_repo" }> {
  if (!canSend(input.headers)) return { error: "forbidden" };
  if (!(await deps.listAccounts()).some((a) => a.name === input.account)) return { error: "unknown_account" };
  const repo = deps.intakeRepo ? await deps.intakeRepo(input.account) : (await deps.readClientSettings()).client(input.account).repos[0];
  if (!repo) return { error: "unknown_repo" };
  const [of, states] = await Promise.all([todoOf(input.account, deps), deps.readStates()]);
  const hit = of?.todo.find(({ tracker, t }) => tracker === input.tracker && t.identifier === input.identifier);
  if (!hit || takenBy(states).has(hit.t.identifier)) return { error: "not_found" };
  const { identifier: ticket, title, url } = hit.t;
  const plan: IntakeInput = { ticket, title, url, account: input.account, repo, request: `${title} ${url}`, autoIntake: false };
  const parent = findParent(hit.t, states);
  return parent ? deps.joinParent(plan, parent) : deps.planWorkOrder(plan);
}

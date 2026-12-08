// The auto-intake watch (AC21): for each account with `clients.<account>.autoIntake` on, its Todo tickets on each tracker
// it has a token for (Linear issues assigned to the token's user, Shortcut stories the token's member owns; unstarted)
// that have no work order yet get a Planner, on the account's first repo. At most 3 new plans per account per call,
// for both trackers together: Linear's first, then Shortcut's, each in its tracker's order; the rest wait for the next
// call. A ticket whose parent already has a plan (lib/parent-match.ts) joins it instead (joinParent): a join opens no
// Planner, so it does not count toward the cap and is never left for the next call. Errors are lines that name the
// account and the tracker or the ticket, never a token.
import type { Account } from "../lib/accounts";
import type { ClientSettings } from "../lib/client-settings";
import { reasonOf } from "../lib/herdr";
import type { IntakeInput, IntakeResult, JoinResult } from "../lib/intake";
import { LinearError, type createLinear } from "../lib/linear";
import { findParent } from "../lib/parent-match";
import { ShortcutError, type createShortcut } from "../lib/shortcut";
import type { State } from "../lib/sources/states";

export type WatchDeps = {
  workflows: string;
  listAccounts: () => Promise<Account[]>;
  readClientSettings: () => Promise<ClientSettings>;
  intakeRepo?: (account: string) => Promise<string | null>; // default: the account's first saved repo
  linearToken: (account: string) => Promise<string | null>;
  createLinear: typeof createLinear;
  shortcutToken: (account: string) => Promise<string | null>;
  createShortcut: typeof createShortcut;
  readStates: () => Promise<State[]>;
  planWorkOrder: (input: IntakeInput) => Promise<IntakeResult>;
  joinParent: (input: IntakeInput, parent: State) => Promise<JoinResult>;
};

const PER_ACCOUNT = 3;

export async function watchIntake(d: WatchDeps): Promise<{ planned: string[]; joined: string[]; errors: string[] }> {
  const planned: string[] = [];
  const joined: string[] = [];
  const errors: string[] = [];
  const settings = await d.readClientSettings();
  const accounts = (await d.listAccounts()).filter((a) => settings.client(a.name).autoIntake);
  if (!accounts.length) return { planned, joined, errors };
  // A ticket with a state folder, or a state in any folder, already has its work order.
  const states = await d.readStates();
  const taken = new Set(states.flatMap((s) => [s.ticket, s.folder]));

  for (const { name } of accounts) {
    const repo = d.intakeRepo ? await d.intakeRepo(name) : settings.client(name).repos[0];
    if (!repo) {
      errors.push(`${name}: auto intake is on, but the account has no repo`);
      continue;
    }
    const linear = await d.linearToken(name);
    const shortcut = await d.shortcutToken(name);
    const trackers = [
      ...(linear ? [{ name: "Linear", todo: () => d.createLinear({ token: linear }).myTodo() }] : []),
      ...(shortcut ? [{ name: "Shortcut", todo: () => d.createShortcut({ token: shortcut }).myTodo() }] : []),
    ];
    if (!trackers.length) {
      errors.push(`${name}: auto intake is on, but the account has no usable Linear or Shortcut token`);
      continue;
    }
    let started = 0;
    for (const tracker of trackers) {
      let todo;
      try {
        todo = await tracker.todo();
      } catch (e) {
        errors.push(`${name}: ${tracker.name} ${e instanceof LinearError || e instanceof ShortcutError ? e.kind : reasonOf(e)}`);
        continue;
      }
      for (const issue of todo) {
        if (taken.has(issue.identifier)) continue;
        const parent = findParent(issue, states);
        if (!parent && started >= PER_ACCOUNT) continue;
        taken.add(issue.identifier);
        const input = {
          ticket: issue.identifier,
          title: issue.title,
          url: issue.url,
          account: name,
          repo,
          request: `${issue.title} ${issue.url}`,
          autoIntake: true,
        };
        if (!parent) started++;
        const r = parent ? await d.joinParent(input, parent) : await d.planWorkOrder(input);
        if ("ok" in r) (parent ? joined : planned).push(issue.identifier);
        else errors.push(`${name} ${issue.identifier}: ${r.error}`);
      }
    }
  }
  return { planned, joined, errors };
}

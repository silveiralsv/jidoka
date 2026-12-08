// The auto-intake watch (AC21): for each account with `clients.<account>.autoIntake` on, its Todo issues in Linear
// (assigned to the token's user, unstarted) that have no work order yet get a Planner, on the account's first repo.
// At most 3 new plans per account per call, in Linear's order: the rest wait for the next call. Errors are lines that
// name the account or the ticket, never a token.
import type { Account } from "../lib/accounts";
import type { ClientSettings } from "../lib/client-settings";
import { reasonOf } from "../lib/herdr";
import type { IntakeInput, IntakeResult } from "../lib/intake";
import { LinearError, type createLinear } from "../lib/linear";
import type { State } from "../lib/sources/states";

export type WatchDeps = {
  workflows: string;
  listAccounts: () => Promise<Account[]>;
  readClientSettings: () => Promise<ClientSettings>;
  linearToken: (account: string) => Promise<string | null>;
  createLinear: typeof createLinear;
  readStates: () => Promise<State[]>;
  planWorkOrder: (input: IntakeInput) => Promise<IntakeResult>;
};

const PER_ACCOUNT = 3;

export async function watchIntake(d: WatchDeps): Promise<{ planned: string[]; errors: string[] }> {
  const planned: string[] = [];
  const errors: string[] = [];
  const settings = await d.readClientSettings();
  const accounts = (await d.listAccounts()).filter((a) => settings.client(a.name).autoIntake);
  if (!accounts.length) return { planned, errors };
  // A ticket with a state folder, or a state in any folder, already has its work order.
  const taken = new Set((await d.readStates()).flatMap((s) => [s.ticket, s.folder]));

  for (const { name } of accounts) {
    const repo = settings.client(name).repos[0];
    if (!repo) {
      errors.push(`${name}: auto intake is on, but the account has no repo`);
      continue;
    }
    const token = await d.linearToken(name);
    if (!token) {
      errors.push(`${name}: auto intake is on, but the account has no usable Linear token`);
      continue;
    }
    let todo;
    try {
      todo = await d.createLinear({ token }).myTodo();
    } catch (e) {
      errors.push(`${name}: Linear ${e instanceof LinearError ? e.kind : reasonOf(e)}`);
      continue;
    }
    let started = 0;
    for (const issue of todo) {
      if (started >= PER_ACCOUNT) break;
      if (taken.has(issue.identifier)) continue;
      started++;
      taken.add(issue.identifier);
      const r = await d.planWorkOrder({
        ticket: issue.identifier,
        title: issue.title,
        url: issue.url,
        account: name,
        repo,
        request: `${issue.title} ${issue.url}`,
        autoIntake: true,
      });
      if ("ok" in r) planned.push(issue.identifier);
      else errors.push(`${name} ${issue.identifier}: ${r.error}`);
    }
  }
  return { planned, errors };
}

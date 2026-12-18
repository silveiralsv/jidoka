// The scheduler's alarms (AC9), model-free: a stop with no known reason that lasts. Each pass, alarmsOf lists every
// condition that holds now (a candidate, with the time it was first seen) and turns the ones older than ALARM_AFTER_MS
// into alarms; a condition that no longer holds is dropped, so its alarm goes away by itself. The first-seen times live
// in <workflows>/.runner/alarms.json, which the dashboard reads (lib/alarms.ts) and never writes.
// A session that waits at a Claude Code dialog (`blocked`) is the exception to the wait: nobody answers that dialog but
// the person, in Herdr, so `session_blocked` is an alarm on the first pass that sees it.
// "Waits for the person" is not an alarm: an open `## Needs you`, a blocked or failed work order, a plan waiting for
// approval or in its veto window, a session waiting for its limit to reset (failover's job), a ticket waiting for its
// project's plan to be registered (`project_without_plan`).
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { writeAtomic } from "../lib/client-settings";
import { reasonOf } from "../lib/herdr";
import type { State } from "../lib/sources/states";
import { statusOf } from "../lib/status";
import type { AccountLimits } from "../lib/usage-limits";
import { vetoLine } from "../lib/work-orders";
import type { Waiting } from "./decide";
import { onLimit, resetOf, SPEND_LIMIT, type Terminal } from "./failover";

export const ALARM_AFTER_MS = 30 * 60_000;

export type AlarmKind = "lead_stopped" | "planner_stopped" | "session_error" | "session_blocked" | "no_session" | "repeated_error" | "no_repo";
export type Alarm = { id: string; kind: AlarmKind; ticket: string | null; since: Date; seen: string }; // seen: what the scheduler saw
export type AlarmInput = {
  states: State[];
  terminals: Terminal[]; // the live local terminals (readTerminals)
  limits: AccountLimits[];
  waiting: Waiting[]; // decide's
  errors: { ticket: string | null; line: string }[]; // this pass's error lines
  candidates: Record<string, string>; // the previous pass's: id -> first-seen ISO time
};

const ROLES = new Set(["planner", "lead", "chat"]);
// Not at work: its turn ended. A session at a dialog (`blocked`) is not here: it is `session_blocked`.
const ended = (t: Terminal) => t.status?.state === "done" || t.status?.state === "idle";
const NOW: ReadonlySet<AlarmKind> = new Set(["session_blocked"]); // an alarm on the first pass

// What holds now, each once: [id, kind, ticket, seen].
function conditions(input: AlarmInput, now: Date): [string, AlarmKind, string | null, string][] {
  const live = input.terminals.filter((t) => t.state === "live");
  const stateOf = new Map(input.states.map((s) => [s.ticket, s]));
  const out: [string, AlarmKind, string | null, string][] = [];
  for (const t of live) {
    const { role, ticket, client } = t.labels ?? {};
    if (!ROLES.has(role)) continue;
    const s = ticket ? stateOf.get(ticket) : undefined;
    const seen = `${role} · ${t.status?.state ?? "?"}`;
    if (t.status?.state === "error" && !SPEND_LIMIT.test(t.status.msg ?? ""))
      out.push([`session_error:${role}:${ticket ?? t.address}`, "session_error", ticket ?? null, `${seen}: ${reasonOf(t.status.msg ?? "")}`]);
    // The folder trust question, a permission prompt: the scheduler presses no key, so it tells the person at once.
    if (t.status?.state === "blocked")
      out.push([`session_blocked:${role}:${ticket ?? t.address}`, "session_blocked", ticket ?? null, `${seen}: ${reasonOf(t.status.msg ?? "")}`]);
    if (!s || !ended(t) || s.asks.length) continue;
    // A Lead that waits for its account's limit to reset is failover's: it resumes it then.
    const waitsReset = onLimit(t) && (resetOf(client ?? "", input.limits)?.getTime() ?? 0) > now.getTime();
    if (role === "lead" && statusOf(s.status) === "running" && !waitsReset) out.push([`lead_stopped:${ticket}`, "lead_stopped", ticket, seen]);
    if (role === "planner" && s.status === "planning" && vetoLine(s) === null) out.push([`planner_stopped:${ticket}`, "planner_stopped", ticket, seen]);
  }
  const sessions = new Set(live.map((t) => t.labels?.ticket));
  for (const s of input.states)
    if (s.kind === "work_order" && statusOf(s.status) === "running" && !sessions.has(s.ticket))
      out.push([`no_session:${s.ticket}`, "no_session", s.ticket, `no live session · ${s.status}`]);
  for (const w of input.waiting) if (w.reason === "no_repo") out.push([`no_repo:${w.ticket}`, "no_repo", w.ticket, "waits: no repo"]);
  for (const e of input.errors) if (e.ticket) out.push([`repeated_error:${e.ticket}:${e.line}`, "repeated_error", e.ticket, e.line]);
  return out;
}

// The candidates and the alarms of this pass. A repeated_error is an alarm as soon as the previous pass had it too; a
// session_blocked at once; any other kind once it holds for ALARM_AFTER_MS. Pure.
export function alarmsOf(input: AlarmInput, now: Date): { candidates: Record<string, string>; alarms: Alarm[] } {
  const candidates: Record<string, string> = {};
  const alarms: Alarm[] = [];
  for (const [id, kind, ticket, seen] of conditions(input, now)) {
    if (Object.hasOwn(candidates, id)) continue;
    const before = Object.hasOwn(input.candidates, id) ? input.candidates[id] : null;
    candidates[id] = before ?? now.toISOString();
    const since = new Date(candidates[id]);
    if (kind === "repeated_error" ? before !== null : NOW.has(kind) || now.getTime() - since.getTime() >= ALARM_AFTER_MS) alarms.push({ id, kind, ticket, since, seen });
  }
  return { candidates, alarms };
}

// One pass's alarms, with the memory of <workflows>/.runner/alarms.json (missing or broken: none), written back
// atomically as `{ candidates, alarms, at }`.
export async function recordAlarms(workflows: string, input: Omit<AlarmInput, "candidates">, now: Date): Promise<Alarm[]> {
  const file = join(workflows, ".runner", "alarms.json");
  let candidates: Record<string, string> = {};
  try {
    const read = JSON.parse(await readFile(file, "utf8")).candidates;
    if (read && typeof read === "object") candidates = Object.fromEntries(Object.entries(read).filter((e): e is [string, string] => typeof e[1] === "string"));
  } catch {
    // no memory
  }
  const out = alarmsOf({ ...input, candidates }, now);
  await writeAtomic(file, `${JSON.stringify({ ...out, at: now.toISOString() }, null, 2)}\n`);
  return out.alarms;
}

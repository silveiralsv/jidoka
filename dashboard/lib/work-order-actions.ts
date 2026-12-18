// What the work order page does for the user: approve a plan, stop it in its veto window, ask for changes, answer an
// open ask, pause, stop and resume tickets, plan a ticket alone. The id is a work order FOLDER under the workflows root;
// the message goes to the live local session labeled with the state's ticket (lib/chats.ts sendToSession), never
// --force. The identity check comes first, every other refusal before any hc call or write. Pause, stop and resume only
// write the ticket's state file: the scheduler reads it (runner/decide.ts), as it reads a pause an LLM writes by hand.
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { planRecordOf } from "../runner/decide";
import { canSend } from "./auth";
import { sendToSession } from "./chats";
import { intakeDeps, planAlone, type IntakeDeps } from "./intake";
import { workflowsRoot } from "./paths";
import { readStates, type State } from "./sources/states";
import { parseState } from "./state-parse";
import { stamp, updateState } from "./state-write";
import { askRole, canApprove, canPause, canResume, vetoLine } from "./work-orders";

export const MAX_TEXT = 2000;

// What a reply to an ask item starts with: `Re: <id> · <item without its trailing link>: `, or without `<id> · `
// for an item without id.
export const replyPrefix = (item: string, id: string | null = null) => `Re: ${id ? `${id} · ` : ""}${item.replace(/ · https?:\/\/\S+$/, "")}: `;

type Input = { id: string; headers: Headers | Record<string, string> };
type Result<E extends string> = Promise<{ ok: true } | { error: E | "forbidden" | "not_found" }>;
type SendError = "not_waiting" | "no_session" | "hc_failed";

// The work order of a folder name; an old asks file and a plan record are not one.
const stateOf = async (id: string, states?: State[]): Promise<State | undefined> =>
  (states ?? (await readStates())).find((s) => s.folder === id && s.type !== "cto" && s.kind !== "plan");

// The trimmed text, or why it cannot be sent.
function textOf(text: string): { text: string } | { error: "empty" | "too_long" } {
  const t = typeof text === "string" ? text.trim() : "";
  if (!t) return { error: "empty" };
  return t.length > MAX_TEXT ? { error: "too_long" } : { text: t };
}

export async function approvePlan({ id, headers }: Input): Result<SendError> {
  if (!canSend(headers)) return { error: "forbidden" };
  const s = await stateOf(id);
  if (!s) return { error: "not_found" };
  if (!canApprove(s)) return { error: "not_waiting" };
  return sendToSession({ role: "planner", ticket: s.ticket, text: "APPROVED", headers });
}

export async function stopPlan({ id, headers }: Input): Result<SendError> {
  if (!canSend(headers)) return { error: "forbidden" };
  const s = await stateOf(id);
  if (!s) return { error: "not_found" };
  if (!vetoLine(s)) return { error: "not_waiting" };
  return sendToSession({ role: "planner", ticket: s.ticket, text: "STOP", headers });
}

export async function requestChanges({ id, text, headers }: Input & { text: string }): Result<SendError | "empty" | "too_long"> {
  if (!canSend(headers)) return { error: "forbidden" };
  const s = await stateOf(id);
  if (!s) return { error: "not_found" };
  if (!canApprove(s)) return { error: "not_waiting" };
  const t = textOf(text);
  if ("error" in t) return t;
  return sendToSession({ role: "planner", ticket: s.ticket, text: `CHANGES: ${t.text}`, headers });
}

// `ask`: the id of an open ask ("a3"); anything else (answered meanwhile, unknown, malformed) is stale.
export async function answerAsk({ id, ask, text, headers }: Input & { ask: string; text: string }): Result<"stale" | "empty" | "too_long" | "no_session" | "hc_failed"> {
  if (!canSend(headers)) return { error: "forbidden" };
  const s = await stateOf(id);
  if (!s) return { error: "not_found" };
  const item = s.asks.find((a) => a.id !== null && a.id === ask);
  if (!item) return { error: "stale" };
  const t = textOf(text);
  if ("error" in t) return t;
  return sendToSession({ role: askRole(s.status), ticket: s.ticket, text: replyPrefix(item.text, item.id) + t.text, headers });
}

type ListResult = Promise<{ ok: true; done: string[]; skipped: { id: string; reason: string }[] } | { error: "forbidden" | "bad_input" }>;

// Each id in turn: `refuse` gives the skip reason, else `fields` and `log` are written to its state file. Only pause
// and resume use it: `updated:` stays, so the ticket keeps its place in the queue.
async function eachTicket({ ids, headers }: { ids: string[]; headers: Input["headers"] }, refuse: (s: State) => string | null, fields: Record<string, string>, log: string): ListResult {
  if (!canSend(headers)) return { error: "forbidden" };
  if (!Array.isArray(ids) || !ids.length || !ids.every((id) => typeof id === "string")) return { error: "bad_input" };
  const states = await readStates();
  const done: string[] = [];
  const skipped: { id: string; reason: string }[] = [];
  for (const id of ids) {
    const s = await stateOf(id, states);
    const reason = s ? refuse(s) : "not_found";
    if (reason) skipped.push({ id, reason });
    else if (await updateState(join(workflowsRoot(), s!.folder, "state.md"), { fields, log, keepUpdated: true }, new Date()).then(() => true, () => false)) done.push(id);
    else skipped.push({ id, reason: "write_failed" });
  }
  return { ok: true, done, skipped };
}

// Pausar (a queued ticket) and Parar (a ticket with live work) are one write: `paused: <now>`. The status and `pr:`
// stay; the scheduler sends PAUSE to a live Lead and closes it.
export const pauseTickets = (input: { ids: string[]; headers: Input["headers"] }) =>
  eachTicket(input, (s) => (canPause(s) ? null : "not_allowed"), { paused: stamp(new Date()) }, "paused by the user (dashboard)");

// Retomar: the ticket is back in the queue as any ready one; a stopped Lead's work continues from its Log and worktree.
export const resumeTickets = (input: { ids: string[]; headers: Input["headers"] }) =>
  eachTicket(input, (s) => (canResume(s) ? null : "not_paused"), { paused: "none", pause_sent: "none" }, "resumed by the user (dashboard)");

// Planejar só este ticket (D1): only for a ticket that waits for a project plan that has no record.
export async function planOnlyThisTicket({ id, headers }: Input, deps: IntakeDeps = intakeDeps()) {
  if (!canSend(headers)) return { error: "forbidden" as const };
  const states = await readStates();
  const s = await stateOf(id, states);
  if (!s) return { error: "not_found" as const };
  if (s.kind !== "work_order" || s.status !== "ready" || !s.plan || planRecordOf(s, states)) return { error: "not_waiting" as const };
  const file = join(workflowsRoot(), s.folder, "state.md");
  // The account it was made on (`client:`), else the one its Lead ran on.
  const client = parseState(await readFile(file, "utf8")).client;
  return planAlone(s, file, client && client !== "none" ? client : s.account, deps);
}

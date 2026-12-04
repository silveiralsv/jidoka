// The core of the dashboard's server actions: `hc send <CTO of the ask> "Re: <ask>: <text>"`, the same to the Lead or
// the Planner of a work-order ask, APPROVED / STOP to a Planner, and "<TICKET> RESUME" to the CTO of a parent on hold. The address comes from the state files and
// `hc ls` on the server, never from the browser.
import { canSend } from "./auth";
import { PLANNED, findAsk, scoreOf, splitAsk } from "./data";
import { findTerminal, listCtos, sendText } from "./sources/herdr";
import { readStates } from "./sources/states";

export const MAX_REPLY = 2000;

// What a reply to an ask item starts with: `Re: <id> · <item without its trailing link>: `, or without `<id> · `
// for an item without id.
export const replyPrefix = (item: string, id: string | null = null) => `Re: ${id ? `${id} · ` : ""}${item.replace(/ · https?:\/\/\S+$/, "")}: `;
export type ReplyError = "forbidden" | "empty" | "too_long" | "not_found" | "not_cto" | "hc_failed" | "no_terminal" | "not_allowed";
type Result = Promise<{ ok: true } | { error: ReplyError }>;

// Sends `text` to the live terminal of that name: no_terminal when there is none, hc_failed when the send fails.
async function sendTo(name: string | null, text: string): Result {
  const address = name ? await findTerminal(name) : null;
  if (!address) return { error: "no_terminal" };
  try {
    await sendText(address, text);
    return { ok: true };
  } catch {
    return { error: "hc_failed" };
  }
}

// An answer to an open ask of a work order, ref "<ticket>:a<N>": to its Planner while it is planned, else to its
// Lead, each found by its exact name in `hc ls`. Every refusal comes before any hc call.
export async function sendWorkOrderReply(input: { ref: string; text: string; headers: Headers | Record<string, string> }): Result {
  if (!canSend(input.headers)) return { error: "forbidden" };
  const text = input.text.trim();
  if (!text) return { error: "empty" };
  if (text.length > MAX_REPLY) return { error: "too_long" };
  const m = /^(.+):(a\d+)$/.exec(input.ref);
  const file = m ? (await readStates()).find((s) => s.kind === "work_order" && s.ticket === m[1]) : undefined;
  const item = file?.asks.find((i) => i.id === m![2]);
  if (!file || !item) return { error: "not_found" };
  return sendTo(PLANNED.has(file.status) ? file.planner : file.lead, replyPrefix(item.text, item.id) + text);
}

// "approve" sends APPROVED to the Planner of a work order that waits for approval; "stop" sends STOP during the veto
// window (planning, with a score that runs on its own). Anything else is not_allowed, a v1 file included.
export async function sendPlannerAction(input: { ticket: string; action: string; headers: Headers | Record<string, string> }): Result {
  if (!canSend(input.headers)) return { error: "forbidden" };
  const s = (await readStates()).find((f) => f.type !== "cto" && f.ticket === input.ticket);
  if (!s) return { error: "not_found" };
  const allowed =
    s.kind === "work_order" &&
    ((input.action === "approve" && s.status === "waiting_approval") || (input.action === "stop" && s.status === "planning" && !!scoreOf(s)?.autoRuns));
  if (!allowed) return { error: "not_allowed" };
  return sendTo(s.planner, input.action === "approve" ? "APPROVED" : "STOP");
}

// "<TICKET> RESUME" to the live CTO of a parent on hold. The owner, the ticket and its status are checked before any hc call.
export async function sendResumeParent(input: { ticket: string; headers: Headers | Record<string, string> }): Result {
  if (!canSend(input.headers)) return { error: "forbidden" };
  const s = (await readStates()).find((f) => f.type !== "cto" && f.ticket === input.ticket);
  if (!s) return { error: "not_found" };
  if (s.kind !== "work_order" || s.shape !== "parent" || s.status !== "on_hold") return { error: "not_allowed" };
  const cto = (await listCtos()).ctos.find((c) => c.space === s.space);
  if (!cto) return { error: "no_terminal" };
  try {
    await sendText(cto.address, `${s.ticket} RESUME`);
    return { ok: true };
  } catch {
    return { error: "hc_failed" };
  }
}

// `at` and `ask`: the time and text of the ask the panel showed. A positional ref (an item without id) moves when an
// earlier item is answered: one whose ask changed is refused, and nothing is sent. An id ref is stable, so the CTO
// may reword its item. An answered ask has no open item: not_found, before any hc call.
export async function sendReply(input: {
  ref: string;
  text: string;
  headers: Headers | Record<string, string>;
  at?: string | null;
  ask?: string;
  now?: Date;
}): Promise<{ ok: true } | { error: ReplyError }> {
  if (!canSend(input.headers)) return { error: "forbidden" };
  const text = input.text.trim();
  if (!text) return { error: "empty" };
  if (text.length > MAX_REPLY) return { error: "too_long" };

  const found = await findAsk(input.ref);
  if (!found || found.answered) return { error: "not_found" };
  if (/:\d+$/.test(input.ref)) {
    if (input.at !== undefined && (found.item.at?.toISOString() ?? null) !== input.at) return { error: "not_found" };
    if (input.ask !== undefined && splitAsk(found.item.text).text !== input.ask) return { error: "not_found" };
  }

  const cto = (await listCtos()).ctos.find((c) => c.space === found.file.space);
  if (!cto) return { error: "not_cto" };

  try {
    await sendText(cto.address, replyPrefix(found.item.text, found.item.id) + text);
    return { ok: true };
  } catch {
    return { error: "hc_failed" };
  }
}

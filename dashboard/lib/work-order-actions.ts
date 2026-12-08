// What the work order page does for the user: approve a plan, stop it in its veto window, ask for changes, answer an
// open ask, pause and resume a parent. The id is a work order FOLDER under the workflows root; the
// message goes to the live local session labeled with the state's ticket (lib/chats.ts sendToSession), never --force.
// The identity check comes first, every other refusal before any hc call or write. Pause and resume only write the
// parent's state file: the scheduler reads it.
import { join } from "node:path";
import { canSend } from "./auth";
import { sendToSession } from "./chats";
import { workflowsRoot } from "./paths";
import { readStates, type State } from "./sources/states";
import { updateState } from "./state-write";
import { askRole, canApprove, canPause, canResume, listWorkOrders, vetoLine, type WorkOrder } from "./work-orders";

export const MAX_TEXT = 2000;

// What a reply to an ask item starts with: `Re: <id> · <item without its trailing link>: `, or without `<id> · `
// for an item without id.
export const replyPrefix = (item: string, id: string | null = null) => `Re: ${id ? `${id} · ` : ""}${item.replace(/ · https?:\/\/\S+$/, "")}: `;

type Input = { id: string; headers: Headers | Record<string, string> };
type Result<E extends string> = Promise<{ ok: true } | { error: E | "forbidden" | "not_found" }>;
type SendError = "not_waiting" | "no_session" | "hc_failed";

// The work order of a folder name; an old asks file and a parent without a state file are not one.
const stateOf = async (id: string): Promise<State | undefined> => (await readStates()).find((s) => s.folder === id && s.type !== "cto");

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

const write = (s: State, status: string, log: string) =>
  updateState(join(workflowsRoot(), s.folder, "state.md"), { fields: { status }, log }, new Date()).then(
    () => ({ ok: true }) as const,
    () => ({ error: "write_failed" }) as const,
  );

// Back to running when a child already started (running, PR open, blocked or done), else to ready: the scheduler then
// starts the ready children.
export async function resumeParent({ id, headers }: Input): Result<"not_paused" | "write_failed"> {
  if (!canSend(headers)) return { error: "forbidden" };
  const s = await stateOf(id);
  if (!s) return { error: "not_found" };
  if (!canResume(s)) return { error: "not_paused" };
  const all = (l: WorkOrder[]): WorkOrder[] => l.flatMap((w) => [w, ...all(w.children)]);
  const children = all(await listWorkOrders()).find((w) => w.id === s.folder)?.children ?? [];
  const started = children.some((c) => c.status !== "todo" && c.status !== "planning" && c.status !== "planned");
  return write(s, started ? "running" : "ready", "resumed by the user (dashboard)");
}

// on_hold: the scheduler starts none of its children until it is resumed. The Leads already running go on.
export async function pauseParent({ id, headers }: Input): Result<"not_allowed" | "write_failed"> {
  if (!canSend(headers)) return { error: "forbidden" };
  const s = await stateOf(id);
  if (!s) return { error: "not_found" };
  if (!canPause(s)) return { error: "not_allowed" };
  return write(s, "on_hold", "paused by the user (dashboard)");
}

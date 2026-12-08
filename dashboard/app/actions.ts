"use server";
import { cookies, headers } from "next/headers";
import { toLocale } from "@/lib/i18n";
import { planAssignedTicket } from "@/lib/assigned";
import { canSend } from "@/lib/auth";
import { openChat, sendToChat, type Quote } from "@/lib/chats";
import { clearLinearToken, clearShortcutToken, saveClient, saveLinearToken, saveShortcutToken } from "@/lib/client-settings";
import { intakeDeps, planFromLink } from "@/lib/intake";
import { planNotificationItem } from "@/lib/notifications";
import { resolveLink } from "@/lib/plan-link";
import { planTask } from "@/lib/plan-task";
import { answerAsk, approvePlan, pauseParent, requestChanges, resumeParent, stopPlan } from "@/lib/work-order-actions";

// The input of a client: an object or nothing, each field a string or "".
const fields = (input: unknown) => (input && typeof input === "object" ? (input as Record<string, unknown>) : {});
const str = (v: unknown) => (typeof v === "string" ? v : "");

// Saves the language the user picked in the sidebar.
export async function setLanguage(value: string) {
  const locale = toLocale(value);
  if (locale) (await cookies()).set("lang", locale, { path: "/", maxAge: 60 * 60 * 24 * 365, sameSite: "lax" });
}

// One server log line per send, never the text.
function logSend(h: Record<string, string>, fields: Record<string, string | number | boolean>, result: { ok: true } | { error: string }) {
  const login = h["tailscale-user-login"] ?? (canSend(h) ? "local" : "none"); // no login: a local request, or none
  const line = { at: new Date().toISOString(), login, ...fields, result: "ok" in result ? "ok" : result.error };
  console.log(`[jidoka] send ${JSON.stringify(line)}`);
}

// Sends a message, with the quotes of goal.md / plan.md before it, to a chat (`hc send` through lib/chats.ts, which checks
// the identity). One server log line per call, with the length of the text, never the text or a quote.
export async function sendChatMessage(input: { id: string; text: string; quotes?: Quote[] }) {
  const h = Object.fromEntries(await headers());
  const i = fields(input);
  const [id, text] = [str(i.id), str(i.text)];
  const quotes = Array.isArray(i.quotes) ? (i.quotes as Quote[]) : [];
  const result = await sendToChat({ id, text, quotes, headers: h });
  logSend(h, { chat: id, quotes: quotes.length, chars: text.trim().length }, result);
  return result;
}

// Opens a new chat on an account, in a repo, with its first message (lib/chats.ts checks the identity and every field).
// One server log line per call, never the text.
export async function startChat(input: { account: string; repo: string; title: string; text: string; model?: string; effort?: string }) {
  const h = Object.fromEntries(await headers());
  const i = fields(input);
  const text = str(i.text);
  const result = await openChat({
    account: str(i.account),
    repo: str(i.repo),
    title: str(i.title),
    text,
    model: str(i.model),
    effort: str(i.effort),
    headers: h,
  });
  logSend(h, { open: str(i.account), repo: str(i.repo), chars: text.trim().length, ...("ok" in result ? { chat: result.id } : {}) }, result);
  return result;
}

// ---------- Planejar, Configurações (JIDOKA-ENXUTO P8, P11, P12) ----------
// Each takes one object; the owner check is the first step of each. One log line per call: the result and the account
// or the link's host and ticket, never a title, a URL's query string or any part of a token.

const opt = (v: unknown) => (typeof v === "string" && v ? v : undefined);
const hostOf = (url: string) => (URL.canParse(url) ? new URL(url).host : "");
const asResult = (r: object) => ("error" in r ? (r as { error: string }) : { ok: true as const });

// What a pasted link is: ticket, title, kind, the account it suggests. Nothing is written.
export async function resolvePlanLink(input: { url: string }) {
  const h = Object.fromEntries(await headers());
  const url = str(input?.url);
  const result = canSend(h) ? await resolveLink(url, intakeDeps()) : { error: "forbidden" as const };
  logSend(h, { action: "resolvePlanLink", host: hostOf(url), ...("ticket" in result ? { ticket: result.ticket } : {}) }, asResult(result));
  return result;
}

// Creates the work order of a link and opens its Planner on the chosen account (lib/intake.ts).
export async function planLink(input: { url: string; account: string; repo: string; model?: string; effort?: string }) {
  const h = Object.fromEntries(await headers());
  const url = str(input?.url);
  const account = str(input?.account);
  const result = await planFromLink({ url, account, repo: str(input?.repo), model: opt(input?.model), effort: opt(input?.effort), headers: h });
  logSend(h, { action: "planLink", host: hostOf(url), account, ...("id" in result ? { ticket: result.id } : {}) }, asResult(result));
  return result;
}

// Plans a ticket assigned to the user that has no work order yet (Notificações), or joins it to the parent that already
// has a plan. The ticket's title and link come from the tracker again, never from the browser.
export async function planAssigned(input: { account: string; tracker: string; identifier: string }) {
  const h = Object.fromEntries(await headers());
  const i = fields(input);
  const [account, tracker, identifier] = [str(i.account), str(i.tracker), str(i.identifier)];
  const result = await planAssignedTicket({ account, tracker, identifier, headers: h });
  logSend(h, { action: "planAssigned", account, tracker, ticket: identifier, ...("joined" in result ? { joined: result.joined } : {}) }, asResult(result));
  return result;
}

// Plans the issue of a notification row (Notificações), or joins it to the parent that already has a plan. The server
// finds the notification again by its id: no title or link from the browser.
export async function planNotification(input: { account: string; id: string }) {
  const h = Object.fromEntries(await headers());
  const i = fields(input);
  const [account, id] = [str(i.account), str(i.id)];
  const result = await planNotificationItem({ account, id, headers: h });
  logSend(h, { action: "planNotification", account, notification: id, ...("id" in result ? { ticket: result.id } : {}), ...("joined" in result ? { joined: result.joined } : {}) }, asResult(result));
  return result;
}

// Plans a task of the Tasks page, or joins it to the parent that already has a plan; `needs: "repo"` asks for the repo
// of a team or project its board does not know yet. The server finds the task again by its id: no title or link from
// the browser.
export async function planTaskAction(input: { id: string; account?: string; repo?: string }) {
  const h = Object.fromEntries(await headers());
  const i = fields(input);
  const id = str(i.id);
  const result = await planTask({ id, account: opt(i.account), repo: opt(i.repo), headers: h });
  logSend(h, { action: "planTask", ticket: id, ...("joined" in result ? { joined: result.joined } : {}) }, "needs" in result ? { error: "needs_repo" } : asResult(result));
  return result;
}

export async function saveClientSettings(input: { account: string; maxParallel?: number; autoIntake?: boolean; repos?: string[]; onPrOpen?: string | null }) {
  const h = Object.fromEntries(await headers());
  const account = str(input?.account);
  const result = await saveClient({
    account,
    maxParallel: input?.maxParallel,
    autoIntake: input?.autoIntake,
    repos: input?.repos,
    onPrOpen: input?.onPrOpen,
    headers: h,
  });
  logSend(h, { setting: "client", account, fields: Object.keys(input ?? {}).filter((k) => k !== "account").join(",") }, result);
  return result;
}

// The token goes to Linear (viewer) and to the secrets file; it never comes back and is never logged.
export async function saveLinearTokenSetting(input: { account: string; token: string }) {
  const h = Object.fromEntries(await headers());
  const account = str(input?.account);
  const result = await saveLinearToken({ account, token: str(input?.token), headers: h });
  logSend(h, { setting: "linearToken", account }, asResult(result));
  return result;
}

export async function clearLinearTokenSetting(input: { account: string }) {
  const h = Object.fromEntries(await headers());
  const account = str(input?.account);
  const result = await clearLinearToken({ account, headers: h });
  logSend(h, { setting: "linearToken", account, cleared: true }, result);
  return result;
}

// The token goes to Shortcut (member) and to the secrets file; it never comes back and is never logged.
export async function saveShortcutTokenSetting(input: { account: string; token: string }) {
  const h = Object.fromEntries(await headers());
  const account = str(input?.account);
  const result = await saveShortcutToken({ account, token: str(input?.token), headers: h });
  logSend(h, { setting: "shortcutToken", account }, asResult(result));
  return result;
}

export async function clearShortcutTokenSetting(input: { account: string }) {
  const h = Object.fromEntries(await headers());
  const account = str(input?.account);
  const result = await clearShortcutToken({ account, headers: h });
  logSend(h, { setting: "shortcutToken", account, cleared: true }, result);
  return result;
}

// ---------- The work order page (JIDOKA-ENXUTO P8b) ----------
// Each takes one object; lib/work-order-actions.ts checks the identity first and finds the session or the state file on
// the server from the work order's folder name. One log line per call: the result and, with a text, its length.

export async function approvePlanAction(input: { id: string }) {
  const h = Object.fromEntries(await headers());
  const id = str(fields(input).id);
  const result = await approvePlan({ id, headers: h });
  logSend(h, { action: "approvePlan", workOrder: id }, result);
  return result;
}

export async function stopPlanAction(input: { id: string }) {
  const h = Object.fromEntries(await headers());
  const id = str(fields(input).id);
  const result = await stopPlan({ id, headers: h });
  logSend(h, { action: "stopPlan", workOrder: id }, result);
  return result;
}

export async function requestChangesAction(input: { id: string; text: string }) {
  const h = Object.fromEntries(await headers());
  const i = fields(input);
  const [id, text] = [str(i.id), str(i.text)];
  const result = await requestChanges({ id, text, headers: h });
  logSend(h, { action: "requestChanges", workOrder: id, chars: text.trim().length }, result);
  return result;
}

export async function answerAskAction(input: { id: string; ask: string; text: string }) {
  const h = Object.fromEntries(await headers());
  const i = fields(input);
  const [id, ask, text] = [str(i.id), str(i.ask), str(i.text)];
  const result = await answerAsk({ id, ask, text, headers: h });
  logSend(h, { action: "answerAsk", workOrder: id, ask, chars: text.trim().length }, result);
  return result;
}

export async function resumeParentAction(input: { id: string }) {
  const h = Object.fromEntries(await headers());
  const id = str(fields(input).id);
  const result = await resumeParent({ id, headers: h });
  logSend(h, { action: "resumeParent", workOrder: id }, result);
  return result;
}

export async function pauseParentAction(input: { id: string }) {
  const h = Object.fromEntries(await headers());
  const id = str(fields(input).id);
  const result = await pauseParent({ id, headers: h });
  logSend(h, { action: "pauseParent", workOrder: id }, result);
  return result;
}

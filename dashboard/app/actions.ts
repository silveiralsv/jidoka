"use server";
import { cookies, headers } from "next/headers";
import { toLocale } from "@/lib/i18n";
import { canSend } from "@/lib/auth";
import { migrateBoards } from "@/lib/board-migrate";
import { checkBoardToken, createBoardWithSource, removeBoardSource, saveBoardSource } from "@/lib/board-settings";
import { deleteBoard, forgetRepo, rememberRepo, saveBoard } from "@/lib/boards";
import { openChat, sendToChat, type Quote } from "@/lib/chats";
import { clearLinearToken, clearShortcutToken, saveClient, saveLinearToken, saveShortcutToken } from "@/lib/client-settings";
import { intakeDeps, planFromLink } from "@/lib/intake";
import { planNotificationItem } from "@/lib/notifications";
import { resolveLink } from "@/lib/plan-link";
import { planTask } from "@/lib/plan-task";
import { answerAsk, approvePlan, pauseTickets, planOnlyThisTicket, requestChanges, resumeTickets, stopPlan } from "@/lib/work-order-actions";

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

// Plans the issue of a notification row (Notificações), or joins it to the parent that already has a plan: a board
// group's row (`board`) on the board's account, else the row's account. The server finds the notification again by
// its id: no title or link from the browser.
export async function planNotification(input: { account?: string; board?: string; id: string }) {
  const h = Object.fromEntries(await headers());
  const i = fields(input);
  const [board, id] = [opt(i.board), str(i.id)];
  const account = board ? opt(i.account) : str(i.account);
  const result = await planNotificationItem(board ? { board, account, id, headers: h } : { account, id, headers: h });
  logSend(
    h,
    { action: "planNotification", ...(board ? { board } : { account: account ?? "" }), notification: id, ...("id" in result ? { ticket: result.id } : {}), ...("joined" in result ? { joined: result.joined } : {}) },
    asResult(result),
  );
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

// ---------- Boards (JIDOKA-TASKS B5) ----------
// Each takes one object and writes one log line: the board, the tracker and the result, never any part of a token.

// Changes only the given fields of a board (name, accounts, auto intake, chats in parallel, the post-PR skill).
export async function saveBoardAction(input: {
  id: string;
  name?: string;
  accounts?: string[];
  autoIntake?: boolean;
  accountFailover?: boolean;
  moveBoard?: boolean;
  maxParallel?: number;
  onPrOpen?: string | null;
  orgs?: string[];
  home?: string | null;
}) {
  const h = Object.fromEntries(await headers());
  const i = fields(input);
  const id = str(i.id);
  const { name, accounts, autoIntake, accountFailover, moveBoard, maxParallel, onPrOpen, orgs, home } = i; // saveBoard checks each one it gets
  const result = await saveBoard({ id, name, accounts, autoIntake, accountFailover, moveBoard, maxParallel, onPrOpen, orgs, home, headers: h } as Parameters<typeof saveBoard>[0]);
  const given = Object.keys({ name, accounts, autoIntake, accountFailover, moveBoard, maxParallel, onPrOpen, orgs, home }).filter((k) => i[k] !== undefined);
  logSend(h, { setting: "board", board: id, fields: given.join(",") }, result);
  return result;
}

// Novo board: the token (when there is one) is checked with its tracker before the board is created.
export async function createBoardAction(input: { name: string; tracker?: string; token?: string; accounts: string[] }) {
  const h = Object.fromEntries(await headers());
  const i = fields(input);
  const result = await createBoardWithSource({ name: i.name, tracker: i.tracker, token: i.token, accounts: i.accounts, headers: h });
  logSend(h, { setting: "createBoard", tracker: str(i.tracker), ...("id" in result ? { board: result.id } : {}) }, asResult(result));
  return result;
}

// What a pasted token is (its workspace and tasks), before the board exists. Nothing is written.
export async function checkBoardTokenAction(input: { tracker: string; token: string }) {
  const h = Object.fromEntries(await headers());
  const i = fields(input);
  const result = await checkBoardToken({ tracker: i.tracker, token: i.token, headers: h });
  logSend(h, { setting: "checkBoardToken", tracker: str(i.tracker) }, asResult(result));
  return result;
}

export async function deleteBoardAction(input: { id: string }) {
  const h = Object.fromEntries(await headers());
  const id = str(fields(input).id);
  const result = await deleteBoard({ id, headers: h });
  logSend(h, { setting: "deleteBoard", board: id }, asResult(result));
  return result;
}

// The token goes to its tracker and to the secrets file; it never comes back and is never logged.
export async function saveBoardSourceAction(input: { board: string; tracker: string; token: string }) {
  const h = Object.fromEntries(await headers());
  const i = fields(input);
  const [board, tracker] = [str(i.board), str(i.tracker)];
  const result = await saveBoardSource({ board, tracker, token: i.token, headers: h });
  logSend(h, { setting: "boardSource", board, tracker }, asResult(result));
  return result;
}

export async function removeBoardSourceAction(input: { board: string; tracker: string }) {
  const h = Object.fromEntries(await headers());
  const i = fields(input);
  const [board, tracker] = [str(i.board), str(i.tracker)];
  const result = await removeBoardSource({ board, tracker, headers: h });
  logSend(h, { setting: "boardSource", board, tracker, cleared: true }, result);
  return result;
}

// The repo a team or project of the board is planned in (`key`: "<tracker>:<team or project>").
export async function rememberRepoAction(input: { id: string; key: string; repo: string }) {
  const h = Object.fromEntries(await headers());
  const i = fields(input);
  const [id, key] = [str(i.id), str(i.key)];
  const result = await rememberRepo({ id, key, repo: str(i.repo), headers: h });
  logSend(h, { setting: "rememberRepo", board: id, key }, result);
  return result;
}

export async function forgetRepoAction(input: { id: string; key: string }) {
  const h = Object.fromEntries(await headers());
  const i = fields(input);
  const [id, key] = [str(i.id), str(i.key)];
  const result = await forgetRepo({ id, key, headers: h });
  logSend(h, { setting: "forgetRepo", board: id, key }, result);
  return result;
}

// Creates the boards from today's per-account configuration (lib/board-migrate.ts): the owner only; the report.
export async function migrateBoardsAction() {
  const h = Object.fromEntries(await headers());
  const result = await migrateBoards({ headers: h, now: new Date() });
  logSend(h, { setting: "migrateBoards", ...("created" in result ? { created: result.created.length } : {}) }, asResult(result));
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

// Pausar / Parar and Retomar of one ticket or of the selection bar's tickets: `ids` are work order folders.
const idsOf = (input: unknown) => {
  const ids = fields(input).ids;
  return Array.isArray(ids) ? (ids as string[]) : [];
};
const listResult = (r: { ok: true; done: string[]; skipped: unknown[] } | { error: string }) => ("error" in r ? r : { ok: true as const });

export async function pauseTicketsAction(input: { ids: string[] }) {
  const h = Object.fromEntries(await headers());
  const ids = idsOf(input);
  const result = await pauseTickets({ ids, headers: h });
  logSend(h, { action: "pauseTickets", ids: ids.length, ...("done" in result ? { done: result.done.length } : {}) }, listResult(result));
  return result;
}

export async function resumeTicketsAction(input: { ids: string[] }) {
  const h = Object.fromEntries(await headers());
  const ids = idsOf(input);
  const result = await resumeTickets({ ids, headers: h });
  logSend(h, { action: "resumeTickets", ids: ids.length, ...("done" in result ? { done: result.done.length } : {}) }, listResult(result));
  return result;
}

// Planejar só este ticket: a ticket that waits for its project's plan gets a Planner of its own.
export async function planOnlyThisTicketAction(input: { id: string }) {
  const h = Object.fromEntries(await headers());
  const id = str(fields(input).id);
  const result = await planOnlyThisTicket({ id, headers: h });
  logSend(h, { action: "planOnlyThisTicket", workOrder: id }, asResult(result));
  return result;
}

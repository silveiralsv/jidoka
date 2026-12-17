// The chats: every live local Claude terminal of Herdr, its messages (from the transcript, never from the screen),
// sending to one and opening a new one. The only module the chat pages call: nobody else runs `hc` for a chat.
// sendToChat, sendToSession and openChat check the identity and every input before any command; the rest only reads.
import { cache } from "react";
import { knownRepos, listAccounts, type Account } from "./accounts";
import { canSend } from "./auth";
import { normRepo } from "./client-settings";
import { boardOf, listBoards } from "./boards";
import { workflowsRoot } from "./paths";
import { boardSpace, closeTab, listSpaces, openSession, openSpace, spaceName, tabName } from "./herdr";
import { sessionEnvFrom } from "./secrets";
import { hc, isLocal, runCommand } from "./sources/herdr";
import { readStates, type State } from "./sources/states";
import { findTranscript, readMessages, type Message } from "./sources/transcript";
import { readUsage, type UsageRow } from "./sources/usage";
import { sessionOfTerminal, sessionUsage, type TerminalSession } from "./usage-limits";

export type { Message };

const ROLES = ["planner", "lead", "chat"] as const;

export type Chat = {
  id: string; // the hc address
  title: string;
  space: string | null;
  role: (typeof ROLES)[number] | null;
  ticket: string | null;
  account: string | null;
  cwd: string | null;
  status: "working" | "waiting" | "idle";
  statusText: string | null; // what hc says the terminal is doing or waiting for
  blocked: boolean; // it waits at a Claude Code dialog (statusText says which): only the person answers it, in Herdr
  context: number | null; // % of the context window used, from the status line's session file
  tokensToday: number; // input + output + cache writes of the session's responses of the local day
  lastAt: Date | null; // the session file's last write
  session: string | null;
};

// An excerpt of a work order's goal.md or plan.md, under one of its sections; or of a chat message (`file` "chat",
// `section` always "").
// `note`: what the user wrote about this quote; it goes right under the quote in the sent message.
export type Quote = { file: string; section: string; text: string; note?: string };

export type SendError = "forbidden" | "empty" | "too_long" | "bad_quote" | "not_found" | "hc_failed";
export type OpenError = "forbidden" | "empty" | "bad_title" | "unknown_account" | "unknown_repo" | "hc_failed";
type RequestHeaders = Headers | Record<string, string>;

const MAX_MESSAGE = 8000; // the formatted message, quotes included
const MAX_QUOTES = 10;
const MAX_TITLE = 80;
const QUOTE_FILES = ["goal.md", "plan.md", "chat"];
const STATUS_ORDER: Chat["status"][] = ["waiting", "working", "idle"];

// A terminal of `hc ls --json`, and what `hc get <address> --json` adds.
type Listed = { address: string; agent?: string; cwd?: string; name?: string; state?: string; status?: string; where?: string };
type Got = {
  argv?: string[];
  created_ms?: number;
  cwd?: string;
  labels?: Record<string, string>;
  status?: { state?: string; msg?: string } | null;
  title?: string;
};

// The live local Claude terminals of `hc ls --json`; rejects when hc fails. Another machine's terminals are dropped
// here, so no later command ever names them.
async function liveClaudes(): Promise<Listed[]> {
  const ls = JSON.parse(await runCommand(hc(), ["ls", "--json"])) as { terminals?: Listed[] };
  return (ls.terminals ?? []).filter((t) => t.state === "live" && t.agent === "claude-code" && isLocal(t.address));
}

const getTerminal = (address: string) =>
  runCommand(hc(), ["get", address, "--json"])
    .then((out) => JSON.parse(out) as Got)
    .catch(() => null);

type Ctx = { accounts: Account[]; states: State[]; rows: UsageRow[] };

// What every entry needs, read once per call. Only transcripts written since the local midnight are parsed: reading
// them all is what made a server use gigabytes.
async function readCtx(): Promise<Ctx> {
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  const [accounts, states, rows] = await Promise.all([listAccounts(), readStates(), readUsage({ since: today })]);
  return { accounts, states, rows: rows.filter((r) => r.at >= today) };
}

// CLAUDE_CONFIG_DIR=<dir> before claude in the argv names the account, by its exact config dir (null when unknown);
// none means the default account, `claude`.
function accountOfArgv(argv: string[], accounts: Account[]): string | null {
  const end = argv.findIndex((a) => /(^|\/)claude$/.test(a));
  const dir = (end < 0 ? argv : argv.slice(0, end)).findLast((a) => a.startsWith("CLAUDE_CONFIG_DIR="))?.slice(18);
  if (dir === undefined) return "claude";
  return accounts.find((a) => a.configDir === dir)?.name ?? null;
}

// One chat from its `hc ls` entry, `hc get` (null when it fails), the session file and the state files.
async function build(t: Listed, ctx: Ctx): Promise<{ chat: Chat; got: Got | null; term: TerminalSession | null }> {
  const [got, term] = await Promise.all([getTerminal(t.address), sessionOfTerminal(t.address)]);
  const usage = term ? await sessionUsage(term.session) : null;
  const labels = got?.labels ?? {};
  const ticket = labels.ticket || null;
  // `where` is "<space> / <tab>".
  const where = t.where ?? "";
  const cut = where.indexOf(" / ");
  const space = cut >= 0 ? where.slice(0, cut) : null;
  const tab = cut >= 0 ? where.slice(cut + 3) : "";
  const state = got?.status?.state ?? t.status;
  // An open ask of its work order needs the person, whatever the terminal is doing.
  const asked = !!ticket && ctx.states.some((s) => s.ticket === ticket && s.asks.length > 0);
  const chat: Chat = {
    id: t.address,
    // A tab the person opened by hand has only a number for a name: the session's own title says more.
    title: (/^\d+$/.test(tab) ? "" : tab) || got?.title || t.name || (tab && space ? `${space} · ${tab}` : t.address),
    space,
    role: ROLES.find((r) => r === labels.role) ?? null,
    ticket,
    account: term?.account ?? (got ? accountOfArgv(got.argv ?? [], ctx.accounts) : null),
    cwd: got?.cwd ?? t.cwd ?? null,
    status: asked || state === "blocked" ? "waiting" : state === "working" ? "working" : "idle",
    statusText: got?.status?.msg || null,
    blocked: state === "blocked",
    context: usage?.context ?? null,
    tokensToday: term
      ? ctx.rows.filter((r) => r.sessionId === term.session).reduce((n, r) => n + r.input + r.output + r.cacheWrite5m + r.cacheWrite1h, 0)
      : 0,
    lastAt: usage?.at ?? null,
    session: term?.session ?? null,
  };
  return { chat, got, term };
}

// Waiting first, then working, then idle; inside each, the newest lastAt first and no lastAt last. [] when hc fails.
// One read per server request: the layout (the sidebar's count) and the page share it.
export const listChats = cache(async (): Promise<Chat[]> => {
  const [terminals, ctx] = await Promise.all([liveClaudes().catch(() => null), readCtx()]);
  if (!terminals) return [];
  const list = await Promise.all(terminals.map(async (t) => (await build(t, ctx)).chat));
  const rank = (c: Chat) => STATUS_ORDER.indexOf(c.status);
  return list.sort((a, b) => rank(a) - rank(b) || (b.lastAt?.getTime() ?? 0) - (a.lastAt?.getTime() ?? 0));
});

// One chat and its last `limit` text messages, from the session file's transcript, else the one Claude Code started
// for the terminal (account, cwd, creation time). Null when the id is not a live local Claude terminal or hc fails.
export async function getChat(id: string, { limit = 200 }: { limit?: number } = {}): Promise<{ chat: Chat; messages: Message[] } | null> {
  const t = await liveClaudes().then(
    (list) => list.find((x) => x.address === id),
    () => undefined,
  );
  if (!t) return null;
  const ctx = await readCtx();
  const { chat, got, term } = await build(t, ctx);
  const configDir = term?.configDir ?? ctx.accounts.find((a) => a.name === chat.account)?.configDir;
  const file =
    term?.transcript ??
    (configDir && chat.cwd && got?.created_ms ? await findTranscript({ configDir, cwd: chat.cwd, createdMs: got.created_ms }) : null);
  return { chat, messages: file ? await readMessages(file, { limit }) : [] };
}

// Each quote as `> <file> · <section>` and its excerpt's lines prefixed with `> `, its note under it, then the message; blocks apart by a
// blank line. A chat quote has no header line: only its excerpt's lines, as they are (no escape of a first line that
// reads like a header). Throws on a quote of any file other than goal.md, plan.md or chat.
export function formatMessage(text: string, quotes: Quote[]): string {
  const blocks = quotes.map((q) => {
    if (!QUOTE_FILES.includes(q.file)) throw new Error("a quote must come from goal.md, plan.md or the chat");
    const section = q.section.replace(/\r\n|[\r\n]/g, " ").trim();
    const lines = q.text
      .trim()
      .split(/\r?\n/)
      .map((l) => (l.trimEnd() ? `> ${l.trimEnd()}` : ">"));
    const quote = q.file === "chat" ? lines : [section ? `> ${q.file} · ${section}` : `> ${q.file}`, ...lines];
    const note = typeof q.note === "string" ? q.note.trim() : "";
    return note ? `${quote.join("\n")}\n\n${note}` : quote.join("\n");
  });
  return [...blocks, text.trim()].filter(Boolean).join("\n\n");
}

// Exactly one `hc send -- <address> <message>`, never --force: a terminal on a permission dialog makes the send fail
// instead of answering it. Every refusal comes before any hc call.
export async function sendToChat(input: { id: string; text: string; quotes?: Quote[]; headers: RequestHeaders }): Promise<{ ok: true } | { error: SendError }> {
  if (!canSend(input.headers)) return { error: "forbidden" };
  const text = typeof input.text === "string" ? input.text : "";
  const quotes = input.quotes ?? [];
  if (!Array.isArray(quotes)) return { error: "bad_quote" };
  if (!text.trim() && !quotes.length) return { error: "empty" };
  if (quotes.length > MAX_QUOTES) return { error: "too_long" };
  let message: string;
  try {
    message = formatMessage(text, quotes);
  } catch {
    return { error: "bad_quote" };
  }
  if (message.length > MAX_MESSAGE) return { error: "too_long" };

  let t: Listed | undefined;
  try {
    t = (await liveClaudes()).find((x) => x.address === input.id);
  } catch {
    return { error: "hc_failed" }; // hc is down: not the same as "no such chat"
  }
  if (!t) return { error: "not_found" };
  return send(t.address, message);
}

// The one `hc send` of this module. `--` first: hc takes a text that starts with a dash (a bullet list, `--force`) for
// a flag otherwise.
async function send(address: string, text: string): Promise<{ ok: true } | { error: "hc_failed" }> {
  try {
    await runCommand(hc(), ["send", "--", address, text]);
    return { ok: true };
  } catch {
    return { error: "hc_failed" };
  }
}

// The work order page's send (lib/work-order-actions.ts): to the live local Claude terminal whose `hc get` labels are
// `role=<role>` and `ticket=<ticket>`, never one found by its name alone. `text` is sent as it is: the caller checks it.
export async function sendToSession(input: {
  role: "planner" | "lead";
  ticket: string;
  text: string;
  headers: RequestHeaders;
}): Promise<{ ok: true } | { error: "forbidden" | "no_session" | "hc_failed" }> {
  if (!canSend(input.headers)) return { error: "forbidden" };
  let terminals: Listed[];
  try {
    terminals = await liveClaudes();
  } catch {
    return { error: "hc_failed" };
  }
  // A terminal whose `hc get` fails has no labels.
  const labels = await Promise.all(terminals.map(async (t) => (await getTerminal(t.address))?.labels ?? {}));
  const i = labels.findIndex((l) => l.role === input.role && l.ticket === input.ticket);
  if (i < 0) return { error: "no_session" };
  return send(terminals[i].address, input.text);
}

// Unique within the process even in one millisecond: the time is 8 base36 digits until the year 5188.
let seq = 0;
const newTicket = () => `chat-${Date.now().toString(36)}${(seq++).toString(36)}`;

// A `role=chat` session on the account, in the repo, in the account's `<client> · chats` space (opened in the repo when
// missing; its placeholder tab closes once the chat is in). The text is the first prompt. Every refusal comes before
// any command.
export async function openChat(input: {
  account: string;
  repo: string;
  title: string;
  text: string;
  model?: string;
  effort?: string;
  headers: RequestHeaders;
}): Promise<{ ok: true; id: string } | { error: OpenError }> {
  if (!canSend(input.headers)) return { error: "forbidden" };
  const text = typeof input.text === "string" ? input.text.trim() : "";
  if (!text) return { error: "empty" };
  const title = typeof input.title === "string" ? input.title.trim() : "";
  if (!title || title.length > MAX_TITLE || /[\u0000-\u001f\u007f]/.test(title)) return { error: "bad_title" };
  const account = (await listAccounts()).find((a) => a.name === input.account);
  if (!account) return { error: "unknown_account" };
  const repo = typeof input.repo === "string" ? normRepo(input.repo) : "";
  if (!repo || !(await knownRepos()).has(repo)) return { error: "unknown_repo" };

  const ticket = newTicket();
  const name = spaceName(account.name, "chats");
  try {
    // The board's one space; an account in no board keeps its own `<account> · chats` space.
    const board = boardOf(account.name, await listBoards());
    let space = board ? undefined : (await listSpaces()).find((s) => s.name === name)?.id;
    let placeholder: string | null = null;
    if (board) ({ space, placeholder } = await boardSpace(workflowsRoot(), board, repo));
    else if (!space) ({ space, tab: placeholder } = await openSpace({ name, folder: repo }));
    const { address } = await openSession({
      space,
      tab: tabName(null, board ? `chat ${title}` : title),
      name: ticket, // already `chat-<base36>`: terminalName would double the prefix
      cwd: repo,
      role: "chat",
      ticket,
      client: account.name,
      configDir: account.configDir,
      defaultAccount: account.default,
      prompt: text,
      model: input.model || undefined,
      effort: input.effort || undefined,
      envFrom: await sessionEnvFrom(account.name),
    });
    // An empty tab left behind is harmless: the chat is open either way.
    if (placeholder) await closeTab(placeholder).catch(() => {});
    return { ok: true, id: address };
  } catch {
    return { error: "hc_failed" };
  }
}

// Pure helpers of the chat screens: the Chats page, the chat panel of a work order and the sidebar's account bars.
import type { Chat, Quote } from "./chats";
import { matchesClient } from "./clients";
import type { AccountLimits } from "./usage-limits";

export type Level = "ok" | "warn" | "full";

export type AccountBar = {
  account: string;
  week: number | null; // % of the week limit used; null when unknown
  weekResetsAt: Date | null;
  fiveHour: number | null; // % of the 5h window used; null when unknown
  fiveHourResetsAt: Date | null;
  stale: boolean;
  level: Level; // of the week
};

// warn from 80%, full from `full`; an unknown value is ok.
export const usageLevel = (pct: number | null, full = 100): Level => (pct === null ? "ok" : pct >= full ? "full" : pct >= 80 ? "warn" : "ok");

// One group per account, in the order of `accounts`, each in the list's order; then the chats of no account or of an
// account not in `accounts`, as `null`, only when there is one.
export function groupChats(chats: readonly Chat[], accounts: readonly string[]): { account: string | null; chats: Chat[] }[] {
  const groups = accounts.map((account): { account: string | null; chats: Chat[] } => ({ account, chats: chats.filter((c) => c.account === account) }));
  const rest = chats.filter((c) => c.account === null || !accounts.includes(c.account));
  return rest.length ? [...groups, { account: null, chats: rest }] : groups;
}

// The Chats page by client: the chats of the account ("all": every chat, null: the chats without an account) and the
// account's column (none for null).
export const filterChats = (chats: readonly Chat[], client: string | null) => chats.filter((c) => matchesClient(c.account, client));
export const filterBars = (bars: readonly AccountBar[], client: string | null) => bars.filter((b) => matchesClient(b.account, client));

const ROLE_ORDER: (Chat["role"] | "other")[] = ["planner", "lead", "chat", "other"];
const rank = (c: Chat) => {
  const i = ROLE_ORDER.indexOf(c.role);
  return i < 0 ? ROLE_ORDER.length - 1 : i;
};

// The chats of a work order's tickets: planner, lead, chat, then any other role; each newest first, no lastAt last.
export const chatsOfWorkOrder = (chats: readonly Chat[], tickets: readonly string[]): Chat[] =>
  chats
    .filter((c) => c.ticket !== null && tickets.includes(c.ticket))
    .toSorted((a, b) => rank(a) - rank(b) || (b.lastAt?.getTime() ?? -Infinity) - (a.lastAt?.getTime() ?? -Infinity));

// The week bar of each account, with its 5h window; warn from 80%, full from 100% of the week.
export const accountBars = (limits: readonly AccountLimits[]): AccountBar[] =>
  limits.map((l) => {
    const week = l.week?.used ?? null;
    return {
      account: l.account,
      week,
      weekResetsAt: l.week?.resetsAt ?? null,
      fiveHour: l.fiveHour?.used ?? null,
      fiveHourResetsAt: l.fiveHour?.resetsAt ?? null,
      stale: l.stale,
      level: usageLevel(week),
    };
  });

// The level of a chat's context use: warn from 80%, full from 95%.
export const contextLevel = (pct: number | null): Level => usageLevel(pct, 95);

// The quotes at the start of a sent message, in the format of lib/chats.ts formatMessage, and the text after them. A
// quote is a leading run of `>` lines that a blank line or the end of the message ends (a run that a text line follows
// is all text). A run whose first line is `> goal.md` or `> plan.md · <section>` and that has an excerpt line under it
// is a document quote; any other run is a chat quote. Each excerpt line loses its `> ` (or `>`).
const BLOCK = /^((?:>[^\n]*\n)*>[^\n]*)(?:\n\n+|\n?$)/;
const HEADER = /^> ((?:goal|plan)\.md)(?: · (.*))?$/;
const strip = (lines: string[]) => lines.map((l) => l.replace(/^> ?/, "")).join("\n");
// Claude Code wraps a long sent message in `<pasted_content id="…">`; the bubble shows what is inside.
const PASTED = /^\s*<pasted_content id="[^"]*">\n([\s\S]*?)\n<\/pasted_content(?: id="[^"]*")?>\s*$/;
export function splitQuotes(message: string): { quotes: Quote[]; text: string } {
  const quotes: Quote[] = [];
  let rest = PASTED.exec(message)?.[1] ?? message;
  for (let m = BLOCK.exec(rest); m; m = BLOCK.exec(rest)) {
    const lines = m[1].split("\n");
    const head = lines.length > 1 ? HEADER.exec(lines[0]) : null;
    quotes.push(head ? { file: head[1], section: head[2] ?? "", text: strip(lines.slice(1)) } : { file: "chat", section: "", text: strip(lines) });
    rest = rest.slice(m[0].length);
    // Text before a later document quote is the note of this quote (formatMessage puts each note under its quote).
    const next = /\n\n(?=> (?:goal|plan)\.md(?: · [^\n]*)?\n>)/.exec(rest);
    if (next && !rest.startsWith(">")) {
      quotes[quotes.length - 1].note = rest.slice(0, next.index).trim();
      rest = rest.slice(next.index + 2);
    }
  }
  return { quotes, text: rest };
}

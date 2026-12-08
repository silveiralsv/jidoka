// Pure helpers of the chat screens: the Chats page, the chat panel of a work order and the sidebar's account bars.
import type { Chat, Quote } from "./chats";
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

// The quotes at the start of a sent message, in the format of lib/chats.ts formatMessage (`> <file> · <section>`, then
// the excerpt's lines prefixed with `> `, blocks apart by a blank line), and the text after them.
const QUOTE = /^> ((?:goal|plan)\.md)(?: · ([^\n]*))?\n((?:>[^\n]*(?:\n|$))+)\n*/;
export function splitQuotes(message: string): { quotes: Quote[]; text: string } {
  const quotes: Quote[] = [];
  let rest = message;
  for (let m = QUOTE.exec(rest); m; m = QUOTE.exec(rest)) {
    const text = m[3].replace(/\n$/, "").split("\n").map((l) => l.replace(/^> ?/, ""));
    quotes.push({ file: m[1], section: m[2] ?? "", text: text.join("\n") });
    rest = rest.slice(m[0].length);
  }
  return { quotes, text: rest };
}

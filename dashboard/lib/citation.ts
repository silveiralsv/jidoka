// The citation of a work order's goal.md or plan.md, or of a chat message, the pure part. The browser reads the
// selection, the file of its `article[data-doc]` (or "chat" for a `[data-chat-message]`) and the heading ids at or
// before the selection start; these build the quote and keep the composer's list. lib/chats.ts formats the quotes
// into the sent message.
import type { Quote } from "./chats";

const FILES = ["goal.md", "plan.md", "chat"];
const MAX_TEXT = 2000;
const MAX_QUOTES = 10;

// `text` cut to `max` characters with `…`: at the last whitespace that fits, else hard.
function clip(text: string, max: number): string {
  if (text.length <= max) return text;
  const head = text.slice(0, max);
  const space = /\s\S*$/.exec(head)?.index ?? -1;
  const kept = space > 0 ? text.slice(0, space).trimEnd() : "";
  return `${kept || text.slice(0, max - 1)}…`;
}

// The quote of a selection: the section is the title of the last heading of `before` that is a section of the file
// ("" for a chat quote). null for an empty selection or a file other than goal.md, plan.md or chat.
export function quoteOf(input: { file: string; text: string; sections: { slug: string; title: string }[]; before: string[] }): Quote | null {
  if (!FILES.includes(input.file)) return null;
  const text = input.text.trim().replace(/\n{3,}/g, "\n\n");
  if (!text) return null;
  const titles = new Map(input.sections.map((s) => [s.slug, s.title]));
  const slug = input.file === "chat" ? undefined : input.before.findLast((s) => titles.has(s));
  return { file: input.file, section: slug ? titles.get(slug)! : "", text: clip(text, MAX_TEXT) };
}

const same = (a: Quote, b: Quote) => a.file === b.file && a.section === b.section && a.text === b.text && (a.note ?? "") === (b.note ?? "");

// A new list with `q` at the end; unchanged when full or when `q` is already in it.
export const addQuote = (list: readonly Quote[], q: Quote): Quote[] =>
  list.length >= MAX_QUOTES || list.some((x) => same(x, q)) ? [...list] : [...list, q];

// A new list without the quote at `index`; unchanged for an index outside the list.
export const removeQuote = (list: readonly Quote[], index: number): Quote[] => list.filter((_, i) => i !== index);

// The quote's text on one line, at most `max` characters.
export const preview = (q: Quote, max = 140) => clip(q.text.replace(/\s+/g, " ").trim(), max);

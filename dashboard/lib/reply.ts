// The core of the sendToCto server action: `hc send <CTO of the ask> "Re: <ask>: <text>"`.
// The address comes from the ask's space on the server, never from the browser.
import { canSend } from "./auth";
import { findAsk, splitAsk } from "./data";
import { listCtos, sendText } from "./sources/herdr";

export const MAX_REPLY = 2000;

// What a reply to an ask item starts with: `Re: <id> · <item without its trailing link>: `, or without `<id> · `
// for an item without id.
export const replyPrefix = (item: string, id: string | null = null) => `Re: ${id ? `${id} · ` : ""}${item.replace(/ · https?:\/\/\S+$/, "")}: `;
export type ReplyError = "forbidden" | "empty" | "too_long" | "not_found" | "not_cto" | "hc_failed";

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

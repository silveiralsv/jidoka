// The ask panel of `?ask=<ref>`, over the Overview or the Log. Its data (hc get, hc read) is read only while
// the panel is open; the 10 s auto-refresh reads it again.
import { headers } from "next/headers";
import { AskSheet } from "@/components/ask-sheet";
import { canSend } from "@/lib/auth";
import { findAsk, getAsk, splitAsk } from "@/lib/data";
import { replyPrefix } from "@/lib/reply";

export async function AskPanel({ askRef }: { askRef: string }) {
  const [h, ask, found] = await Promise.all([headers(), getAsk({ ref: askRef }), findAsk(askRef)]);
  const bag = Object.fromEntries(h);
  // What getAsk does not carry: the position in the asks file, a <where> that is not a link (it is part of
  // what the CTO gets), and the prefix of the replies to this ask. An answered item has no position (n = 0); an ask
  // known only from the Log has none of these.
  const where = found ? splitAsk(found.item.text).where : undefined;
  const item = found && {
    n: found.file.asks.indexOf(found.item) + 1,
    total: found.file.asks.length,
    where: where && !/^https?:\/\//.test(where) ? where : null,
    prefix: replyPrefix(found.item.text, found.item.id),
  };
  return (
    <AskSheet key={askRef} askRef={askRef} ask={ask} item={item} canSend={canSend(bag)} login={bag["tailscale-user-login"] ?? null} />
  );
}

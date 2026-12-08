// One chat: its messages from the transcript and the composer; a passage of a message can be quoted. An id that is not
// a live local Claude terminal is a 404.
import { headers } from "next/headers";
import Link from "next/link";
import { notFound } from "next/navigation";
import { CitationLayer, CitationProvider } from "@/components/chat-client";
import { agentOf, ChatThread } from "@/components/chat-thread";
import { mayWrite } from "@/lib/auth";
import { accountBars } from "@/lib/chat-view";
import { getChat } from "@/lib/chats";
import { getI18n } from "@/lib/i18n/server";
import { href, readQuery, type SearchParams } from "@/lib/query";
import { readLimits } from "@/lib/usage-limits";

export default async function ChatPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<SearchParams> }) {
  const [{ id: raw }, sp] = await Promise.all([params, searchParams]);
  let id: string;
  try {
    id = decodeURIComponent(raw);
  } catch {
    notFound();
  }
  const [{ t, fmt }, open, limits, h] = await Promise.all([getI18n(), getChat(id), readLimits(), headers()]);
  if (!open) notFound();
  const { chat, messages } = open;
  const owner = mayWrite(Object.fromEntries(h));
  const bar = accountBars(limits).find((b) => b.account === chat.account) ?? null;

  return (
    <div className="flex w-full max-w-[760px] min-w-0 flex-col">
      <CitationProvider key={chat.id} chat={{ id: chat.id, agent: agentOf(chat, t) }} canEdit={owner}>
        <ChatThread
          chat={chat}
          messages={messages}
          bar={bar}
          t={t}
          fmt={fmt}
          head={
            <Link href={href("/chats", readQuery(sp))} prefetch={false} className="w-fit text-[13px] leading-4 text-muted-foreground hover:text-foreground">
              ‹ {t("nav.chats")}
            </Link>
          }
        />
        <CitationLayer sections={[]} />
      </CitationProvider>
    </div>
  );
}

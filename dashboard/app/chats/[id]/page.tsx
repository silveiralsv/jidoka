// One chat: its messages from the transcript and the composer. An id that is not a live local Claude terminal is a 404.
import Link from "next/link";
import { notFound } from "next/navigation";
import { CitationProvider } from "@/components/chat-client";
import { agentOf, ChatThread } from "@/components/chat-thread";
import { accountBars } from "@/lib/chat-view";
import { getChat } from "@/lib/chats";
import { getI18n } from "@/lib/i18n/server";
import { readLimits } from "@/lib/usage-limits";

export default async function ChatPage({ params }: { params: Promise<{ id: string }> }) {
  const { id: raw } = await params;
  let id: string;
  try {
    id = decodeURIComponent(raw);
  } catch {
    notFound();
  }
  const [{ t, fmt }, open, limits] = await Promise.all([getI18n(), getChat(id), readLimits()]);
  if (!open) notFound();
  const { chat, messages } = open;
  const bar = accountBars(limits).find((b) => b.account === chat.account) ?? null;

  return (
    <div className="flex w-full max-w-[760px] min-w-0 flex-col">
      <CitationProvider key={chat.id} chat={{ id: chat.id, agent: agentOf(chat, t) }}>
        <ChatThread
          chat={chat}
          messages={messages}
          bar={bar}
          t={t}
          fmt={fmt}
          head={
            <Link href="/chats" prefetch={false} className="w-fit text-[13px] leading-4 text-muted-foreground hover:text-foreground">
              ‹ {t("nav.chats")}
            </Link>
          }
        />
      </CitationProvider>
    </div>
  );
}

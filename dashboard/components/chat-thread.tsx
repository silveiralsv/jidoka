// One chat: its header (title, account, context, and the 5h window and week of its account), its text messages (the
// user's on the right in a bubble as plain text, the agent's as markdown; each in one `[data-chat-message]` element,
// for the page's CitationLayer) and the composer. `panel`: the work order's side panel (full height, the messages
// scroll inside it); else the messages flow in the page and the composer stays at the bottom, above the phone's tab
// bar. Rendered on the server: every date is formatted here.
import { Composer, ScrollToEnd } from "@/components/chat-client";
import { ChatMarkdown } from "@/components/markdown-doc";
import { QuoteChip } from "@/components/quote-chip";
import { Bar, pct } from "@/components/usage-bars";
import { contextLevel, splitQuotes, usageLevel, type AccountBar } from "@/lib/chat-view";
import type { Chat, Message } from "@/lib/chats";
import type { Fmt, T } from "@/lib/i18n";
import { cn } from "@/lib/utils";

export const chatHref = (id: string) => `/chats/${encodeURIComponent(id)}`;
export const agentOf = (chat: Chat, t: T) => t(`chats.role.${chat.role ?? "none"}`);

function Meter({ label, value, level, text }: { label: string; value: number | null; level?: "ok" | "warn" | "full"; text: string }) {
  return (
    <div className="flex items-center gap-2.5">
      <span className="w-[62px] shrink-0 text-xs leading-4 text-muted-foreground">{label}</span>
      <Bar value={value} level={level} className="flex-1 basis-0" />
      <span className="w-[92px] shrink-0 text-right font-mono text-xs leading-4 text-neutral-700">{text}</span>
    </div>
  );
}

// `head`: what goes above the title on a page (the way back).
export function ChatThread({
  chat,
  messages,
  bar,
  t,
  fmt,
  panel = false,
  head,
}: {
  chat: Chat;
  messages: Message[];
  bar: AccountBar | null;
  t: T;
  fmt: Fmt;
  panel?: boolean;
  head?: React.ReactNode;
}) {
  const now = new Date();
  const agent = agentOf(chat, t);
  const win = (v: number | null, at: Date | null) => (v === null ? t("usage.noData") : at ? `${pct(v)} · ${fmt.until(at, now)}` : pct(v));

  return (
    <div className={cn("flex min-w-0 flex-col", panel ? "h-full" : "gap-5")}>
      <header className={cn("flex flex-col gap-2.5", panel && "border-b px-5 pt-5 pb-4")}>
        {head}
        <div className="flex min-w-0 flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
          {panel ? (
            <h2 className="min-w-0 truncate text-sm leading-5 font-semibold">{chat.title}</h2>
          ) : (
            <h1 className="min-w-0 text-2xl leading-[30px] font-semibold tracking-[-0.02em] break-words">{chat.title}</h1>
          )}
          <span className="min-w-0 truncate font-mono text-xs leading-4 text-muted-foreground">
            {t("chats.herdrTab")}
            {chat.account && ` · ${chat.account}`}
          </span>
        </div>
        <div className={cn("flex flex-col gap-2.5", !panel && "max-w-[560px]")}>
          <Meter label={t("chats.context")} value={chat.context} level={contextLevel(chat.context)} text={chat.context === null ? t("usage.noData") : pct(chat.context)} />
          {bar && (
            <>
              <Meter label={t("chats.fiveHour")} value={bar.fiveHour} level={usageLevel(bar.fiveHour)} text={win(bar.fiveHour, bar.fiveHourResetsAt)} />
              <Meter label={t("chats.week")} value={bar.week} level={bar.level} text={win(bar.week, bar.weekResetsAt)} />
            </>
          )}
        </div>
      </header>
      <div data-scroll={panel ? "" : undefined} className={cn("flex min-w-0 flex-col gap-[18px]", panel && "min-h-0 flex-1 overflow-y-auto p-5")}>
        {messages.length ? (
          messages.map((m) => {
            if (m.role === "assistant")
              return (
                <div key={m.id} className="flex min-w-0 flex-col gap-1.5">
                  <span className="text-xs leading-4 font-medium text-muted-foreground">{agent}</span>
                  <ChatMarkdown text={m.text} />
                </div>
              );
            const { quotes, text } = splitQuotes(m.text);
            return (
              <div
                key={m.id}
                data-chat-message="user"
                className={cn("flex max-w-[85%] min-w-0 flex-col gap-2 self-end rounded-xl bg-muted px-3.5 py-3", panel ? "md:max-w-[320px] 2xl:max-w-[560px]" : "md:max-w-[560px]")}
              >
                {quotes.map((q, i) => (
                  <QuoteChip key={i} q={q} t={t} />
                ))}
                {text && <p className="text-sm leading-5 break-words whitespace-pre-wrap text-foreground">{text}</p>}
              </div>
            );
          })
        ) : chat.blocked ? (
          <div className="flex flex-col gap-1">
            <p className="text-sm font-medium text-[#B45309]">{t("chats.blocked.title")}</p>
            <p className="text-sm text-muted-foreground">
              {t("chats.blocked.empty")} <code className="font-mono text-xs text-foreground">{chat.statusText ?? "?"}</code>
            </p>
          </div>
        ) : (
          <p className="text-sm text-muted-foreground">{t("chats.starting")}</p>
        )}
        {panel && <ScrollToEnd count={messages.length} />}
      </div>
      <div className={cn(panel ? "border-t p-3.5" : "sticky bottom-16 z-[5] bg-background pt-1 pb-3 md:bottom-0 md:pb-6")}>
        <Composer />
      </div>
      {!panel && <ScrollToEnd count={messages.length} />}
    </div>
  );
}

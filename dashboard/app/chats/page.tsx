// The Chats page: for each account its 5h window and its week, then the live chats grouped by account, both for the
// client filter (?client). Every row opens its chat; "Novo chat" opens one, on the filtered account first.
import { headers } from "next/headers";
import { ChevronRightIcon } from "lucide-react";
import Link from "next/link";
import { NewChat } from "@/components/chat-client";
import { agentOf, chatHref } from "@/components/chat-thread";
import { ClientChip, ClientPills } from "@/components/client-filter";
import { RowLink } from "@/components/row-link";
import { Bar, pct } from "@/components/usage-bars";
import type { T } from "@/components/work-order-row";
import { chatRepos } from "@/lib/accounts";
import { mayWrite } from "@/lib/auth";
import { accountBars, contextLevel, filterBars, filterChats, groupChats, usageLevel, type AccountBar } from "@/lib/chat-view";
import { listChats, type Chat } from "@/lib/chats";
import type { Fmt } from "@/lib/i18n";
import { getI18n } from "@/lib/i18n/server";
import { clientHref, href, readQuery, type SearchParams } from "@/lib/query";
import { readLimits } from "@/lib/usage-limits";
import { cn } from "@/lib/utils";

const DOT: Record<Chat["status"], string> = { waiting: "bg-warning", working: "bg-auto", idle: "bg-[#D4D4D4]" };
const WARN = "text-[#B45309]";

// "Lead · ACM-398 · running the tests"; a chat opened from this page has no work order. The date has its own column.
function secondLine(c: Chat, t: T) {
  const workOrder = c.role === "chat" || !c.ticket ? t("chats.noWorkOrder") : c.ticket;
  return [c.role ? agentOf(c, t) : null, workOrder, c.statusText || t(`chats.status.${c.status}`)].filter(Boolean).join(" · ");
}

function ChatRow({ c, to, t, fmt, now }: { c: Chat; to: string; t: T; fmt: Fmt; now: Date }) {
  const idle = c.status === "idle";
  const context = c.context === null ? "—" : pct(c.context);
  return (
    <RowLink href={to} className="flex items-center border-t py-3 md:h-14 md:py-0">
      <div className="flex min-w-0 flex-1 items-start gap-3 md:items-center md:pr-4">
        <span className={cn("mt-1.5 size-2 shrink-0 rounded-full md:mt-0", DOT[c.status])} />
        <div className="flex min-w-0 flex-1 flex-col gap-1 md:gap-0.5">
          <Link
            href={to}
            prefetch={false}
            className={cn("text-[15px] leading-5 font-medium break-words md:truncate md:text-sm", idle ? "text-muted-foreground" : "text-foreground")}
          >
            {c.title}
          </Link>
          <span className={cn("text-[13px] leading-[18px] md:truncate md:text-xs md:leading-4", c.status === "waiting" ? WARN : "text-muted-foreground")}>
            {secondLine(c, t)}
          </span>
          <span className="truncate font-mono text-xs leading-4 text-muted-foreground md:hidden">
            {[c.account, t("chats.contextOf", { pct: context })].filter(Boolean).join(" · ")}
          </span>
        </div>
      </div>
      <span className="hidden w-[150px] shrink-0 items-center gap-2 md:flex">
        <Bar value={c.context} level={contextLevel(c.context)} muted={idle} className="w-[72px]" />
        <span className={cn("font-mono text-xs leading-4", idle ? "text-muted-foreground" : "text-neutral-700")}>{context}</span>
      </span>
      <span className={cn("hidden w-[90px] shrink-0 text-right font-mono text-[13px] leading-4 md:block", idle ? "text-muted-foreground" : "text-neutral-700")}>
        {fmt.tokens(c.tokensToday)}
      </span>
      {/* Below md at the right of the title line; from md the last column. */}
      <time
        dateTime={c.lastAt?.toISOString()}
        title={c.lastAt ? fmt.exact(c.lastAt) : undefined}
        className="mt-0.5 shrink-0 self-start pl-3 text-xs leading-4 whitespace-nowrap text-muted-foreground md:mt-0 md:w-24 md:self-auto md:text-right"
      >
        {fmt.ago(c.lastAt, now)}
      </time>
    </RowLink>
  );
}

// The 5h window as "82% · 48 min"; "—" when unknown.
const fiveHourText = (b: AccountBar, fmt: Fmt, now: Date) =>
  b.fiveHour === null ? "—" : b.fiveHourResetsAt ? `${pct(b.fiveHour)} · ${fmt.until(b.fiveHourResetsAt, now)}` : pct(b.fiveHour);

export default async function ChatsPage({ searchParams }: { searchParams: Promise<SearchParams> }) {
  const query = readQuery(await searchParams);
  const [{ t, fmt }, all, limits, repos, h] = await Promise.all([getI18n(), listChats(), readLimits(), chatRepos(), headers()]);
  const owner = mayWrite(Object.fromEntries(h));
  const now = new Date();
  const every = accountBars(limits);
  const bars = filterBars(every, query.client);
  const chats = filterChats(all, query.client);
  const groups = groupChats(chats, bars.map((b) => b.account));
  const count = (account: string) => groups.find((g) => g.account === account)?.chats.length ?? 0;

  return (
    <>
      <div className="flex flex-col gap-3">
        <div className="flex items-center justify-between gap-3">
          <div className="flex min-w-0 items-center gap-3.5">
            <h1 className="text-[28px] leading-[34px] font-semibold tracking-[-0.02em] md:text-[30px] md:leading-9">{t("nav.chats")}</h1>
            <ClientChip client={query.client} clearHref={clientHref("/chats", query, "all")} t={t} />
          </div>
          <NewChat
            key={query.client ?? "none"}
            accounts={every.map((b) => b.account)}
            account={bars.length === 1 ? bars[0].account : undefined}
            repos={repos}
            canEdit={owner}
          />
        </div>
        <ClientPills path="/chats" query={query} t={t} />
      </div>

      {/* From lg: a column per account (artboard 3); below: a row per account (artboard 7). */}
      <div className="hidden gap-8 empty:hidden lg:flex">
        {bars.map((b) => {
          const warn = usageLevel(b.fiveHour) !== "ok";
          const n = count(b.account);
          return (
            <div
              key={b.account}
              title={b.stale ? t("usage.stale") : undefined}
              className={cn(
                "flex min-w-0 flex-1 basis-0 flex-col gap-3 border-l-2 pl-3.5",
                warn ? "border-warning" : "border-border",
                b.stale && "opacity-60",
                query.client !== "all" && "max-w-[360px]", // one filtered account: the column of artboard 9
              )}
            >
              <div className="flex items-baseline justify-between gap-2">
                <span className="truncate font-mono text-sm leading-5 font-medium">{b.account}</span>
                <span className="shrink-0 text-xs leading-4 text-muted-foreground">{t(n === 1 ? "chats.count.one" : "chats.count.other", { n })}</span>
              </div>
              <div className="flex min-w-0 items-baseline gap-2">
                <span className="text-[30px] leading-9 font-semibold tracking-[-0.02em]">{b.fiveHour === null ? "—" : pct(b.fiveHour)}</span>
                <span className={cn("min-w-0 text-[13px] leading-4", warn ? WARN : "text-muted-foreground")}>
                  {b.fiveHour === null
                    ? t("usage.noData")
                    : [t("chats.fiveHourOf"), b.fiveHourResetsAt && t("chats.resetsIn", { left: fmt.until(b.fiveHourResetsAt, now) })].filter(Boolean).join(" · ")}
                </span>
              </div>
              <div className="flex items-center gap-2.5">
                <span className="w-[52px] shrink-0 text-xs leading-4 text-muted-foreground">{t("chats.week")}</span>
                <Bar value={b.week} level={b.level} className="flex-1 basis-0" />
                <span className="w-[34px] shrink-0 text-right font-mono text-xs leading-4 text-neutral-700">{b.week === null ? "—" : pct(b.week)}</span>
              </div>
            </div>
          );
        })}
      </div>
      <div className="flex flex-col empty:hidden lg:hidden">
        {bars.map((b) => {
          const level = usageLevel(b.fiveHour);
          return (
            <div key={b.account} className={cn("flex h-12 items-center gap-3 border-t last:border-b", b.stale && "opacity-60")}>
              <span className="w-[104px] shrink-0 truncate font-mono text-[13px] leading-4">{b.account}</span>
              <Bar value={b.fiveHour} level={level} className="flex-1 basis-0" />
              <span className={cn("w-[104px] shrink-0 text-right text-xs leading-4", level === "ok" ? "text-neutral-700" : WARN)}>{fiveHourText(b, fmt, now)}</span>
            </div>
          );
        })}
      </div>

      {chats.length ? (
        <div className="flex flex-col gap-[18px] md:gap-6">
          <div className="hidden h-8 items-center text-xs leading-4 font-medium text-muted-foreground md:-mb-6 md:flex">
            <span className="flex-1">{t("chats.columns.chat")}</span>
            <span className="w-[150px] shrink-0">{t("chats.columns.context")}</span>
            <span className="w-[90px] shrink-0 text-right">{t("chats.columns.tokens")}</span>
            <span className="w-24 shrink-0 text-right">{t("chats.columns.updated")}</span>
          </div>
          {groups
            .filter((g) => g.chats.length)
            .map((g) => (
              <details key={g.account ?? "none"} open className="group flex min-w-0 flex-col [&>*:last-child]:border-b">
                <summary className="flex cursor-pointer list-none items-center gap-2 pb-2.5 md:pt-4 md:pb-2 [&::-webkit-details-marker]:hidden">
                  <ChevronRightIcon className="size-3.5 shrink-0 text-muted-foreground transition-transform group-open:rotate-90" />
                  <h2 className="text-[13px] leading-4 font-semibold md:text-sm md:leading-5">
                    {g.account ?? t("chats.noAccount")} <span className="font-normal text-muted-foreground">· {g.chats.length}</span>
                  </h2>
                </summary>
                {g.chats.map((c) => (
                  <ChatRow key={c.id} c={c} to={href(chatHref(c.id), query)} t={t} fmt={fmt} now={now} />
                ))}
              </details>
            ))}
        </div>
      ) : (
        <p className="text-sm text-muted-foreground">
          {query.client === "all" ? t("chats.empty") : t("chats.emptyClient", { client: query.client ?? t("nav.noClient") })}
        </p>
      )}
    </>
  );
}

// One work order: breadcrumb, title and status, then the tabs (?tab): goal.md, plan.md, the Paper draft (a link out),
// for a project its tickets, and its chats. A child without its own goal and plan shows its parent's. From xl, a
// document tab has the chat panel on the right; below xl its composer stays at the bottom. Selecting text in the
// document or in a chat message quotes it to the chat (?chat picks one when the work order has several). Above the
// tabs: what the user can do (approve the plan, stop its veto window, pause or resume a parent) and the open asks
// ("Precisa de você"). On the phone the approve button sits under the composer.
import { PauseIcon } from "lucide-react";
import { headers } from "next/headers";
import Link from "next/link";
import { notFound } from "next/navigation";
import { CitationLayer, CitationProvider, Composer } from "@/components/chat-client";
import { agentOf, ChatThread } from "@/components/chat-thread";
import { MarkdownDoc } from "@/components/markdown-doc";
import { AsksBlock, ParentButton, PlanButtons, VetoLine } from "@/components/work-order-actions";
import { StatusPill, WorkOrderRow } from "@/components/work-order-row";
import { mayWrite } from "@/lib/auth";
import { accountBars, chatsOfWorkOrder } from "@/lib/chat-view";
import { getChat, listChats } from "@/lib/chats";
import { getI18n } from "@/lib/i18n/server";
import { sectionsOf } from "@/lib/markdown";
import { href, readQuery, readTab, workOrderHref, type SearchParams, type Tab } from "@/lib/query";
import { readLimits } from "@/lib/usage-limits";
import { cn } from "@/lib/utils";
import { askRole, getWorkOrder, type WorkOrder } from "@/lib/work-orders";

const ticketsOf = (w: WorkOrder): string[] => [w.ticket, ...w.children.flatMap(ticketsOf)];
// A "## Score" bullet, "<criterion> <points>: <text>"; a line of another shape is all text.
const scoreLine = (l: string) => {
  const m = /^([\w-]+)\s+(\d+):\s*(.*)$/.exec(l);
  return m ? { key: `${m[1]} · ${m[2]}`, text: m[3] } : { key: null, text: l };
};

export default async function WorkOrderPage({ params, searchParams }: { params: Promise<{ ticket: string }>; searchParams: Promise<SearchParams> }) {
  const [{ ticket: raw }, sp] = await Promise.all([params, searchParams]);
  const query = readQuery(sp);
  let id: string;
  try {
    id = decodeURIComponent(raw);
  } catch {
    notFound();
  }
  const [{ t, fmt }, d, all, limits, h] = await Promise.all([getI18n(), getWorkOrder(id), listChats(), readLimits(), headers()]);
  if (!d) notFound();
  const owner = mayWrite(Object.fromEntries(h));
  const w = d.workOrder;
  const project = w.kind === "project";
  const tab = readTab(query.get("tab"), { project, hasPlan: !!d.plan, hasGoal: !!d.goal });
  const chats = chatsOfWorkOrder(all, ticketsOf(w));
  const picked = chats.find((c) => c.id === query.get("chat")) ?? chats[0];
  const open = picked ? await getChat(picked.id) : null;
  const bar = open ? (accountBars(limits).find((b) => b.account === open.chat.account) ?? null) : null;
  const tabHref = (to: Tab, chat = query.get("chat")) => href(workOrderHref(w.id), query, { tab: to, chat });
  const tabClass = (on: boolean) =>
    cn("-mb-px shrink-0 border-b-2 border-transparent pb-2.5 text-sm leading-5 whitespace-nowrap text-muted-foreground hover:text-foreground", on && "border-foreground font-medium text-foreground");
  const docTab = tab === "goal" || tab === "plan";
  const phoneBar = (docTab && !!open) || d.approvable;
  const veto = d.veto && (d.veto.until ? t("workOrders.actions.vetoIn", { time: fmt.until(d.veto.until) }) : t("workOrders.actions.vetoSoon"));
  const score = d.score && <span className="font-mono">{t("workOrders.actions.score", { value: d.score.value })}</span>;
  const doc = tab === "goal" ? d.goal : d.plan;
  const file = tab === "goal" ? "goal.md" : "plan.md";
  const crumbs = [
    { label: t("nav.workOrders"), to: href("/work-orders", query) },
    { label: w.client ?? t("nav.noClient"), to: href("/work-orders", query, { client: w.client ?? "none" }) },
    ...(d.parent ? [{ label: d.parent.id, to: href(workOrderHref(d.parent.id), query) }] : []),
  ];
  const noChat = <p className="text-sm leading-5 text-muted-foreground">{t("workOrders.detail.noChat")}</p>;
  // With several chats, a switcher above the open one.
  const switcher = chats.length > 1 && (
    <nav className="flex flex-wrap gap-1.5">
      {chats.map((c) => (
        <Link
          key={c.id}
          href={tabHref(tab, c.id)}
          prefetch={false}
          aria-current={c.id === open?.chat.id ? "true" : undefined}
          className={cn(
            "flex h-7 max-w-full items-center rounded-full border px-2.5 text-xs leading-4 whitespace-nowrap text-neutral-700 hover:bg-muted",
            c.id === open?.chat.id && "border-primary bg-primary font-medium text-primary-foreground hover:bg-primary",
          )}
        >
          <span className="truncate">
            {agentOf(c, t)} · {c.ticket ?? c.title}
          </span>
        </Link>
      ))}
    </nav>
  );
  const thread = (panel: boolean) =>
    open && <ChatThread chat={open.chat} messages={open.messages} bar={bar} t={t} fmt={fmt} panel={panel} head={switcher} />;

  return (
    <CitationProvider key={open?.chat.id ?? "none"} chat={open ? { id: open.chat.id, agent: agentOf(open.chat, t) } : null} canEdit={owner}>
      <div className="flex w-full min-w-0 items-start">
        <div className="flex w-full max-w-[692px] min-w-0 flex-1 flex-col gap-5">
          <div className="flex flex-col gap-2 md:gap-3.5">
            <nav className="flex min-w-0 flex-wrap items-center gap-x-1.5 text-[13px] leading-4 text-muted-foreground">
              <span className="md:hidden">‹</span>
              {crumbs.map((c) => (
                <span key={c.label} className="flex items-center gap-x-1.5">
                  <Link href={c.to} prefetch={false} className="hover:text-foreground">
                    {c.label}
                  </Link>
                  <span className="md:hidden">·</span>
                  <span className="hidden md:inline">/</span>
                </span>
              ))}
              <span className="font-mono">{w.ticket}</span>
            </nav>
            <div className="flex flex-col gap-2 md:flex-row md:flex-wrap md:items-center md:gap-x-3">
              <h1 className="text-2xl leading-[30px] font-semibold tracking-[-0.02em] break-words">{w.title ?? w.ticket}</h1>
              {/* Relative on the phone: the score's lines open across the whole row. */}
              <div className="relative flex flex-wrap items-center gap-2.5 md:static">
                <StatusPill status={w.status} t={t} />
                {d.paused && (
                  <span className="inline-flex h-[22px] shrink-0 items-center gap-1 rounded-full border border-warning/50 bg-warning/10 px-2 text-xs leading-4 font-medium text-amber-800">
                    <PauseIcon className="size-3" />
                    {t("workOrders.actions.paused")}
                  </span>
                )}
                {d.score &&
                  (d.score.lines.length ? (
                    // The five lines of the score open under it.
                    <details className="md:relative">
                      <summary className="flex h-[22px] cursor-pointer list-none items-center rounded-full border px-2 text-xs leading-4 text-neutral-700 hover:bg-muted [&::-webkit-details-marker]:hidden">
                        {score}
                      </summary>
                      <ul className="absolute top-full right-0 left-0 z-20 mt-1.5 flex flex-col gap-2 rounded-lg border bg-background p-3 shadow-md md:right-auto md:w-[380px]">
                        {d.score.lines.map(scoreLine).map((l, i) => (
                          <li key={i} className="flex flex-col gap-0.5 text-[13px] leading-[18px] [overflow-wrap:anywhere]">
                            {l.key && <span className="font-mono text-xs leading-4 text-muted-foreground">{l.key}</span>}
                            {l.text}
                          </li>
                        ))}
                      </ul>
                    </details>
                  ) : (
                    <span className="flex h-[22px] items-center rounded-full border px-2 text-xs leading-4 text-neutral-700">{score}</span>
                  ))}
                {w.client && <span className="font-mono text-xs leading-4 text-muted-foreground md:hidden">{w.client}</span>}
              </div>
              {(d.approvable || d.pausable || d.paused) && (
                <div className="flex flex-wrap items-start gap-2 md:ml-auto">
                  {d.approvable && (
                    <div className="hidden md:block">
                      <PlanButtons id={w.id} canEdit={owner} />
                    </div>
                  )}
                  {(d.pausable || d.paused) && <ParentButton id={w.id} paused={d.paused} canEdit={owner} />}
                </div>
              )}
            </div>
            {veto && <VetoLine id={w.id} label={veto} canEdit={owner} />}
            <AsksBlock id={w.id} asks={d.asks} agent={t(`chats.role.${askRole(d.rawStatus)}`)} canEdit={owner} />
            <nav className="mt-2 flex items-end gap-[18px] overflow-x-auto border-b md:mt-0 md:gap-[22px]">
              <Link href={tabHref("goal")} prefetch={false} className={cn(tabClass(tab === "goal"), "font-mono text-[13px]")}>
                goal.md
              </Link>
              <Link href={tabHref("plan")} prefetch={false} className={cn(tabClass(tab === "plan"), "font-mono text-[13px]")}>
                plan.md
              </Link>
              {d.paperUrl && (
                <a href={d.paperUrl} target="_blank" rel="noreferrer" className={tabClass(false)}>
                  <span className="md:hidden">{t("workOrders.detail.paperShort")}</span>
                  <span className="hidden md:inline">{t("workOrders.detail.paper")}</span>
                </a>
              )}
              {project && (
                <Link href={tabHref("tickets")} prefetch={false} className={tabClass(tab === "tickets")}>
                  {t("workOrders.detail.tickets")} {w.children.length}
                </Link>
              )}
              <Link href={tabHref("chat")} prefetch={false} className={tabClass(tab === "chat")}>
                <span className="md:hidden">{t("workOrders.detail.chat")}</span>
                <span className="hidden md:inline">
                  {t("workOrders.detail.chats")} {chats.length}
                </span>
              </Link>
            </nav>
          </div>
          {tab === "tickets" ? (
            w.children.length ? (
              <div className="flex flex-col [&>*:first-child]:border-t-0">
                {w.children.map((c) => (
                  <WorkOrderRow key={c.id} w={c} t={t} fmt={fmt} hint={false} query={query} />
                ))}
              </div>
            ) : (
              <p className="text-sm text-muted-foreground">{t("workOrders.detail.noTickets")}</p>
            )
          ) : tab === "chat" ? (
            (thread(false) ?? noChat)
          ) : doc ? (
            <MarkdownDoc name={file} doc={doc} />
          ) : (
            <p className="text-sm text-muted-foreground">{t("workOrders.detail.noDoc", { file })}</p>
          )}
          {phoneBar && (
            <div className={cn("sticky bottom-16 z-[5] flex flex-col gap-2.5 bg-background pt-1 pb-3 md:bottom-0 md:pb-6 xl:hidden", !(docTab && open) && "md:hidden")}>
              {docTab && open && <Composer />}
              {d.approvable && (
                <div className="md:hidden">
                  <PlanButtons id={w.id} phone canEdit={owner} />
                </div>
              )}
            </div>
          )}
        </div>
        {docTab && (
          <aside className="sticky top-0 -mt-7 -mr-10 -mb-10 ml-10 hidden h-svh w-[420px] shrink-0 flex-col border-l bg-background xl:flex">
            {thread(true) || <div className="p-5">{noChat}</div>}
          </aside>
        )}
      </div>
      <CitationLayer sections={docTab && doc ? sectionsOf(doc.markdown).map(({ slug, title }) => ({ slug, title })) : []} />
    </CitationProvider>
  );
}

// One task (RF11, RF12; AC10, AC12): breadcrumb and its one ticket action (Pausar, Parar, Retomar, Planejar só este
// ticket), title and what the user can do (approve the plan, Planejar an unplanned task), the tracker link, its board,
// account and repo, the line of its plan (its label, and links to goal.md and plan.md), its board column and the five jidoka stages, then the
// work order page's tabs
// (?tab): goal.md, plan.md, the Paper draft and the PR (links out), and its chats. From xl a document tab has the chat
// panel on the right; below xl its composer stays at the bottom. Selecting text in the document or in a chat message
// quotes it to the chat (?chat picks one when the task has several). An old work order link lands here.
import { headers } from "next/headers";
import Link from "next/link";
import { notFound } from "next/navigation";
import { CitationLayer, CitationProvider, Composer } from "@/components/chat-client";
import { agentOf, ChatThread } from "@/components/chat-thread";
import { MarkdownDoc } from "@/components/markdown-doc";
import { PlanTask } from "@/components/plan-task";
import { JidokaChips, PlanChip, SourceBadge, StatusIcon, StepDone, trackerName } from "@/components/task-bits";
import { AsksBlock, PlanButtons, TicketAction, VetoLine } from "@/components/work-order-actions";
import { mayWrite } from "@/lib/auth";
import { listBoards } from "@/lib/boards";
import { accountBars, chatsOfWorkOrder } from "@/lib/chat-view";
import { getChat, listChats } from "@/lib/chats";
import { getI18n } from "@/lib/i18n/server";
import { sectionsOf } from "@/lib/markdown";
import { href, readQuery, readTab, taskHref, type SearchParams, type Tab } from "@/lib/query";
import { STAGES } from "@/lib/stage";
import { canPlan, rowAction } from "@/lib/task-view";
import { askRole, getTask, planLabelText } from "@/lib/tasks";
import { readLimits } from "@/lib/usage-limits";
import { cn } from "@/lib/utils";

// A "## Score" bullet, "<criterion> <points>: <text>"; a line of another shape is all text.
const scoreLine = (l: string) => {
  const m = /^([\w-]+)\s+(\d+):\s*(.*)$/.exec(l);
  return m ? { key: `${m[1]} · ${m[2]}`, text: m[3] } : { key: null, text: l };
};

export default async function TaskPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<SearchParams> }) {
  const [{ id: raw }, sp] = await Promise.all([params, searchParams]);
  const query = readQuery(sp);
  let id: string;
  try {
    id = decodeURIComponent(raw);
  } catch {
    notFound();
  }
  const [{ t, fmt }, hit, all, limits, boards, h] = await Promise.all([getI18n(), getTask(id), listChats(), readLimits(), listBoards(), headers()]);
  if (!hit) notFound();
  const owner = mayWrite(Object.fromEntries(h));
  const { task, detail: d } = hit;
  const w = d?.workOrder ?? null;
  const tab = readTab(query.get("tab"), { hasPlan: !!d?.plan, hasGoal: !!d?.goal });
  const chats = chatsOfWorkOrder(all, [...new Set([task.id, ...(w ? [w.ticket] : [])])]);
  const stuck = chats.find((c) => c.blocked); // a session of this task at a Claude Code dialog
  const picked = chats.find((c) => c.id === query.get("chat")) ?? chats[0];
  const open = picked ? await getChat(picked.id) : null;
  const bar = open ? (accountBars(limits).find((b) => b.account === open.chat.account) ?? null) : null;
  const tabHref = (to: Tab, chat = query.get("chat")) => href(taskHref(task.id), query, { tab: to, chat });
  const tabClass = (on: boolean) =>
    cn("-mb-px shrink-0 border-b-2 border-transparent pb-2.5 text-sm leading-5 whitespace-nowrap text-muted-foreground hover:text-foreground", on && "border-foreground font-medium text-foreground");
  const docTab = !!d && (tab === "goal" || tab === "plan");
  const phoneBar = (docTab && !!open) || !!d?.approvable;
  const veto = d?.veto && (d.veto.until ? t("workOrders.actions.vetoIn", { time: fmt.until(d.veto.until) }) : t("workOrders.actions.vetoSoon"));
  const score = d?.score && <span className="font-mono">{t("workOrders.actions.score", { value: d.score.value })}</span>;
  const doc = tab === "goal" ? d?.goal : d?.plan;
  const file = tab === "goal" ? "goal.md" : "plan.md";
  const board = boards.find((b) => b.id === task.board);
  const tracker = task.source?.split(":")[0] ?? (task.url?.includes("shortcut.com") ? "shortcut" : task.url ? "linear" : null);
  const pr = task.second.kind === "work_order" ? task.second.pr : null;
  const repo = w?.repo?.split("/").at(-1) ?? null;
  const noChat = <p className="text-sm leading-5 text-muted-foreground">{t("workOrders.detail.noChat")}</p>;
  const crumbs = [
    { label: t("nav.tasks"), to: href("/tasks", query) },
    ...(board ? [{ label: board.name, to: href("/tasks", { days: query.days, board: board.id }) }] : []),
  ];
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
  const thread = (panel: boolean) => open && <ChatThread chat={open.chat} messages={open.messages} bar={bar} t={t} fmt={fmt} panel={panel} head={switcher} />;
  const act = rowAction(task);
  // The line of its plan: the plan record's title (or its own plan, or none yet), and its goal.md and plan.md.
  const l = planLabelText(task.planLabel);
  const planLine = (
    <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1 text-[13px] leading-5 text-muted-foreground">
      <span>{t("tasks.detail.plan")}</span>
      <PlanChip tone={l.tone} className="h-6">
        {t(l.key, { plan: l.plan ?? "" })}
      </PlanChip>
      {d?.goal && (
        <>
          ·
          <Link href={tabHref("goal")} prefetch={false} className="text-foreground underline underline-offset-2">
            {t("tasks.detail.openGoal")}
          </Link>
        </>
      )}
      {d?.plan && (
        <>
          ·
          <Link href={tabHref("plan")} prefetch={false} className="text-foreground underline underline-offset-2">
            {t("tasks.detail.openPlan")}
          </Link>
        </>
      )}
    </div>
  );

  return (
    <CitationProvider key={open?.chat.id ?? "none"} chat={open ? { id: open.chat.id, agent: agentOf(open.chat, t) } : null} canEdit={owner}>
      <div className="flex w-full min-w-0 items-start">
        <div className="flex w-full max-w-[712px] min-w-0 flex-1 flex-col gap-5 2xl:max-w-[960px]">
          <div className="flex flex-col gap-2.5">
            <div className="flex min-w-0 flex-wrap items-center justify-between gap-x-3 gap-y-2">
              <nav className="flex min-w-0 flex-wrap items-center gap-x-1.5 text-sm leading-5 text-muted-foreground">
                {crumbs.map((c) => (
                  <span key={c.label} className="flex items-center gap-x-1.5">
                    <Link href={c.to} prefetch={false} className="hover:text-foreground">
                      {c.label}
                    </Link>
                    /
                  </span>
                ))}
                <span className="font-mono text-[13px]">{task.id}</span>
              </nav>
              {act && w && <TicketAction id={w.id} action={act} pr={!!pr} canEdit={owner} />}
            </div>
            <div className="flex flex-col gap-2 md:flex-row md:flex-wrap md:items-center md:gap-x-3">
              <h1 className="text-2xl leading-[30px] font-semibold tracking-[-0.02em] break-words md:text-[26px] md:leading-8">{task.title}</h1>
              {/* Relative on the phone: the score's lines open across the whole row. */}
              {d?.score && (
                <div className="relative flex flex-wrap items-center gap-2.5 md:static">
                  {d.score.lines.length ? (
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
                  )}
                </div>
              )}
              {(d?.approvable || canPlan(task)) && (
                <div className="flex flex-wrap items-start gap-2 md:ml-auto">
                  {d?.approvable && (
                    <div className="hidden md:block">
                      <PlanButtons id={d.workOrder.id} canEdit={owner} />
                    </div>
                  )}
                  {canPlan(task) && <PlanTask id={task.id} canEdit={owner} />}
                </div>
              )}
            </div>
            <div className="flex min-w-0 flex-wrap items-center gap-x-3.5 gap-y-1 text-[13px] leading-4 text-muted-foreground">
              {task.url && (
                <a href={task.url} target="_blank" rel="noreferrer" className="flex items-center gap-1.5 text-foreground underline underline-offset-2">
                  {tracker && <SourceBadge tracker={tracker} />}
                  {t("tasks.detail.open", { id: task.id, tracker: trackerName(tracker ?? "") })} ↗
                </a>
              )}
              {task.url && <span aria-hidden className="h-3.5 w-px bg-border" />}
              {board && (
                <span>
                  {t("tasks.detail.board")} <span className="text-foreground">{board.name}</span>
                </span>
              )}
              {task.account && (
                <span>
                  {t("tasks.detail.account")} <span className="font-mono text-xs text-foreground">{task.account}</span>
                </span>
              )}
              {repo && (
                <span>
                  {t("tasks.detail.repo")} <span className="font-mono text-xs text-foreground">{repo}</span>
                </span>
              )}
            </div>
            {planLine}
          </div>
          {/* The ticket's column on its board, then the five stages of jidoka's own work on it. */}
          <div className="flex min-w-0 flex-col gap-3 rounded-lg border px-4 py-3.5">
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5 text-[13px] leading-4">
              <span className="text-muted-foreground">{t("tasks.columns.board")}</span>
              <span className="flex items-center gap-1.5 font-semibold">
                <StatusIcon status={task.status} />
                {task.column?.name ?? t(`tasks.status.${task.status}`)}
              </span>
              <span className="text-muted-foreground">·</span>
              <span className="font-medium text-auto">{t("stage.label")}</span>
              <JidokaChips jidoka={task.jidoka} text={t} />
            </div>
            <ol className="flex min-w-0 items-start overflow-x-auto">
              {STAGES.map((stage, i, steps) => {
                const at = task.jidoka?.end === "delivered" ? steps.length : task.jidoka?.stage ? steps.indexOf(task.jidoka.stage) : -1;
                const state = i < at ? "done" : i === at ? "current" : "todo";
                return (
                  <li key={stage} className={cn("flex min-w-[96px] flex-col gap-1.5", i < steps.length - 1 ? "grow basis-0" : "w-24 shrink-0")}>
                    <span className="flex items-center">
                      {state === "done" ? <StepDone /> : <StatusIcon status="in_progress" mute={state === "todo"} />}
                      {i < steps.length - 1 && <span className={cn("h-0.5 grow", state === "done" ? "bg-primary" : "bg-border")} />}
                    </span>
                    <span className={cn("text-[13px] leading-4", state === "done" ? "font-medium" : state === "current" ? "font-semibold text-auto" : "text-muted-foreground")}>{t(`stage.${stage}`)}</span>
                    <span className={cn("text-xs leading-4 text-muted-foreground", state === "current" && (task.need || stuck) && "font-medium text-[#B45309]")}>
                      {state === "current" ? [fmt.ago(task.updatedAt), (task.need || stuck) && t("tasks.timeline.waits")].filter(Boolean).join(" · ") : null}
                    </span>
                  </li>
                );
              })}
            </ol>
          </div>
          {stuck && (
            <section aria-labelledby="blocked" className="flex min-w-0 flex-col gap-1 border-l-2 border-destructive bg-destructive-muted/40 px-3.5 py-3 md:px-4">
              <h2 id="blocked" className="text-[13px] leading-4 font-semibold text-destructive">
                {t("workOrders.asks.title")}
              </h2>
              <p className="text-sm leading-5">
                {t("chats.blocked.text", { agent: agentOf(stuck, t) })} <code className="font-mono text-xs">{stuck.statusText ?? "?"}</code>
              </p>
              <p className="text-sm leading-5 text-muted-foreground">{t("chats.blocked.open", { tab: [stuck.space, stuck.title].filter(Boolean).join(" / ") })}</p>
            </section>
          )}
          {d ? (
            <>
              {veto && <VetoLine id={d.workOrder.id} label={veto} canEdit={owner} />}
              <AsksBlock id={d.workOrder.id} asks={d.asks} agent={t(`chats.role.${askRole(d.rawStatus)}`)} canEdit={owner} />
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
                {pr && (
                  <a href={pr.url} target="_blank" rel="noreferrer" className={tabClass(false)}>
                    {t("tasks.detail.pr", { number: pr.number })}
                  </a>
                )}
                <Link href={tabHref("chat")} prefetch={false} className={tabClass(tab === "chat")}>
                  <span className="md:hidden">{t("workOrders.detail.chat")}</span>
                  <span className="hidden md:inline">
                    {t("workOrders.detail.chats")} {chats.length}
                  </span>
                </Link>
              </nav>
              {tab === "chat" ? (
                (thread(false) ?? noChat)
              ) : doc ? (
                <MarkdownDoc name={file} doc={doc} />
              ) : (
                <p className="text-sm text-muted-foreground">{t("workOrders.detail.noDoc", { file })}</p>
              )}
            </>
          ) : (
            <p className="text-sm leading-5 text-muted-foreground">
              <StatusIcon status={task.status} className="mr-1.5 inline align-[-2px]" />
              {t("tasks.detail.unplanned")}
            </p>
          )}
          {phoneBar && d && (
            <div className={cn("sticky bottom-16 z-[5] flex flex-col gap-2.5 bg-background pt-1 pb-3 md:bottom-0 md:pb-6 xl:hidden", !(docTab && open) && "md:hidden")}>
              {docTab && open && <Composer />}
              {d.approvable && (
                <div className="md:hidden">
                  <PlanButtons id={d.workOrder.id} phone canEdit={owner} />
                </div>
              )}
            </div>
          )}
        </div>
        {docTab && (
          <aside className="sticky top-0 -mt-7 -mr-10 -mb-10 ml-10 hidden h-svh w-[420px] shrink-0 flex-col border-l bg-background xl:flex 2xl:min-w-[420px] 2xl:flex-1 2xl:shrink">
            {thread(true) || <div className="p-5">{noChat}</div>}
          </aside>
        )}
      </div>
      <CitationLayer sections={docTab && doc ? sectionsOf(doc.markdown).map(({ slug, title }) => ({ slug, title })) : []} />
    </CitationProvider>
  );
}

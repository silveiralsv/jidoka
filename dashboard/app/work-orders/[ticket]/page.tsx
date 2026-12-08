// One work order: breadcrumb, title and status, then the tabs (?tab): goal.md, plan.md, the Paper draft (a link out)
// and, for a project, its tickets. A child without its own goal and plan shows its parent's.
import Link from "next/link";
import { notFound } from "next/navigation";
import { MarkdownDoc } from "@/components/markdown-doc";
import { StatusPill, WorkOrderRow, workOrderHref } from "@/components/work-order-row";
import { getI18n } from "@/lib/i18n/server";
import { href, readQuery, type SearchParams } from "@/lib/query";
import { cn } from "@/lib/utils";
import { getWorkOrder } from "@/lib/work-orders";

const TABS = ["goal", "plan", "tickets"] as const;
type Tab = (typeof TABS)[number];

export default async function WorkOrderPage({ params, searchParams }: { params: Promise<{ ticket: string }>; searchParams: Promise<SearchParams> }) {
  const [{ ticket: raw }, sp] = await Promise.all([params, searchParams]);
  const query = readQuery(sp);
  let id: string;
  try {
    id = decodeURIComponent(raw);
  } catch {
    notFound();
  }
  const [{ t }, d] = await Promise.all([getI18n(), getWorkOrder(id)]);
  if (!d) notFound();
  const w = d.workOrder;
  const project = w.kind === "project";
  const asked = query.get("tab") as Tab;
  const tab: Tab = TABS.includes(asked) && (asked !== "tickets" || project) ? asked : d.plan || !d.goal ? "plan" : "goal";
  const tabHref = (to: Tab) => href(workOrderHref(w.id), query, { tab: to });
  const tabClass = (on: boolean) =>
    cn("-mb-px shrink-0 border-b-2 border-transparent pb-2.5 text-sm leading-5 whitespace-nowrap text-muted-foreground hover:text-foreground", on && "border-foreground font-medium text-foreground");
  const doc = tab === "goal" ? d.goal : d.plan;
  const file = tab === "goal" ? "goal.md" : "plan.md";
  const crumbs = [
    { label: t("nav.workOrders"), to: href("/work-orders", query) },
    { label: w.client ?? t("nav.noClient"), to: href("/work-orders", query, { client: w.client ?? "none" }) },
    ...(d.parent ? [{ label: d.parent.id, to: workOrderHref(d.parent.id) }] : []),
  ];

  return (
    <div className="flex w-full max-w-[692px] min-w-0 flex-col gap-5">
      <div className="flex flex-col gap-2 md:gap-3.5">
        <nav className="flex min-w-0 flex-wrap items-center gap-x-1.5 text-[13px] leading-4 text-muted-foreground">
          <span className="md:hidden">‹</span>
          {crumbs.map((c) => (
            <span key={c.to} className="flex items-center gap-x-1.5">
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
          <div className="flex items-center gap-2.5">
            <StatusPill status={w.status} t={t} />
            {w.client && <span className="font-mono text-xs leading-4 text-muted-foreground md:hidden">{w.client}</span>}
          </div>
        </div>
        <nav className="mt-2 flex items-end gap-[18px] border-b md:mt-0 md:gap-[22px]">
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
        </nav>
      </div>
      {tab === "tickets" ? (
        w.children.length ? (
          <div className="flex flex-col [&>*:first-child]:border-t-0">
            {w.children.map((c) => (
              <WorkOrderRow key={c.id} w={c} t={t} />
            ))}
          </div>
        ) : (
          <p className="text-sm text-muted-foreground">{t("workOrders.detail.noTickets")}</p>
        )
      ) : doc ? (
        <MarkdownDoc name={file} doc={doc} />
      ) : (
        <p className="text-sm text-muted-foreground">{t("workOrders.detail.noDoc", { file })}</p>
      )}
    </div>
  );
}

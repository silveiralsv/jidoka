// A work order's status pill and its row on the Work orders list and in a project's Tickets tab. The whole row opens
// the work order; the title is its link for the keyboard, and the PR link keeps its own target. A row that needs the
// user (needOf) has an amber bar and tint, the reason and a link to where the work order page does it ("Revisar plano",
// "Responder", "Ver bloqueio"): a column from md, the line under the title below md. A ready row that waits says why
// in its second line. Every row ends with its date ("há 12 min", the exact date on hover).
import Link from "next/link";
import { RowLink } from "@/components/row-link";
import type { Fmt, Vars } from "@/lib/i18n";
import { href as withQuery, workOrderHref } from "@/lib/query";
import type { Status } from "@/lib/status";
import { cn } from "@/lib/utils";
import { needOf, type WorkOrder } from "@/lib/work-orders";

export type T = (key: string, vars?: Vars) => string;

const PILL: Record<Status, string> = {
  planning: "bg-planning-muted text-planning-foreground",
  running: "bg-[#EFF4FF] text-auto",
  pr_open: "bg-[#E6F5F3] text-chart-2",
  blocked: "bg-destructive-muted text-destructive",
  planned: "bg-primary text-primary-foreground",
  todo: "border border-border text-neutral-700",
  done: "bg-[#ECFDF3] text-success",
};
// Planejando and Rodando are live: a dot with a halo.
const DOT: Partial<Record<Status, string>> = {
  planning: "bg-planning ring-3 ring-planning/18",
  running: "bg-auto ring-3 ring-auto/18",
  pr_open: "bg-chart-2",
  blocked: "bg-destructive",
};

// `row`: below md it is the label only (no fill, no border), as the phone list shows it.
export function StatusPill({ status, t, row = false }: { status: Status; t: T; row?: boolean }) {
  return (
    <span
      className={cn(
        "inline-flex h-[22px] shrink-0 items-center gap-1.5 rounded-full px-2 text-xs leading-4 font-medium whitespace-nowrap",
        PILL[status],
        row && "max-md:h-auto max-md:border-0 max-md:bg-transparent max-md:px-0",
        row && status === "planned" && "max-md:font-semibold max-md:text-foreground",
      )}
    >
      {DOT[status] && <span className={cn("size-1.5 shrink-0 rounded-full", DOT[status])} />}
      {t(`status.${status}`)}
    </span>
  );
}

// `hint`: the "Precisa de você" column of the list from md; the narrow Tickets tab leaves it out. `query`: the links keep
// its days and client.
export function WorkOrderRow({
  w,
  t,
  fmt,
  hint = true,
  query = { days: 14 },
}: {
  w: WorkOrder;
  t: T;
  fmt: Fmt;
  hint?: boolean;
  query?: { days: number; client?: string | null };
}) {
  const href = withQuery(workOrderHref(w.id), query);
  const p = w.progress;
  const kind = w.kind === "project" ? t("workOrders.project") : t("workOrders.ticket");
  const wait =
    w.waits &&
    (w.waits.reason === "dependency"
      ? t(`workOrders.waits.dependency.${w.waits.ids.length === 1 ? "one" : "other"}`, { ids: w.waits.ids.join(", ") })
      : t(`workOrders.waits.${w.waits.reason}`));
  const more = p ? (
    t("workOrders.ticketsOf", { done: p.done, total: p.total })
  ) : w.pr ? (
    <a href={w.pr} target="_blank" rel="noreferrer" className="underline-offset-2 hover:underline">
      {t("workOrders.pr", { n: w.pr.split("/").at(-1) ?? "" })}
    </a>
  ) : null;
  const second = (wait || more) && (
    <>
      {wait}
      {wait && more && " · "}
      {more}
    </>
  );
  // What the user does, on the work order page: the plan tab, the asks block, or the page.
  const need = needOf(w);
  const needBox = need && (
    <>
      <span className="min-w-0 text-[13px] leading-[18px] font-medium text-[#B45309] md:truncate md:text-xs md:leading-4">
        {need.reason === "answer" ? t(`workOrders.need.answer.${need.count === 1 ? "one" : "other"}`, { n: need.count }) : t(`workOrders.need.${need.reason}`)}
      </span>
      <Link
        href={need.reason === "approve" ? withQuery(workOrderHref(w.id), query, { tab: "plan" }) : need.reason === "answer" ? `${href}#needs-you` : href}
        prefetch={false}
        className="flex h-8 shrink-0 items-center rounded-sm border border-foreground bg-background px-3 text-[13px] leading-4 font-medium whitespace-nowrap text-foreground hover:bg-muted md:h-[30px]"
      >
        {t(`workOrders.needAction.${need.reason}`)}
      </Link>
    </>
  );

  // Below md: "status · id" and the date on one line, then the title, then the need or the second line. From md: one
  // line of columns.
  return (
    <RowLink href={href} className={cn("relative flex flex-col gap-1.5 border-t py-3 md:h-14 md:flex-row md:items-center md:gap-0 md:py-0 md:pr-2 md:pl-3", need && "isolate")}>
      {need && <span aria-hidden className="pointer-events-none absolute inset-y-0 -inset-x-5 -z-10 border-l-3 border-warning bg-warning/6 md:inset-x-0" />}
      <div className="flex min-w-0 items-center gap-1.5 md:contents">
        <div className="flex md:w-[116px] md:shrink-0">
          <StatusPill status={w.status} t={t} row />
        </div>
        <span className="min-w-0 truncate font-mono text-xs leading-4 text-muted-foreground md:w-[96px] md:shrink-0 md:pr-2 md:text-[13px]">
          <span className="md:hidden">· </span>
          {w.kind === "project" ? kind : w.ticket}
          {p && <span className="md:hidden"> · {`${p.done}/${p.total}`}</span>}
        </span>
        <time
          dateTime={w.updatedAt?.toISOString()}
          title={w.updatedAt ? fmt.exact(w.updatedAt) : undefined}
          className="ml-auto shrink-0 pl-2 text-xs leading-4 whitespace-nowrap text-muted-foreground md:order-last md:ml-0 md:w-20 md:text-right"
        >
          {fmt.ago(w.updatedAt)}
        </time>
      </div>
      <div className="flex min-w-0 flex-col gap-1.5 md:flex-1 md:gap-0.5 md:pr-4">
        <Link
          href={href}
          prefetch={false}
          className={cn("text-[15px] leading-5 font-medium break-words text-foreground md:truncate md:text-sm", w.status === "done" && "text-muted-foreground")}
        >
          {w.title ?? w.ticket}
        </Link>
        {second && <span className={cn("text-[13px] leading-[18px] text-muted-foreground md:truncate md:text-xs md:leading-4", need && "max-md:hidden")}>{second}</span>}
        {needBox && <div className="flex items-center justify-between gap-3 md:hidden">{needBox}</div>}
      </div>
      <div className="hidden w-[100px] shrink-0 items-center gap-2 text-xs leading-4 text-muted-foreground md:flex">
        {p ? (
          <>
            <span className="flex h-1 w-16 shrink-0 rounded-[2px] bg-border">
              <span className="h-1 rounded-[2px] bg-auto" style={{ width: `${p.total ? Math.round((p.done / p.total) * 100) : 0}%` }} />
            </span>
            <span className="font-mono">
              {p.done}/{p.total}
            </span>
          </>
        ) : (
          kind
        )}
      </div>
      {hint && <div className="hidden w-[280px] shrink-0 items-center justify-between gap-3 pr-4 md:flex">{needBox}</div>}
    </RowLink>
  );
}

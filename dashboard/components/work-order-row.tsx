// A work order's status pill and its row on the Work orders list and in a project's Tickets tab. The whole row opens
// the work order; the title is its link for the keyboard, and the PR link keeps its own target. A row that waits for the
// user says so in its second line and, on the list from md, with a hint at the right ("Revisar plano", "Responder")
// that is one more link to the work order: the action itself is on the work order page.
import Link from "next/link";
import { RowLink } from "@/components/row-link";
import type { Vars } from "@/lib/i18n";
import { href as withQuery } from "@/lib/query";
import type { Status } from "@/lib/status";
import { cn } from "@/lib/utils";
import type { WorkOrder } from "@/lib/work-orders";

export type T = (key: string, vars?: Vars) => string;

const PILL: Record<Status, string> = {
  running: "bg-[#EFF4FF] text-auto",
  pr_open: "bg-[#E6F5F3] text-chart-2",
  blocked: "bg-destructive-muted text-destructive",
  planned: "bg-primary text-primary-foreground",
  todo: "border border-border text-neutral-700",
  done: "bg-[#ECFDF3] text-success",
};
const DOT: Partial<Record<Status, string>> = { running: "bg-auto", pr_open: "bg-chart-2", blocked: "bg-destructive" };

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

export const workOrderHref = (id: string) => `/work-orders/${encodeURIComponent(id)}`;

// `hint`: the right column of the list; the narrow Tickets tab leaves it out. `query`: the link keeps its days and client.
export function WorkOrderRow({ w, t, hint = true, query = { days: 14 } }: { w: WorkOrder; t: T; hint?: boolean; query?: { days: number; client?: string | null } }) {
  const href = withQuery(workOrderHref(w.id), query);
  const p = w.progress;
  const kind = w.kind === "project" ? t("workOrders.project") : t("workOrders.ticket");
  const needs = [
    w.waitsApproval && t("workOrders.row.waitsApproval"),
    w.asks > 0 && t(`workOrders.row.asks.${w.asks === 1 ? "one" : "other"}`, { n: w.asks }),
  ].filter(Boolean);
  const more = p ? (
    t("workOrders.ticketsOf", { done: p.done, total: p.total })
  ) : w.pr ? (
    <a href={w.pr} target="_blank" rel="noreferrer" className="underline-offset-2 hover:underline">
      {t("workOrders.pr", { n: w.pr.split("/").at(-1) ?? "" })}
    </a>
  ) : null;
  const second = (needs.length > 0 || more) && (
    <>
      {needs.join(" · ")}
      {needs.length > 0 && more && " · "}
      {more}
    </>
  );
  const action = w.waitsApproval ? "review" : w.asks > 0 ? "answer" : null;

  // Below md: status and "id · kind" on one line, then the title and the second line. From md: one line of columns.
  return (
    <RowLink href={href} className="flex flex-col gap-1.5 border-t py-3 md:h-14 md:flex-row md:items-center md:gap-0 md:py-0">
      <div className="flex items-center justify-between gap-3 md:contents">
        <div className="flex md:w-[116px] md:shrink-0">
          <StatusPill status={w.status} t={t} row />
        </div>
        <span className="min-w-0 truncate font-mono text-xs leading-4 text-muted-foreground md:w-[96px] md:shrink-0 md:pr-2 md:text-[13px]">
          {w.kind === "project" ? kind : w.ticket}
          <span className="md:hidden"> · {p ? `${p.done}/${p.total}` : kind}</span>
        </span>
      </div>
      <div className="flex min-w-0 flex-col gap-1.5 md:flex-1 md:gap-0.5 md:pr-4">
        <Link
          href={href}
          prefetch={false}
          className={cn("text-[15px] leading-5 font-medium text-foreground md:truncate md:text-sm", w.status === "done" && "text-muted-foreground")}
        >
          {w.title ?? w.ticket}
        </Link>
        {second && <span className="text-[13px] leading-[18px] text-muted-foreground md:truncate md:text-xs md:leading-4">{second}</span>}
      </div>
      <div className="hidden w-[150px] shrink-0 items-center gap-2 text-xs leading-4 text-muted-foreground md:flex">
        {p ? (
          <>
            <span className="flex h-1 w-[84px] shrink-0 rounded-[2px] bg-border">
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
      {hint && (
        <div className="hidden w-[170px] shrink-0 justify-end md:flex">
          {action && (
            <Link
              href={href}
              prefetch={false}
              className={cn(
                "text-[13px] leading-4 font-medium text-foreground",
                action === "review" ? "flex h-[30px] items-center rounded-sm border border-foreground px-3 hover:bg-muted" : "hover:underline",
              )}
            >
              {t(`workOrders.row.${action}`)}
            </Link>
          )}
        </div>
      )}
    </RowLink>
  );
}

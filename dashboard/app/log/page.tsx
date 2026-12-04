import Link from "next/link";
import { Badge } from "@/components/ui/badge";
import { AskPanel } from "@/components/ask-panel";
import { LiveSwitch } from "@/components/auto-refresh";
import { QuerySearch, QuerySegments } from "@/components/query-controls";
import { TicketLink } from "@/components/ticket-link";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { getLog, type LogKind } from "@/lib/data";
import { getI18n } from "@/lib/i18n/server";
import { askHref, href, readQuery, type SearchParams } from "@/lib/query";
import { cn } from "@/lib/utils";

const KINDS: LogKind[] = ["all", "you", "gates", "prs"];
const LIMIT = 200;

// Colored stages; every other stage is a neutral badge with dark text. Each class sets its own text color.
const STAGE_STYLE: Record<string, string> = {
  blocked: "bg-destructive text-background",
  paused: "bg-destructive text-background",
  failed: "bg-destructive text-background",
  done: "bg-success/15 text-green-800",
  merged: "bg-success/15 text-green-800",
  gate: "bg-warning/20 text-amber-700",
  plan_ready: "bg-destructive-muted text-red-800",
  design_ready: "bg-destructive-muted text-red-800",
  pr_open: "bg-secondary text-secondary-foreground",
  closed: "bg-secondary text-secondary-foreground",
  cancelled: "bg-secondary text-secondary-foreground",
  on_hold: "bg-secondary text-secondary-foreground",
  approved: "bg-secondary text-secondary-foreground",
  // CTO asks file lines
  needs_you: "bg-destructive text-background",
  answered: "bg-secondary text-secondary-foreground",
};

type Row = Awaited<ReturnType<typeof getLog>>[number];

// A red row: a blocker, a pause, a failure, or an open CTO ask.
const isAlert = (e: Row) => e.stage === "blocked" || e.stage === "paused" || e.stage === "failed" || e.ask === "open";

// A Log line with each GitHub PR URL shown as a #number link.
function Event({ text }: { text: string }) {
  const parts = text.split(/(https:\/\/github\.com\/[\w.-]+\/[\w.-]+\/pull\/\d+)/g);
  return (
    <>
      {parts.map((part, i) =>
        i % 2 ? (
          <a key={i} href={part} target="_blank" rel="noreferrer" className="text-auto hover:underline">
            #{part.split("/").at(-1)}
          </a>
        ) : (
          part
        ),
      )}
    </>
  );
}

// A CTO ask's line opens the ask panel (as plain text: no link inside a link); other lines show PR links. A needs_you
// line of an answered ask has the answer as a second, muted line; an old one (history) is muted.
function Line({ e, ask, truncate }: { e: Row; ask: string | null; truncate?: boolean }) {
  const text = ask ? (
    <Link href={ask} scroll={false} prefetch={false} className="hover:underline">
      {e.text}
    </Link>
  ) : (
    <Event text={e.text} />
  );
  return (
    <>
      <span className={cn("block", truncate && "truncate", e.ask === "history" && "text-muted-foreground")}>{text}</span>
      {e.answer && <span className={cn("block text-[13px] leading-4 text-muted-foreground", truncate && "truncate")}>{e.answer.text}</span>}
    </>
  );
}

export default async function LogPage({ searchParams }: { searchParams: Promise<SearchParams> }) {
  const sp = await searchParams;
  const query = readQuery(sp);
  const kind = (KINDS as string[]).includes(query.get("kind")) ? (query.get("kind") as LogKind) : "all";
  const now = new Date();
  const [{ t, fmt }, lines, needsYou] = await Promise.all([
    getI18n(),
    getLog({ ...query, now, q: query.q, kind }),
    getLog({ ...query, now, q: query.q, kind: "you" }),
  ]);
  const shown = lines.slice(0, LIMIT);
  // A CTO ask opens the ask panel; a work-order ask opens its work order, on that ask.
  const openAsk = (e: Row) =>
    !e.ref ? null : e.workOrder ? href(`/work-orders/${encodeURIComponent(e.ticket)}`, query, { ask: e.ref }) : askHref("/log", sp, e.ref);
  const stage = (key: string) => {
    const label = t(`log.stage.${key}`);
    return label.startsWith("log.stage.") ? key : label;
  };
  // A CTO ask's needs_you line shows the state of its ask; every other line, its stage.
  const stageBadge = (e: Row) => {
    if (e.ask === "open") return <Badge className="bg-destructive text-background">{t("log.ask.open")}</Badge>;
    if (e.ask === "answered")
      return (
        <Badge variant="secondary" className="bg-muted text-muted-foreground">
          {e.answer?.at ? t("log.ask.answered", { time: fmt.time(e.answer.at) }) : t("log.stage.answered")}
        </Badge>
      );
    if (e.ask === "history")
      return (
        <Badge variant="outline" className="text-muted-foreground">
          {t("log.ask.history")}
        </Badge>
      );
    const key = e.stage;
    return key ? (
      <Badge variant={STAGE_STYLE[key] ? "secondary" : "outline"} className={STAGE_STYLE[key]}>
        {stage(key)}
      </Badge>
    ) : (
      <span className="text-muted-foreground">—</span>
    );
  };

  return (
    <>
      {/* Below md: search on its own row, then the chips with the live switch at the end. */}
      <div className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-3 md:flex md:flex-wrap md:justify-between">
        <div className="contents md:flex md:flex-wrap md:items-center md:gap-3">
          <QuerySearch value={query.q} placeholder={t("log.search")} className="col-span-2" />
          <QuerySegments
            param="kind"
            value={kind}
            fallback="all"
            options={KINDS.map((k) => ({ value: k, label: k === "you" ? `${t("log.filter.you")} · ${needsYou.length}` : t(`log.filter.${k}`) }))}
          />
        </div>
        <div className="flex items-center gap-2 text-[13px] text-muted-foreground">
          <LiveSwitch />
          <span className="hidden md:inline">
            · {t("log.source")} <code className="font-mono text-foreground">## Log</code> {t("log.sourceEnd")}
          </span>
        </div>
      </div>

      <div className="flex flex-col overflow-hidden rounded-xl border shadow-xs md:hidden">
        {shown.length === 0 && <p className="p-4 text-muted-foreground">{t("common.empty")}</p>}
        {shown.map((e, i) => (
          <div key={`${e.ticket}-${e.at.getTime()}-${i}`} className={cn("flex flex-col gap-1.5 border-b px-4 py-3 last:border-b-0", isAlert(e) && "bg-destructive/6")}>
            <div className="flex items-center gap-2">
              <span className="shrink-0 font-mono text-xs text-muted-foreground">{fmt.when(e.at, now)}</span>
              <span className="min-w-0 flex-1 truncate">
                <TicketLink id={e.ticket} url={e.url} />
              </span>
              {stageBadge(e)}
            </div>
            <div className="flex flex-col gap-0.5 text-sm leading-normal wrap-anywhere">
              <Line e={e} ask={openAsk(e)} />
            </div>
            <span className="truncate text-xs text-muted-foreground">{e.cto || "—"}</span>
          </div>
        ))}
      </div>

      <div className="hidden overflow-hidden rounded-xl border shadow-xs md:block">
        <Table>
          <TableHeader className="bg-muted/60">
            <TableRow className="h-10 hover:bg-transparent">
              <TableHead className="w-36 pl-4">{t("log.col.time")}</TableHead>
              <TableHead className="w-40">{t("log.col.cto")}</TableHead>
              <TableHead className="w-44">{t("log.col.ticket")}</TableHead>
              <TableHead className="w-36">{t("log.col.stage")}</TableHead>
              <TableHead>{t("log.col.event")}</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {shown.length === 0 && (
              <TableRow>
                <TableCell colSpan={5} className="p-4 text-muted-foreground">
                  {t("common.empty")}
                </TableCell>
              </TableRow>
            )}
            {shown.map((e, i) => (
              <TableRow
                key={`${e.ticket}-${e.at.getTime()}-${i}`}
                className={cn("h-12", isAlert(e) && "bg-destructive/6 hover:bg-destructive/10")}
              >
                <TableCell className="pl-4 font-mono text-[13px] text-muted-foreground">{fmt.when(e.at, now)}</TableCell>
                <TableCell>{e.cto || "—"}</TableCell>
                <TableCell>
                  <TicketLink id={e.ticket} url={e.url} />
                </TableCell>
                <TableCell>{stageBadge(e)}</TableCell>
                <TableCell className="max-w-0" title={e.answer ? `${e.text}\n${e.answer.text}` : e.text}>
                  <Line e={e} ask={openAsk(e)} truncate />
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </div>
      {lines.length > LIMIT && <span className="text-sm text-muted-foreground">{t("log.more", { n: fmt.number(LIMIT), total: fmt.number(lines.length) })}</span>}
      {query.get("ask") && <AskPanel askRef={query.get("ask")} />}
    </>
  );
}

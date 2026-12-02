import Link from "next/link";
import { Badge } from "@/components/ui/badge";
import { AskPanel } from "@/components/ask-panel";
import { LiveSwitch } from "@/components/auto-refresh";
import { QuerySearch, QuerySegments } from "@/components/query-controls";
import { TicketLink } from "@/components/ticket-link";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { getLog, type LogKind } from "@/lib/data";
import { getI18n } from "@/lib/i18n/server";
import { askHref, readQuery, type SearchParams } from "@/lib/query";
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
  approved: "bg-secondary text-secondary-foreground",
  // CTO asks file lines
  needs_you: "bg-destructive text-background",
  answered: "bg-secondary text-secondary-foreground",
};

const isAlert = (stage: string | null | undefined) => stage === "blocked" || stage === "paused" || stage === "failed";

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

// A CTO ask's needs_you line opens the ask panel (as plain text: no link inside a link); other lines show PR links.
function Line({ text, ask }: { text: string; ask: string | null }) {
  return ask ? (
    <Link href={ask} scroll={false} prefetch={false} className="hover:underline">
      {text}
    </Link>
  ) : (
    <Event text={text} />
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
  const openAsk = (ref: string | null) => (ref ? askHref("/log", sp, ref) : null);
  const stage = (key: string) => {
    const label = t(`log.stage.${key}`);
    return label.startsWith("log.stage.") ? key : label;
  };
  const stageBadge = (key: string | null | undefined) =>
    key ? (
      <Badge variant={STAGE_STYLE[key] ? "secondary" : "outline"} className={STAGE_STYLE[key]}>
        {stage(key)}
      </Badge>
    ) : (
      <span className="text-muted-foreground">—</span>
    );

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
          <div key={`${e.ticket}-${e.at.getTime()}-${i}`} className={cn("flex flex-col gap-1.5 border-b px-4 py-3 last:border-b-0", isAlert(e.stage) && "bg-destructive/6")}>
            <div className="flex items-center gap-2">
              <span className="shrink-0 font-mono text-xs text-muted-foreground">{fmt.when(e.at, now)}</span>
              <span className="min-w-0 flex-1 truncate">
                <TicketLink id={e.ticket} url={e.url} />
              </span>
              {stageBadge(e.stage)}
            </div>
            <p className="text-sm leading-normal wrap-anywhere">
              <Line text={e.text} ask={openAsk(e.ref)} />
            </p>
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
              <TableHead className="w-32">{t("log.col.stage")}</TableHead>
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
                className={cn("h-12", isAlert(e.stage) && "bg-destructive/6 hover:bg-destructive/10")}
              >
                <TableCell className="pl-4 font-mono text-[13px] text-muted-foreground">{fmt.when(e.at, now)}</TableCell>
                <TableCell>{e.cto || "—"}</TableCell>
                <TableCell>
                  <TicketLink id={e.ticket} url={e.url} />
                </TableCell>
                <TableCell>{stageBadge(e.stage)}</TableCell>
                <TableCell className="max-w-0 truncate" title={e.text}>
                  <Line text={e.text} ask={openAsk(e.ref)} />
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

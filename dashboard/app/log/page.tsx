import { Badge } from "@/components/ui/badge";
import { LiveSwitch } from "@/components/auto-refresh";
import { QuerySearch, QuerySegments } from "@/components/query-controls";
import { TicketLink } from "@/components/ticket-link";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { getLog, type LogKind } from "@/lib/data";
import { getI18n } from "@/lib/i18n/server";
import { readQuery, type SearchParams } from "@/lib/query";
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
};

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

export default async function LogPage({ searchParams }: { searchParams: Promise<SearchParams> }) {
  const query = readQuery(await searchParams);
  const kind = (KINDS as string[]).includes(query.get("kind")) ? (query.get("kind") as LogKind) : "all";
  const now = new Date();
  const [{ t, fmt }, lines, needsYou] = await Promise.all([
    getI18n(),
    getLog({ ...query, now, q: query.q, kind }),
    getLog({ ...query, now, q: query.q, kind: "you" }),
  ]);
  const shown = lines.slice(0, LIMIT);
  const stage = (key: string) => {
    const label = t(`log.stage.${key}`);
    return label.startsWith("log.stage.") ? key : label;
  };

  return (
    <>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <QuerySearch value={query.q} placeholder={t("log.search")} />
          <QuerySegments
            param="kind"
            value={kind}
            fallback="all"
            options={KINDS.map((k) => ({ value: k, label: k === "you" ? `${t("log.filter.you")} · ${needsYou.length}` : t(`log.filter.${k}`) }))}
          />
        </div>
        <div className="flex items-center gap-2 text-[13px] text-muted-foreground">
          <LiveSwitch />
          <span>
            · {t("log.source")} <code className="font-mono text-foreground">## Log</code> {t("log.sourceEnd")}
          </span>
        </div>
      </div>

      <div className="overflow-hidden rounded-xl border shadow-xs">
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
                className={cn("h-12", (e.stage === "blocked" || e.stage === "paused" || e.stage === "failed") && "bg-destructive/6 hover:bg-destructive/10")}
              >
                <TableCell className="pl-4 font-mono text-[13px] text-muted-foreground">{fmt.when(e.at, now)}</TableCell>
                <TableCell>{e.cto || "—"}</TableCell>
                <TableCell>
                  <TicketLink id={e.ticket} url={e.url} />
                </TableCell>
                <TableCell>
                  {e.stage ? (
                    <Badge variant={STAGE_STYLE[e.stage] ? "secondary" : "outline"} className={STAGE_STYLE[e.stage]}>
                      {stage(e.stage)}
                    </Badge>
                  ) : (
                    <span className="text-muted-foreground">—</span>
                  )}
                </TableCell>
                <TableCell className="max-w-0 truncate" title={e.text}>
                  <Event text={e.text} />
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </div>
      {lines.length > LIMIT && <span className="text-sm text-muted-foreground">{t("log.more", { n: fmt.number(LIMIT), total: fmt.number(lines.length) })}</span>}
    </>
  );
}

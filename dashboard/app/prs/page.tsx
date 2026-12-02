import { Badge } from "@/components/ui/badge";
import { InfoIcon } from "lucide-react";
import { QuerySegments, QuerySelect } from "@/components/query-controls";
import { TicketLink } from "@/components/ticket-link";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { getPrs } from "@/lib/data";
import { getI18n } from "@/lib/i18n/server";
import { readQuery, type SearchParams } from "@/lib/query";
import { cn } from "@/lib/utils";

type Pr = Awaited<ReturnType<typeof getPrs>>["prs"][number];

const FILTERS: Record<string, (p: Pr) => boolean> = {
  all: () => true,
  red: (p) => p.ci === "failure",
  ready: (p) => p.ci === "success" && p.review === "APPROVED",
};

export default async function PrsPage({ searchParams }: { searchParams: Promise<SearchParams> }) {
  const query = readQuery(await searchParams);
  const [{ t, fmt }, r] = await Promise.all([getI18n(), getPrs(query)]);
  const repos = [...new Set(r.prs.map((p) => p.repo))].sort();
  const repo = repos.includes(query.get("repo")) ? query.get("repo") : "all";
  const ci = query.get("ci") in FILTERS ? query.get("ci") : "all";
  const inRepo = r.prs.filter((p) => repo === "all" || p.repo === repo);
  const shown = inRepo.filter(FILTERS[ci]);

  return (
    <>
      <div className="flex flex-col gap-3 md:flex-row md:flex-wrap md:items-center md:justify-between">
        <div className="flex flex-col gap-3 md:flex-row md:flex-wrap md:items-center">
          <QuerySelect
            param="repo"
            value={repo}
            fallback="all"
            className="w-full justify-between data-[size=default]:h-9 md:w-60 md:data-[size=default]:h-8"
            options={[{ value: "all", label: t("prs.allRepos") }, ...repos.map((name) => ({ value: name, label: name }))]}
          />
          <QuerySegments
            param="ci"
            value={ci}
            fallback="all"
            options={Object.keys(FILTERS).map((k) => ({
              value: k,
              label: k === "all" ? t("prs.filter.all") : `${t(`prs.filter.${k}`)} · ${inRepo.filter(FILTERS[k]).length}`,
            }))}
          />
        </div>
        <span className="hidden text-[13px] text-muted-foreground md:inline">
          {t("prs.via")} <code className="font-mono text-foreground">gh search prs --author=@me</code>
        </span>
      </div>

      {!r.available && (
        <Alert>
          <InfoIcon />
          <AlertTitle>{t(r.reason === "missing" ? "prs.noGh.title" : "prs.noLogin.title")}</AlertTitle>
          <AlertDescription>{t(r.reason === "missing" ? "prs.noGh.description" : "prs.noLogin.description")}</AlertDescription>
        </Alert>
      )}

      {r.available && (
        <div className="flex flex-col overflow-hidden rounded-xl border shadow-xs md:hidden">
          {shown.length === 0 && <p className="p-4 text-muted-foreground">{t("common.empty")}</p>}
          {shown.map((p) => (
            <div key={p.url} className="flex flex-col gap-2 border-b px-4 py-3.5 last:border-b-0">
              <div className="flex items-center justify-between gap-2">
                <TicketLink id={`#${p.number}`} url={p.url} />
                <span className="text-xs text-muted-foreground">{p.updatedAt ? fmt.when(new Date(p.updatedAt)) : ""}</span>
              </div>
              <span className="text-[15px] leading-normal font-medium wrap-anywhere">
                {p.title}
                {p.isDraft && <Badge variant="secondary" className="ml-2">{t("prs.draft")}</Badge>}
              </span>
              <div className="flex flex-wrap items-center gap-1.5">
                <CiBadge pr={p} t={t} />
                <ReviewBadge pr={p} t={t} />
                <span className="min-w-0 text-xs text-muted-foreground wrap-anywhere">
                  {p.repo}
                  {p.ticket && (
                    <>
                      {" · "}
                      <TicketLink id={p.ticket} url={p.ticketUrl} />
                    </>
                  )}
                  {" · "}
                  {p.ticket ? (p.lead ?? p.cto ?? "—") : t("prs.outside")}
                </span>
              </div>
            </div>
          ))}
        </div>
      )}

      {r.available && (
        <div className="hidden overflow-hidden rounded-xl border shadow-xs md:block">
          <Table>
            <TableHeader className="bg-muted/60">
              <TableRow className="h-10 hover:bg-transparent">
                <TableHead className="pl-4">{t("prs.col.pr")}</TableHead>
                <TableHead>{t("prs.col.title")}</TableHead>
                <TableHead>{t("prs.col.repo")}</TableHead>
                <TableHead>{t("prs.col.ticket")}</TableHead>
                <TableHead>{t("prs.col.ci")}</TableHead>
                <TableHead>{t("prs.col.review")}</TableHead>
                <TableHead>{t("prs.col.with")}</TableHead>
                <TableHead className="pr-4 text-right">{t("prs.col.updated")}</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {shown.length === 0 && (
                <TableRow>
                  <TableCell colSpan={8} className="p-4 text-muted-foreground">
                    {t("common.empty")}
                  </TableCell>
                </TableRow>
              )}
              {shown.map((p) => (
                <TableRow key={p.url} className="h-[52px]">
                  <TableCell className="pl-4">
                    <TicketLink id={`#${p.number}`} url={p.url} />
                  </TableCell>
                  <TableCell className="max-w-[440px] truncate text-base">
                    {p.title}
                    {p.isDraft && <Badge variant="secondary" className="ml-2">{t("prs.draft")}</Badge>}
                  </TableCell>
                  <TableCell className="text-[13px] text-muted-foreground">{p.repo}</TableCell>
                  <TableCell>{p.ticket ? <TicketLink id={p.ticket} url={p.ticketUrl} /> : <span className="text-muted-foreground">—</span>}</TableCell>
                  <TableCell>
                    <CiBadge pr={p} t={t} />
                  </TableCell>
                  <TableCell>
                    <ReviewBadge pr={p} t={t} />
                  </TableCell>
                  <TableCell className={cn("font-mono text-[13px]", !p.ticket && "font-sans text-base text-muted-foreground")}>
                    {p.ticket ? (p.lead ?? p.cto ?? "—") : t("prs.outside")}
                  </TableCell>
                  <TableCell className="pr-4 text-right text-base text-muted-foreground">{p.updatedAt ? fmt.when(new Date(p.updatedAt)) : ""}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      )}
      {r.available && (
        <span className="text-center text-[13px] text-muted-foreground md:text-left md:text-sm">{t("prs.count", { n: shown.length, total: r.prs.length })}</span>
      )}
    </>
  );
}

type T = (k: string, v?: Record<string, string | number>) => string;

function ReviewBadge({ pr, t }: { pr: Pr; t: T }) {
  return (
    <Badge
      variant={pr.review === "APPROVED" ? "secondary" : pr.review === "CHANGES_REQUESTED" ? "destructive" : "outline"}
      className={cn(pr.review === "CHANGES_REQUESTED" && "bg-destructive-muted")}
    >
      {t(pr.review === "APPROVED" ? "prs.review.approved" : pr.review === "CHANGES_REQUESTED" ? "prs.review.changes" : "prs.review.waiting")}
    </Badge>
  );
}

function CiBadge({ pr, t }: { pr: Pr; t: T }) {
  if (pr.ci === "none") return <span className="text-muted-foreground">—</span>;
  if (pr.ci === "failure")
    return (
      <Badge variant="destructive" className="bg-destructive-muted">
        {t("prs.ci.failing", { n: pr.checks.failed })}
      </Badge>
    );
  return (
    <Badge variant="outline" className="gap-1.5">
      <span className={cn("size-1.5 rounded-full", pr.ci === "success" ? "bg-success" : "bg-warning")} />
      {pr.ci === "success" ? t("prs.ci.ok", { n: pr.checks.passed }) : t("prs.ci.pending", { n: pr.checks.pending })}
    </Badge>
  );
}

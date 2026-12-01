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
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <QuerySelect
            param="repo"
            value={repo}
            fallback="all"
            className="w-60 justify-between"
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
        <span className="text-[13px] text-muted-foreground">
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
        <div className="overflow-hidden rounded-xl border shadow-xs">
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
                    <Badge
                      variant={p.review === "APPROVED" ? "secondary" : p.review === "CHANGES_REQUESTED" ? "destructive" : "outline"}
                      className={cn(p.review === "CHANGES_REQUESTED" && "bg-destructive-muted")}
                    >
                      {t(p.review === "APPROVED" ? "prs.review.approved" : p.review === "CHANGES_REQUESTED" ? "prs.review.changes" : "prs.review.waiting")}
                    </Badge>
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
      {r.available && <span className="text-sm text-muted-foreground">{t("prs.count", { n: shown.length, total: r.prs.length })}</span>}
    </>
  );
}

function CiBadge({ pr, t }: { pr: Pr; t: (k: string, v?: Record<string, string | number>) => string }) {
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

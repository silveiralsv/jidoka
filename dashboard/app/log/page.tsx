// Log: what the line did, newest first. The `## Log` of every state file and the scheduler's log (lib/log.ts). The
// layout refreshes it every 10 s. A row of a task opens its page; an alert row is red.
import Link from "next/link";
import { QuerySegments } from "@/components/query-controls";
import { getI18n } from "@/lib/i18n/server";
import { getLog, LOG_KINDS, type LogKind } from "@/lib/log";
import { href, readQuery, taskHref, type SearchParams } from "@/lib/query";
import { cn } from "@/lib/utils";

const LIMIT = 300;
const PR = /(https:\/\/github\.com\/[\w.-]+\/[\w.-]+\/pull\/\d+)/g;

// A line with each GitHub PR URL as a #number link.
function Text({ text }: { text: string }) {
  return text.split(PR).map((part, i) =>
    i % 2 ? (
      <a key={i} href={part} target="_blank" rel="noreferrer" className="text-auto hover:underline">
        #{part.split("/").at(-1)}
      </a>
    ) : (
      part
    ),
  );
}

export default async function LogPage({ searchParams }: { searchParams: Promise<SearchParams> }) {
  const query = readQuery(await searchParams);
  const kind = (LOG_KINDS as readonly string[]).includes(query.get("kind")) ? (query.get("kind") as LogKind) : "all";
  const now = new Date();
  const [{ t, fmt }, rows] = await Promise.all([getI18n(), getLog({ days: query.days, now, q: query.q, kind })]);
  const shown = rows.slice(0, LIMIT);
  return (
    <div className="flex min-w-0 flex-col gap-6">
      <div className="flex flex-col gap-3">
        <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
          <h1 className="text-[28px] leading-[34px] font-semibold tracking-[-0.02em] md:text-[30px] md:leading-9">{t("log.title")}</h1>
          <p className="text-sm leading-5 text-muted-foreground">{t("log.summary", { n: fmt.number(rows.length), days: query.days })}</p>
        </div>
        <div className="flex flex-wrap items-center gap-3">
          {/* A native GET form: the other filters ride as hidden fields. */}
          <form className="w-full md:w-72">
            {query.days !== 14 && <input type="hidden" name="days" value={query.days} />}
            {kind !== "all" && <input type="hidden" name="kind" value={kind} />}
            <input
              type="search"
              name="q"
              defaultValue={query.q}
              placeholder={t("log.search")}
              aria-label={t("log.search")}
              className="h-9 w-full rounded-md border bg-background px-3 text-sm shadow-xs outline-none focus-visible:ring-2 focus-visible:ring-ring"
            />
          </form>
          <QuerySegments param="kind" value={kind} fallback="all" options={LOG_KINDS.map((k) => ({ value: k, label: t(`log.kind.${k}`) }))} />
        </div>
      </div>
      {shown.length ? (
        <div className="flex flex-col border-b">
          {shown.map((r, i) => (
            <div key={`${r.at.getTime()}-${i}`} className={cn("flex flex-col gap-x-4 gap-y-1 border-t px-1 py-2.5 md:flex-row md:items-baseline", r.alert && "bg-destructive/6")}>
              <div className="flex shrink-0 items-baseline gap-4">
                <time dateTime={r.at.toISOString()} title={fmt.exact(r.at)} className="w-[104px] shrink-0 font-mono text-xs leading-5 text-muted-foreground">
                  {fmt.when(r.at, now)}
                </time>
                <span className="w-[120px] shrink-0 truncate font-mono text-[13px] leading-5">
                  {r.folder ? (
                    <Link href={href(taskHref(r.folder), query)} prefetch={false} title={r.title ?? undefined} className="hover:underline">
                      {r.ticket}
                    </Link>
                  ) : (
                    <span className="text-muted-foreground">{t("log.scheduler")}</span>
                  )}
                </span>
              </div>
              <p className={cn("min-w-0 text-sm leading-5 wrap-anywhere", r.alert && "text-destructive")}>
                {r.source === "scheduler" && r.folder && <span className="mr-2 text-xs text-muted-foreground">{t("log.scheduler")}</span>}
                <Text text={r.text} />
              </p>
            </div>
          ))}
        </div>
      ) : (
        <p className="text-sm text-muted-foreground">{t("log.empty")}</p>
      )}
      {rows.length > LIMIT && <p className="text-sm text-muted-foreground">{t("log.more", { n: fmt.number(LIMIT), total: fmt.number(rows.length) })}</p>}
    </div>
  );
}

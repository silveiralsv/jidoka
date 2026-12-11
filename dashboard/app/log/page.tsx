// Log: what the line did, newest first. The `## Log` of every state file and the scheduler's log (lib/log.ts). The
// layout refreshes it every 10 s. A row of a task opens its page; an alert row is red.
import Link from "next/link";
import { QuerySegments } from "@/components/query-controls";
import { getI18n } from "@/lib/i18n/server";
import { getLog, LOG_KINDS, type LogKind, type LogType } from "@/lib/log";
import { href, readQuery, taskHref, type SearchParams } from "@/lib/query";
import { cn } from "@/lib/utils";

const LIMIT = 300;
const PR = /(https:\/\/github\.com\/[\w.-]+\/[\w.-]+\/pull\/\d+)/g;

// The badge of each type: [badge, dot]. `error` is solid and `scheduler` an outline, both with no dot.
const BADGE: Record<LogType, [string, string | null]> = {
  question: ["bg-amber-100 text-amber-800", "bg-amber-600"],
  answer: ["bg-sky-100 text-sky-800", "bg-sky-600"],
  planning: ["bg-muted text-neutral-700", "bg-neutral-500"],
  running: ["bg-blue-100 text-blue-700", "bg-blue-600"],
  verify: ["bg-teal-100 text-teal-700", "bg-teal-600"],
  pr: ["bg-violet-100 text-violet-800", "bg-violet-600"],
  done: ["bg-green-100 text-green-800", "bg-green-600"],
  blocked: ["bg-red-100 text-red-700", "bg-red-600"],
  error: ["bg-destructive text-white", null],
  scheduler: ["border text-neutral-600", null],
};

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
  const [{ t, fmt }, rows, you] = await Promise.all([getI18n(), getLog({ days: query.days, now, q: query.q, kind }), getLog({ days: query.days, now, kind: "you" })]);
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
          <QuerySegments param="kind" value={kind} fallback="all" options={LOG_KINDS.map((k) => ({ value: k, label: k === "you" ? `${t("log.kind.you")} · ${you.length}` : t(`log.kind.${k}`) }))} />
        </div>
      </div>
      {shown.length ? (
        <div className="flex flex-col border-b">
          {shown.map((r, i) => (
            <div key={`${r.at.getTime()}-${i}`} className={cn("flex flex-col gap-x-4 gap-y-1 border-t px-1 py-2.5 md:flex-row md:items-center", r.alert && "bg-destructive/6")}>
              <div className="flex shrink-0 items-center gap-4">
                <time dateTime={r.at.toISOString()} title={fmt.exact(r.at)} className="w-[92px] shrink-0 font-mono text-xs leading-5 text-muted-foreground">
                  {fmt.when(r.at, now)}
                </time>
                <span className="w-[96px] shrink-0 truncate font-mono text-[13px] leading-5">
                  {r.folder ? (
                    <Link href={href(taskHref(r.folder), query)} prefetch={false} title={r.title ?? undefined} className="hover:underline">
                      {r.ticket}
                    </Link>
                  ) : (
                    <span className="text-muted-foreground">{t("log.scheduler")}</span>
                  )}
                </span>
                <span className="w-[88px] shrink-0 truncate text-xs leading-5 text-muted-foreground" title={r.board ?? undefined}>
                  {r.board ?? "—"}
                </span>
                <span className="flex w-[128px] shrink-0">
                  {r.type ? (
                    <span className={cn("flex h-[22px] items-center gap-1.5 rounded-md px-2 text-xs leading-4 font-medium whitespace-nowrap", BADGE[r.type][0])}>
                      {BADGE[r.type][1] && <span className={cn("size-1.5 shrink-0 rounded-full", BADGE[r.type][1])} />}
                      {t(`log.type.${r.type}`)}
                    </span>
                  ) : (
                    <span className="text-xs text-muted-foreground">—</span>
                  )}
                </span>
              </div>
              <p className={cn("min-w-0 text-sm leading-5 wrap-anywhere", r.type === "error" && "text-destructive")}>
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

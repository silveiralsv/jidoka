// The usage bars: a thin bar of a percentage, and the week limit of each account (the sidebar's list, and the compact
// row at the top of a phone list page). No hooks: the sidebar renders it on the client, the pages on the server.
import type { T } from "@/components/work-order-row";
import type { AccountBar, Level } from "@/lib/chat-view";
import { cn } from "@/lib/utils";

const FILL: Record<Level, string> = { ok: "bg-primary", warn: "bg-warning", full: "bg-destructive" };

export const pct = (v: number) => `${Math.round(v)}%`;

// `muted`: an idle chat's bar.
export function Bar({ value, level = "ok", muted = false, className }: { value: number | null; level?: Level; muted?: boolean; className?: string }) {
  return (
    <span className={cn("flex h-1 shrink-0 overflow-hidden rounded-[2px] bg-border", className)}>
      {value !== null && <span className={cn("h-1 rounded-[2px]", muted ? "bg-[#A1A1A1]" : FILL[level])} style={{ width: `${Math.min(100, Math.max(0, value))}%` }} />}
    </span>
  );
}

// `compact`: three columns in one row, the names without "claude-" (the phone's Work orders, artboard 5).
export function WeekBars({ bars, t, compact = false }: { bars: AccountBar[]; t: T; compact?: boolean }) {
  if (!bars.length) return null;
  return (
    <div className={cn("flex", compact ? "gap-3.5" : "flex-col gap-3.5")}>
      {!compact && <span className="text-xs leading-4 font-medium text-muted-foreground">{t("nav.accountsWeek")}</span>}
      {bars.map((b) => (
        <div
          key={b.account}
          title={b.stale ? t("usage.stale") : undefined}
          className={cn("flex min-w-0 flex-col gap-1.5", compact && "flex-1 basis-0", b.stale && b.week !== null && "opacity-60")}
        >
          <span className="flex justify-between gap-2 font-mono text-xs leading-4">
            <span className="truncate text-foreground">{compact ? b.account.replace(/^claude-/, "") : b.account}</span>
            {b.week === null ? (
              <span className="shrink-0 font-sans text-muted-foreground">{t("usage.noData")}</span>
            ) : (
              <span className={cn("shrink-0", compact ? "text-neutral-700" : "text-foreground", b.level === "full" && "text-destructive")}>{pct(b.week)}</span>
            )}
          </span>
          <Bar value={b.week} level={b.level} />
        </div>
      ))}
    </div>
  );
}

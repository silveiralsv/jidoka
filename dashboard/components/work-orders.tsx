// Pieces the board and the detail of the Work orders tab share. Server components: the text comes as `t`.
import { headers } from "next/headers";
import { ScoreSheet } from "@/components/work-order-client";
import { Badge } from "@/components/ui/badge";
import { canSend } from "@/lib/auth";
import { STEPS, getWorkOrder, type Score } from "@/lib/data";
import type { Vars } from "@/lib/i18n";
import { href } from "@/lib/query";
import { cn } from "@/lib/utils";

export type T = (key: string, vars?: Vars) => string;

// A translated key, else the last part of the key itself ("ready" for an unknown status).
const tr = (t: T, key: string) => {
  const text = t(key);
  return text === key ? key.split(".").at(-1)! : text;
};
export const statusLabel = (t: T, status: string) => {
  const text = t(`log.stage.${status}`);
  return text.startsWith("log.stage.") ? tr(t, `wo.status.${status}`) : text;
};
export const kindLabel = (t: T, kind: string) => tr(t, `wo.kind.${kind}`);

export const woHref = (ticket: string, query: { cto: string; days: number }, extra?: Record<string, string>) =>
  href(`/work-orders/${encodeURIComponent(ticket)}`, query, extra);

// "single", "parent", "project" (a parent from a tracker project), "child".
export const shapeLabel = (t: T, w: { shape: string; type: string | null }) =>
  t(`wo.shape.${w.shape === "parent" && w.type === "project" ? "project" : w.shape}`);

// The red badge of a work order that needs you: "needs you", or "3 for you".
export function NeedsYouBadge({ n, t }: { n: number; t: T }) {
  if (!n) return null;
  return <Badge className="bg-destructive text-background">{n === 1 ? t("wo.needsYou") : t("wo.forYou", { n })}</Badge>;
}

// Why a score does not run on its own: its criteria at 0, a red blast radius, or a score under 8.
function whyNot(score: Score, t: T) {
  const zeros = score.criteria.filter((c) => c.points === 0).map((c) => t(`wo.panel.criteria.${c.key}`, { blast: c.blast ? t(`wo.panel.blast.${c.blast}`) : "" }).trim().toLowerCase());
  return zeros.length ? zeros.join(", ") : score.value < 8 ? t("wo.score.low") : t("wo.panel.criteria.blast-radius", { blast: t("wo.panel.blast.red") }).toLowerCase();
}

// The score on a card: amber when it waits for you, green when it runs on its own (the veto window).
export function ScoreBox({ score, t, className }: { score: Score; t: T; className?: string }) {
  return (
    <span className={cn("flex items-center gap-2.5 rounded-md px-2.5 py-2", score.autoRuns ? "bg-success/10" : "bg-amber-50", className)}>
      <span className={cn("shrink-0 font-mono text-lg leading-[22px] font-semibold", score.autoRuns ? "text-success" : "text-amber-700")}>
        {score.value}
        <span className={cn("text-xs", score.autoRuns ? "text-green-700" : "text-yellow-700")}>/10</span>
      </span>
      <span className={cn("text-xs leading-4", score.autoRuns ? "text-green-900" : "text-amber-900")}>
        {score.autoRuns ? t("wo.score.alone") : t("wo.score.notAlone", { why: whyNot(score, t) })}
      </span>
    </span>
  );
}

// A segment per step up to `to`: done (dark), current (gray), to do (light).
export function StepBar({ step, to = STEPS.length }: { step: number; to?: number }) {
  return (
    <div className="flex gap-[3px]">
      {STEPS.slice(0, to).map((key, i) => (
        <div key={key} className={cn("h-1 grow rounded-[2px]", i < step ? "bg-primary" : i === step ? "bg-muted-foreground" : "bg-border")} />
      ))}
    </div>
  );
}

// The score panel of ?score=<ticket>, over the board or a work order page.
export async function ScorePanel({ ticket, query, fromBoard }: { ticket: string; query: { cto: string; days: number }; fromBoard: boolean }) {
  const [h, w] = await Promise.all([headers(), getWorkOrder({ ticket })]);
  const item = w && {
    ticket: w.ticket,
    title: w.title,
    url: w.url,
    status: w.status,
    score: w.score,
    plan: w.links.plan,
    openAsks: w.asks.filter((a) => a.status === "open").length,
    workOrderHref: fromBoard ? woHref(w.ticket, query) : null,
  };
  return <ScoreSheet key={ticket} item={item} canSend={canSend(Object.fromEntries(h))} />;
}

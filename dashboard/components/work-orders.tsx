// Pieces the board and the detail of the Work orders tab share. Server components: the text comes as `t`.
import { headers } from "next/headers";
import { ScoreSheet } from "@/components/work-order-client";
import { canSend } from "@/lib/auth";
import { getWorkOrder, type Need, type Reason } from "@/lib/data";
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

export type Tone = "running" | "needs" | "waiting" | "done";
const DOT: Record<Tone, string> = {
  running: "bg-success",
  needs: "bg-destructive",
  waiting: "border-2 border-neutral-400",
  done: "bg-neutral-400",
};
// The dot of a bucket: green running, red needs you, hollow waiting, gray done.
export function Dot({ tone, className }: { tone: Tone; className?: string }) {
  return <span className={cn("size-2 shrink-0 rounded-full", DOT[tone], className)} aria-hidden />;
}

// "child of <parent title> · repo", or "single · repo".
export const itemSub = (t: T, w: { parentTitle: string | null; repo: string | null }) =>
  [w.parentTitle ? t("wo.board.childOf", { title: w.parentTitle }) : t("wo.shape.single"), w.repo].filter(Boolean).join(" · ");

// A waiting reason: its label ("Depends on"), its detail (the tickets, or the Log text) and the separator between them.
export function reasonParts(t: T, r: Reason) {
  const detail = r.kind === "dependency" ? (r.ids ?? []).join(", ") : r.text;
  return { label: t(`wo.reason.${r.kind}`), detail: detail || null, sep: r.kind === "dependency" ? " " : ": " };
}
export const reasonLine = (t: T, r: Reason) => {
  const p = reasonParts(t, r);
  return p.detail ? `${p.label}${p.sep}${p.detail}` : p.label;
};

const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
// What one need asks of you, in a sentence.
export function needText(t: T, n: Need) {
  if (n.kind === "pr") return n.pr ? t("wo.need.pr", { pr: `#${n.pr.split("/").at(-1)}` }) : t("wo.need.prNone");
  if (n.kind === "ask") return n.askKind ? `${cap(kindLabel(t, n.askKind))}: ${n.text ?? ""}` : (n.text ?? "");
  if (n.kind === "approval") return t("wo.need.approval");
  return n.text ? t("wo.need.blocked", { text: n.text }) : t("wo.need.blockedNone");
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

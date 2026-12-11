// A quote of goal.md / plan.md (`file · section`) or of a chat message (a neutral label), and one line of its excerpt.
// In a sent message (the bubble) and in the composer (`onRemove`: a blue chip with an X). No hooks. `data-quote-chip`:
// a selection that touches it quotes nothing.
import { XIcon } from "lucide-react";
import type { T } from "@/lib/i18n";
import { preview } from "@/lib/citation";
import type { Quote } from "@/lib/chats";
import { cn } from "@/lib/utils";

export function QuoteChip({ q, t, onRemove }: { q: Quote; t: T; onRemove?: () => void }) {
  const chat = q.file === "chat";
  const body = (
    <span data-quote-chip className="flex min-w-0 flex-1 flex-col gap-0.5 border-l-2 border-auto pl-2.5" title={q.text}>
      <span className={cn("truncate text-[11px] leading-4 text-auto", !chat && "font-mono")}>
        {chat ? t("citation.fromChat") : q.section ? `${q.file} · ${q.section}` : q.file}
      </span>
      <span className={cn("text-[13px] leading-[18px] break-words", onRemove ? "text-neutral-800" : "text-neutral-600")}>{preview(q)}</span>
      {q.note && <span className="text-[13px] leading-[18px] break-words whitespace-pre-wrap text-foreground">{q.note}</span>}
    </span>
  );
  if (!onRemove) return body;
  return (
    <span className="flex items-start gap-2 rounded-md bg-[#EFF4FF] px-2.5 py-2">
      {body}
      <button type="button" onClick={onRemove} aria-label={t("citation.remove")} className="shrink-0 rounded-sm text-muted-foreground hover:text-foreground">
        <XIcon className="size-3.5" />
      </button>
    </span>
  );
}

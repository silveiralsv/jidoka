// A quote of goal.md / plan.md: `file · section` and one line of its excerpt. In a sent message (the bubble) and in the
// composer (`onRemove`: a blue chip with an X). No hooks.
import { XIcon } from "lucide-react";
import { preview } from "@/lib/citation";
import type { Quote } from "@/lib/chats";
import { cn } from "@/lib/utils";

export function QuoteChip({ q, onRemove, removeLabel }: { q: Quote; onRemove?: () => void; removeLabel?: string }) {
  const body = (
    <span className="flex min-w-0 flex-1 flex-col gap-0.5 border-l-2 border-auto pl-2.5" title={q.text}>
      <span className="truncate font-mono text-[11px] leading-4 text-auto">{q.section ? `${q.file} · ${q.section}` : q.file}</span>
      <span className={cn("text-[13px] leading-[18px] break-words", onRemove ? "text-neutral-800" : "text-neutral-600")}>{preview(q)}</span>
    </span>
  );
  if (!onRemove) return body;
  return (
    <span className="flex items-start gap-2 rounded-md bg-[#EFF4FF] px-2.5 py-2">
      {body}
      <button type="button" onClick={onRemove} aria-label={removeLabel} className="shrink-0 rounded-sm text-muted-foreground hover:text-foreground">
        <XIcon className="size-3.5" />
      </button>
    </span>
  );
}

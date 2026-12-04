"use client";
// The interactive parts of the Work orders tab: the approve button of a row, the resume button of a parent on hold,
// the score panel (?score=<ticket>, full screen below md) and the reply box of a work-order ask. Each send is a server action; the terminal comes from the
// state files on the server.
import { XIcon } from "lucide-react";
import { useRouter } from "next/navigation";
import { useRef, useState, useTransition } from "react";
import { resumeParent, sendToPlanner, sendToWorkOrder } from "@/app/actions";
import { useI18n } from "@/components/i18n-provider";
import { useSetQuery } from "@/components/query-controls";
import { Button, buttonVariants } from "@/components/ui/button";
import { Sheet, SheetClose, SheetContent, SheetTitle } from "@/components/ui/sheet";
import { Textarea } from "@/components/ui/textarea";
import type { Score } from "@/lib/data";
import { cn } from "@/lib/utils";

type Result = { ok: true } | { error: string };

// Sends APPROVED or STOP; `done` is called after a send that worked.
function usePlanner(ticket: string, done?: () => void) {
  const router = useRouter();
  const [error, setError] = useState<string | null>(null);
  const [sent, setSent] = useState<"approve" | "stop" | null>(null);
  const [pending, start] = useTransition();
  const run = (action: "approve" | "stop") =>
    start(async () => {
      let r: Result;
      try {
        r = await sendToPlanner({ ticket, action });
      } catch {
        r = { error: "network" };
      }
      if ("error" in r) return setError(r.error);
      setError(null);
      setSent(action);
      done?.();
      router.refresh();
    });
  return { run, error, sent, pending };
}

// "Approve and run" on a card that waits for approval. A click here does not open the card.
export function ApproveButton({ ticket }: { ticket: string }) {
  const { t } = useI18n();
  const { run, error, sent, pending } = usePlanner(ticket);
  return (
    <span className="flex flex-col gap-1" onClick={(e) => e.stopPropagation()}>
      <Button size="sm" disabled={pending || !!sent} onClick={() => run("approve")} className="h-[30px] px-2.5 text-xs">
        {sent ? t("wo.panel.sent.approve") : t("wo.approve")}
      </Button>
      {error && (
        <span role="alert" className="text-xs text-destructive">
          {t(`ask.error.${error}`)}
        </span>
      )}
    </span>
  );
}

// "Resume" on a parent on hold: sends "<TICKET> RESUME" to its CTO. A click here does not open the row.
export function ResumeButton({ ticket, className }: { ticket: string; className?: string }) {
  const { t } = useI18n();
  const router = useRouter();
  const [error, setError] = useState<string | null>(null);
  const [sent, setSent] = useState(false);
  const [pending, start] = useTransition();
  const run = () =>
    start(async () => {
      let r: Result;
      try {
        r = await resumeParent({ ticket });
      } catch {
        r = { error: "network" };
      }
      if ("error" in r) return setError(r.error === "no_terminal" ? "not_cto" : r.error); // no live CTO in the space
      setError(null);
      setSent(true);
      router.refresh();
    });
  return (
    <span className={cn("flex flex-col gap-1", className)} onClick={(e) => e.stopPropagation()}>
      <Button variant="outline" size="sm" disabled={pending || sent} onClick={run} className="h-[30px] px-2.5 text-xs">
        {sent ? t("wo.board.resumeSent") : t("wo.board.resume")}
      </Button>
      {error && (
        <span role="alert" className="text-xs text-destructive">
          {t(`ask.error.${error}`)}
        </span>
      )}
    </span>
  );
}

const POINTS = ["text-destructive", "text-amber-700", "text-success"];

export type ScoreItem = {
  ticket: string;
  title: string | null;
  url: string | null;
  status: string;
  score: Score | null;
  plan: string | null; // obsidian:// link of plan.md
  openAsks: number;
  workOrderHref: string | null; // the detail page, when the panel is over the board
};

// The Planner's note: the score, its five criteria, and Approve (waiting for approval) or Stop (in the veto window).
export function ScoreSheet({ item, canSend }: { item: ScoreItem | null; canSend: boolean }) {
  const { t } = useI18n();
  const setQuery = useSetQuery();
  const [open, setOpen] = useState(true);
  const close = () => setOpen(false);
  return (
    <Sheet open={open} onOpenChange={setOpen} onOpenChangeComplete={(o) => !o && setQuery({ score: null }, true)}>
      <SheetContent
        side="right"
        showCloseButton={false}
        className="gap-0 data-[side=right]:w-full data-[side=right]:sm:max-w-none data-[side=right]:md:w-[560px] max-md:border-l-0"
      >
        {item ? (
          <ScoreBody item={item} canSend={canSend} close={close} />
        ) : (
          <div className="flex items-center justify-between px-4 py-5 md:px-6">
            <SheetTitle className="text-sm text-muted-foreground">{t("wo.detail.notFound")}</SheetTitle>
            <CloseButton />
          </div>
        )}
      </SheetContent>
    </Sheet>
  );
}

function CloseButton() {
  const { t } = useI18n();
  return (
    <SheetClose render={<Button variant="ghost" size="icon-sm" aria-label={t("ask.close")} className="-mr-1.5 text-muted-foreground" />}>
      <XIcon />
    </SheetClose>
  );
}

function ScoreBody({ item, canSend, close }: { item: ScoreItem; canSend: boolean; close: () => void }) {
  const { t } = useI18n();
  const { run, error, sent, pending } = usePlanner(item.ticket, close);
  const s = item.score;
  const canApprove = item.status === "waiting_approval";
  const canStop = item.status === "planning" && !!s?.autoRuns;
  const label = (key: string, blast: string | null) => {
    const text = t(`wo.panel.criteria.${key}`, { blast: blast ? t(`wo.panel.blast.${blast}`) : "" }).trim();
    return text.startsWith("wo.panel.") ? key : text;
  };
  return (
    <>
      <div className="flex flex-col gap-4 border-b px-4 pt-6 pb-5 md:px-6">
        <div className="flex items-center justify-between">
          {item.url ? (
            <a href={item.url} target="_blank" rel="noreferrer" className="font-mono text-xs text-auto">
              {item.ticket}
            </a>
          ) : (
            <span className="font-mono text-xs text-auto">{item.ticket}</span>
          )}
          <CloseButton />
        </div>
        <SheetTitle className="text-[22px] leading-7 font-bold tracking-tight">{item.title ?? item.ticket}</SheetTitle>
        {s ? (
          <div className="flex items-end gap-4">
            <span className={cn("font-mono text-[56px] leading-[56px] font-semibold tracking-[-0.04em]", s.autoRuns ? "text-success" : "text-amber-700")}>
              {s.value}
              <span className="text-[22px] text-neutral-400">/10</span>
            </span>
            <div className="flex flex-col gap-0.5 pb-1">
              <span className="text-sm leading-[18px] font-semibold">{s.autoRuns ? t("wo.panel.alone") : t("wo.panel.notAlone")}</span>
              <span className="text-[13px] leading-4 text-muted-foreground">{t("wo.panel.rule")}</span>
            </div>
          </div>
        ) : (
          <p className="text-sm text-muted-foreground">{t("wo.panel.noScore")}</p>
        )}
      </div>

      <div className="flex min-h-0 flex-1 flex-col overflow-y-auto px-4 py-2 md:px-6">
        {s?.criteria.map((c) => (
          <div key={c.key} className="flex items-start gap-3 border-b border-neutral-100 py-3.5 last:border-b-0">
            <span className={cn("w-10 shrink-0 font-mono text-sm leading-[18px] font-semibold", POINTS[Math.min(2, Math.max(0, c.points))])}>{c.points}/2</span>
            <div className="flex flex-col gap-0.5">
              <span className="text-sm leading-[18px] font-semibold">{label(c.key, c.blast)}</span>
              <span className="text-[13px] leading-[18px] text-muted-foreground wrap-anywhere">{c.text}</span>
            </div>
          </div>
        ))}
      </div>

      <div className="flex flex-col gap-3 border-t bg-primary-foreground px-4 pt-5 pb-6 md:px-6">
        {canApprove && item.openAsks > 0 && (
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-sm leading-[18px] font-semibold">{t("wo.panel.answerFirst")}</span>
            {item.workOrderHref && (
              <a href={item.workOrderHref} className={cn(buttonVariants({ variant: "outline" }), "h-8 rounded-full bg-background px-3 text-[13px]")}>
                {t("wo.panel.openWorkOrder")}
              </a>
            )}
          </div>
        )}
        {canStop && <p className="text-[13px] leading-[18px] text-muted-foreground">{t("wo.panel.vetoOpen")}</p>}
        {!canSend && (canApprove || canStop) && <p className="text-[13px] leading-[18px] text-muted-foreground">{t("wo.reply.readOnly")}</p>}
        {error && (
          <p role="alert" className="text-[13px] text-destructive">
            {t(`ask.error.${error}`)}
          </p>
        )}
        {sent && <p className="text-[13px] text-success">{t(`wo.panel.sent.${sent}`)}</p>}
        <div className="flex justify-end gap-2 pt-1">
          {item.plan && (
            <a href={item.plan} className={cn(buttonVariants({ variant: "outline" }), "h-10 bg-background px-3.5 md:h-9")}>
              {t("wo.panel.openPlan")}
            </a>
          )}
          {canSend && canApprove && (
            <Button disabled={pending} onClick={() => run("approve")} className="h-10 px-3.5 md:h-9">
              {s?.autoRuns ? t("wo.approve") : t("wo.panel.approveAnyway")}
            </Button>
          )}
          {canSend && canStop && (
            <Button variant="destructive" disabled={pending} onClick={() => run("stop")} className="h-10 px-3.5 md:h-9">
              {t("wo.panel.stop")}
            </Button>
          )}
        </div>
      </div>
    </>
  );
}

const CHIPS = ["approved", "notYet", "explain"] as const;

// The reply box of an open work-order ask: quick replies, the text, and the send to its Lead or Planner.
export function WorkOrderReply({ askRef, owner, to }: { askRef: string; owner: string; to: "lead" | "planner" }) {
  const { t, fmt } = useI18n();
  const router = useRouter();
  const [draft, setDraft] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [sentAt, setSentAt] = useState<Date | null>(null);
  const [sending, start] = useTransition();
  const box = useRef<HTMLTextAreaElement>(null);
  const send = () =>
    start(async () => {
      let r: Result;
      try {
        r = await sendToWorkOrder({ ref: askRef, text: draft });
      } catch {
        r = { error: "network" };
      }
      if ("error" in r) return setError(r.error);
      setError(null);
      setDraft("");
      setSentAt(new Date());
      router.refresh();
    });
  const placeholder = t(to === "planner" ? "wo.reply.toPlanner" : "wo.reply.toLead", { ticket: owner });
  return (
    <form
      className="flex flex-col gap-2"
      onSubmit={(e) => {
        e.preventDefault();
        if (draft.trim() && !sending) send();
      }}
    >
      <Textarea
        ref={box}
        value={draft}
        onChange={(e) => setDraft(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
            e.preventDefault();
            e.currentTarget.form?.requestSubmit();
          }
        }}
        placeholder={placeholder}
        aria-label={placeholder}
        className="min-h-10 resize-none rounded-md px-3 py-2.5"
      />
      {error && (
        <p role="alert" className="text-[13px] text-destructive">
          {t(`ask.error.${error}`)}
        </p>
      )}
      {sentAt && !error && <p className="text-[13px] text-muted-foreground">{t("wo.reply.sent", { time: fmt.time(sentAt) })}</p>}
      <div className="flex flex-col gap-2 md:flex-row md:items-center md:justify-between">
        <div className="flex flex-wrap gap-1.5">
          {CHIPS.map((k) => (
            <button
              key={k}
              type="button"
              onClick={() => {
                setDraft(t(`ask.chips.${k}`));
                box.current?.focus();
              }}
              className="h-9 rounded-full border px-3 text-[13px] hover:bg-muted md:h-7 md:px-2.5 md:text-xs"
            >
              {t(`ask.chips.${k}`)}
            </button>
          ))}
        </div>
        <Button type="submit" disabled={sending || !draft.trim()} className="h-10 px-3.5 text-[13px] md:h-8">
          {t(to === "planner" ? "wo.reply.sendPlanner" : "wo.reply.sendLead")}
        </Button>
      </div>
    </form>
  );
}

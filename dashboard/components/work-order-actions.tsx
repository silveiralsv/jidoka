"use client";
// The work order page's actions: approve the plan or ask for changes, stop it in its veto window, pause and resume a
// parent, and the "Precisa de você" block's answers; on Notificações, the Planejar of an assigned ticket. Each button calls its server action (app/actions.ts), is disabled
// while it sends, shows the lib error in its own words and refreshes the page after a success. `canEdit` false (a
// visitor who may not write): every control is disabled with the "only the owner" line as its title, fields read only.
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { answerAskAction, approvePlanAction, pauseParentAction, planAssigned, requestChangesAction, resumeParentAction, stopPlanAction } from "@/app/actions";
import { call } from "@/components/chat-client";
import { useI18n } from "@/components/i18n-provider";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import type { OpenAsk } from "@/lib/work-orders";

type R = { ok: true } | { error: string };

// One action at a time: `run` sends, keeps the error code (or the success) and refreshes the page.
function useSend() {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const [sent, setSent] = useState(false);
  const run = (send: () => Promise<R>, then?: () => void) =>
    start(async () => {
      const r = await call(send);
      setError("error" in r ? r.error : null);
      setSent(!("error" in r));
      if (!("error" in r)) then?.();
      router.refresh();
    });
  return { pending, error, sent, run };
}

function Note({ error, sent, agent = "Planner" }: { error: string | null; sent?: string | null; agent?: string }) {
  const { t } = useI18n();
  if (error)
    return (
      <p role="alert" className="text-xs leading-4 text-destructive">
        {t(`workOrders.actions.error.${error}`, { agent })}
      </p>
    );
  return sent ? <p className="text-xs leading-4 text-muted-foreground">{sent}</p> : null;
}

// "Aprovar e executar" and "Pedir mudanças" (a text field, sent as `CHANGES: <text>`). `phone`: one full-width row
// under the composer; else the header's buttons.
export function PlanButtons({ id, phone = false, canEdit }: { id: string; phone?: boolean; canEdit: boolean }) {
  const { t } = useI18n();
  const locked = canEdit ? undefined : t("workOrders.actions.error.forbidden");
  const approve = useSend();
  const changes = useSend();
  const [open, setOpen] = useState(false);
  const [text, setText] = useState("");
  const pending = approve.pending || changes.pending;
  const sent = approve.sent ? t("workOrders.actions.sent.approve") : changes.sent ? t("workOrders.actions.sent.changes") : null;

  return (
    <div className={cn("flex min-w-0 flex-col gap-2", phone ? "w-full" : "md:items-end")}>
      <div className="flex gap-2">
        <Button
          variant="outline"
          disabled={pending || !canEdit}
          title={locked}
          aria-expanded={open}
          onClick={() => setOpen((o) => !o)}
          className={cn(phone ? "h-11 min-w-0 flex-1 rounded-lg px-2 text-[15px]" : "h-[34px] rounded-md px-3.5")}
        >
          {t("workOrders.actions.changes")}
        </Button>
        <Button
          variant={phone ? "outline" : "default"}
          disabled={pending || !canEdit}
          title={locked}
          onClick={() => approve.run(() => approvePlanAction({ id }))}
          className={cn(phone ? "h-11 min-w-0 flex-1 rounded-lg px-2 text-[15px]" : "h-[34px] rounded-md px-3.5")}
        >
          {approve.pending ? t("workOrders.actions.sending") : t("workOrders.actions.approve")}
        </Button>
      </div>
      {open && (
        <form
          className="flex w-full flex-col gap-2 md:w-[420px]"
          onSubmit={(e) => {
            e.preventDefault();
            changes.run(
              () => requestChangesAction({ id, text }),
              () => {
                setText("");
                setOpen(false);
              },
            );
          }}
        >
          <textarea
            value={text}
            onChange={(e) => setText(e.target.value)}
            disabled={changes.pending}
            rows={3}
            aria-label={t("workOrders.actions.changesLabel")}
            placeholder={t("workOrders.actions.changesPlaceholder")}
            className="field-sizing-content max-h-48 min-h-[72px] w-full resize-none rounded-lg border bg-background px-3 py-2 text-base leading-6 outline-none placeholder:text-[#A1A1A1] focus-visible:border-foreground disabled:opacity-60 md:text-sm md:leading-5"
          />
          <div className="flex justify-end gap-2">
            <Button type="button" variant="ghost" disabled={changes.pending} onClick={() => setOpen(false)} className="h-8 rounded-md">
              {t("workOrders.actions.cancel")}
            </Button>
            <Button type="submit" disabled={changes.pending} className="h-8 rounded-md px-3">
              {changes.pending ? t("workOrders.actions.sending") : t("workOrders.actions.send")}
            </Button>
          </div>
        </form>
      )}
      <Note error={approve.error ?? changes.error} sent={sent} />
    </div>
  );
}

// "Roda sozinho em 8 min · Parar": the veto window of an auto plan. `label`: the line before the button.
export function VetoLine({ id, label, canEdit }: { id: string; label: string; canEdit: boolean }) {
  const { t } = useI18n();
  const stop = useSend();
  return (
    <div className="flex flex-col gap-1">
      <p className="flex flex-wrap items-center gap-x-1.5 text-[13px] leading-5 text-muted-foreground">
        <span className="size-1.5 shrink-0 rounded-full bg-auto" />
        {label} ·
        <button
          type="button"
          disabled={stop.pending || !canEdit}
          title={canEdit ? undefined : t("workOrders.actions.error.forbidden")}
          onClick={() => stop.run(() => stopPlanAction({ id }).then((r) => ("error" in r && r.error === "not_waiting" ? { error: "veto_closed" } : r)))}
          className="font-medium text-foreground underline underline-offset-2 hover:text-destructive disabled:opacity-60"
        >
          {stop.pending ? t("workOrders.actions.sending") : t("workOrders.actions.stop")}
        </button>
      </p>
      <Note error={stop.error} sent={stop.sent ? t("workOrders.actions.sent.stop") : null} />
    </div>
  );
}

// "Pausar" (a parent ready or running) or "Retomar" (a paused parent).
export function ParentButton({ id, paused, canEdit }: { id: string; paused: boolean; canEdit: boolean }) {
  const { t } = useI18n();
  const s = useSend();
  return (
    <div className="flex flex-col gap-1 md:items-end">
      <Button
        variant="outline"
        disabled={s.pending || !canEdit}
        title={canEdit ? undefined : t("workOrders.actions.error.forbidden")}
        onClick={() => s.run(() => (paused ? resumeParentAction({ id }) : pauseParentAction({ id })))}
        className="h-[34px] w-fit rounded-md px-3.5"
      >
        {s.pending ? t("workOrders.actions.sending") : t(paused ? "workOrders.actions.resume" : "workOrders.actions.pause")}
      </Button>
      <Note error={s.error} />
    </div>
  );
}

// The words of a Planejar error code: its own notifications.assigned.error line, else the "other" one.
export function planErrorText(t: (key: string) => string, code: string) {
  const key = `notifications.assigned.error.${code}`;
  return t(t(key) === key ? "notifications.assigned.error.other" : key);
}

// Notificações: "Planejar" an assigned ticket (a Planner), or "Entra em <parent>" when its parent already has a plan (a
// ready child, no Planner). The server takes the ticket again from the tracker; a success refreshes the list.
export function PlanAssignedButton({
  account,
  tracker,
  identifier,
  joins,
  canEdit,
}: {
  account: string;
  tracker: string;
  identifier: string;
  joins: string | null;
  canEdit: boolean;
}) {
  const { t } = useI18n();
  const s = useSend();
  const [before, after] = t("notifications.assigned.joins").split("{parent}");
  return (
    <div className="flex flex-col gap-1 md:items-end">
      <Button
        variant={joins ? "outline" : "default"}
        disabled={s.pending || !canEdit}
        title={canEdit ? undefined : t("notifications.assigned.error.forbidden")}
        onClick={() => s.run(() => planAssigned({ account, tracker, identifier }))}
        className="h-8 w-fit rounded-sm px-3 text-[13px] leading-4 md:h-[30px]"
      >
        {s.pending ? (
          t("workOrders.actions.sending")
        ) : joins ? (
          <span>
            {before}
            <span className="font-mono">{joins}</span>
            {after}
          </span>
        ) : (
          t("notifications.plan")
        )}
      </Button>
      {s.error && (
        <p role="alert" className="text-xs leading-4 text-destructive">
          {planErrorText(t, s.error)}
        </p>
      )}
    </div>
  );
}

// "<text> · https://…": the text, and its trailing link as a link.
function AskText({ text }: { text: string }) {
  const m = /^(.*) · (https?:\/\/\S+)$/.exec(text);
  if (!m) return <>{text}</>;
  return (
    <>
      {m[1]}{" "}
      <a href={m[2]} target="_blank" rel="noreferrer" className="text-auto underline-offset-2 [overflow-wrap:anywhere] hover:underline">
        {m[2].replace(/^https?:\/\//, "")}
      </a>
    </>
  );
}

function AskItem({ id, ask, agent, onStale, canEdit }: { id: string; ask: OpenAsk; agent: string; onStale: () => void; canEdit: boolean }) {
  const { t } = useI18n();
  const locked = canEdit ? undefined : t("workOrders.actions.error.forbidden");
  const s = useSend();
  const [text, setText] = useState("");
  const send = () => {
    if (s.pending || !canEdit) return;
    s.run(
      () =>
        answerAskAction({ id, ask: ask.id, text }).then((r) => {
          if ("error" in r && r.error === "stale") onStale();
          return r;
        }),
      () => setText(""),
    );
  };
  const rows = (["why", "recommendation", "after"] as const).filter((k) => ask[k]);

  return (
    <li className="flex min-w-0 flex-col gap-2.5 border-t border-destructive/20 py-3.5 first:border-t-0">
      <p className="text-[15px] leading-[22px] [overflow-wrap:anywhere] md:text-sm md:leading-5">
        <span className="mr-2 font-mono text-xs text-destructive">
          {ask.id}
          {ask.kind && ` · ${ask.kind}`}
        </span>
        <AskText text={ask.text} />
      </p>
      {rows.length > 0 && (
        <dl className="grid grid-cols-1 gap-x-4 gap-y-1 text-[13px] leading-[18px] md:grid-cols-[136px_1fr]">
          {rows.map((k) => (
            <div key={k} className="contents">
              <dt className="text-muted-foreground">{t(`workOrders.asks.${k}`)}</dt>
              <dd className={cn("mb-1.5 [overflow-wrap:anywhere] md:mb-0", k === "recommendation" && "font-medium")}>{ask[k]}</dd>
            </div>
          ))}
        </dl>
      )}
      <form
        className="flex flex-col gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          send();
        }}
      >
        <textarea
          value={text}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
              e.preventDefault();
              send();
            }
          }}
          disabled={s.pending}
          readOnly={!canEdit}
          title={locked}
          rows={1}
          aria-label={t("workOrders.asks.label", { id: ask.id })}
          placeholder={locked ?? t("workOrders.asks.placeholder", { agent })}
          className="field-sizing-content max-h-40 min-h-10 w-full resize-none rounded-lg border bg-background px-3 py-2 text-base leading-6 outline-none placeholder:text-[#A1A1A1] focus-visible:border-foreground disabled:opacity-60 md:text-sm md:leading-5"
        />
        <div className="flex flex-wrap items-center justify-end gap-2">
          {ask.recommendation && (
            <Button type="button" variant="ghost" disabled={s.pending || !canEdit} title={locked} onClick={() => setText(ask.recommendation!)} className="mr-auto -ml-2 h-8 rounded-md px-2 text-[13px]">
              {t("workOrders.asks.accept")}
            </Button>
          )}
          <Button type="submit" disabled={s.pending || !canEdit} title={locked} className="h-8 rounded-md px-3">
            {s.pending ? t("workOrders.actions.sending") : t("workOrders.actions.send")}
          </Button>
        </div>
      </form>
      <Note error={s.error} sent={s.sent ? t("workOrders.actions.sent.answer", { agent }) : null} agent={agent} />
    </li>
  );
}

// "Precisa de você": the open asks of the work order. It stays on the page after its last ask is answered elsewhere,
// so the "already answered" line can be read.
export function AsksBlock({ id, asks, agent, canEdit }: { id: string; asks: OpenAsk[]; agent: string; canEdit: boolean }) {
  const { t } = useI18n();
  const [stale, setStale] = useState(false);
  if (!asks.length && !stale) return null;
  return (
    <section aria-labelledby="needs-you" className="flex min-w-0 flex-col border-l-2 border-destructive bg-destructive-muted/40 px-3.5 pt-3 md:px-4">
      <h2 id="needs-you" className="flex items-center gap-2 text-[13px] leading-4 font-semibold text-destructive">
        {t("workOrders.asks.title")}
        <span className="font-mono text-xs font-normal">{asks.length}</span>
      </h2>
      {stale && (
        <p role="status" className="pt-2 text-xs leading-4 text-muted-foreground">
          {t("workOrders.actions.error.stale")}
        </p>
      )}
      <ul className="flex flex-col">
        {asks.map((a) => (
          <AskItem key={a.id} id={id} ask={a} agent={agent} onStale={() => setStale(true)} canEdit={canEdit} />
        ))}
      </ul>
    </section>
  );
}

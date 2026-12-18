"use client";
// "Planejar vários" on Tasks and Notificações: the owner checks the rows that can be planned (Backlog and Todo tasks,
// Linear notifications), a bar at the bottom says what the click does, and "Planejar N" plans them one at a time, top
// to bottom (the actions planTaskAction and planNotification). On Tasks a ticket with a work order can be checked too:
// the bar pauses, stops or resumes the checked ones its action applies to (pauseTicketsAction, resumeTicketsAction). A task whose board has no repo for its team or project
// is asked: its row shows the repo choice. The selection survives the page's auto-refresh, loses the rows that left
// the list and goes when the page is left. PlanMany holds it and draws the bar; PickRow is one row of the list (its
// checkbox lane and its state during a run); SelectAll is a block's header checkbox. `canEdit` false (a visitor who may
// not write): no checkbox, no bar.
import Link from "next/link";
import { useRouter } from "next/navigation";
import { createContext, Fragment, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import { pauseTicketsAction, planNotification, planTaskAction, resumeTicketsAction } from "@/app/actions";
import { useI18n } from "@/components/i18n-provider";
import { RepoChoice } from "@/components/plan-task";
import { Button } from "@/components/ui/button";
import { planErrorText } from "@/components/work-order-actions";
import { allState, prune, runMany, type Pick, type Step } from "@/lib/plan-many";
import { href, taskHref, type LinkQuery } from "@/lib/query";
import { barAccount, type RowAction } from "@/lib/task-view";
import { cn } from "@/lib/utils";

// A row the page offers: its ticket (the checkbox's label) and what its action needs: a task's board, or a
// notification's id and, in a board's group, its board. `act` and `workOrder`: a ticket with a work order, which the bar
// pauses, stops or resumes instead of planning.
export type PlanPick = Pick & { ticket: string; id?: string; board?: string | null; act?: RowAction; workOrder?: string };
const ACTS = ["pause", "stop", "resume"] as const;
type Query = LinkQuery;

type Selection = {
  picks: Map<string, PlanPick>;
  selected: Set<string>;
  done: Map<string, string>; // key -> the work order's id
  errors: Map<string, string>; // key -> the error code of its last try
  asked: Map<string, string[]>; // key -> the repos its board knows: the row asks which one
  step: Step | null; // while a run goes
  queue: string[]; // the keys of that run
  query: Query;
  toggle: (keys: string[], on: boolean) => void;
  planned: (key: string, workOrder: string) => void; // an asked row planned in its chosen repo
};
const Ctx = createContext<Selection | null>(null);

type RowState = "idle" | "selected" | "waiting" | "running" | "done" | "error" | "asked";
function stateOf(s: Selection, key: string): RowState {
  if (s.done.has(key)) return "done";
  if (s.step?.running === key) return "running";
  if (s.asked.has(key)) return "asked";
  if (s.errors.has(key)) return "error";
  if (s.step && s.queue.includes(key)) return "waiting";
  return s.selected.has(key) ? "selected" : "idle";
}

const without = <V,>(m: Map<string, V>, keep: (k: string) => boolean) => new Map([...m].filter(([k]) => keep(k)));

// `accounts` and `boards` (Tasks): each board's account for a new plan (pickAccount, on the server) and its name, for
// the bar's "vão na conta" when every pick is of one board.
export function PlanMany({
  picks,
  canEdit,
  query,
  accounts = {},
  boards = {},
  children,
}: {
  picks: PlanPick[];
  canEdit: boolean;
  query: Query;
  accounts?: Record<string, string | null>;
  boards?: Record<string, string>;
  children: ReactNode;
}) {
  const { t } = useI18n();
  const router = useRouter();
  const [selected, setSelected] = useState(() => new Set<string>());
  const [done, setDone] = useState(() => new Map<string, string>());
  const [errors, setErrors] = useState(() => new Map<string, string>());
  const [asked, setAsked] = useState(() => new Map<string, string[]>());
  const [step, setStep] = useState<Step | null>(null);
  const [queue, setQueue] = useState<string[]>([]);
  const [acting, setActing] = useState(false);
  const [skipped, setSkipped] = useState(0);

  // A refresh that changed the rows: the ones that left leave the selection (and lose their done or failed mark).
  const keys = picks.map((p) => p.key);
  const [seen, setSeen] = useState(keys.join("\n"));
  if (seen !== keys.join("\n")) {
    const here = new Set(keys);
    setSeen(keys.join("\n"));
    setSelected(prune(selected, keys));
    setDone(without(done, (k) => here.has(k)));
    setErrors(without(errors, (k) => here.has(k)));
    setAsked(without(asked, (k) => here.has(k)));
  }

  if (!canEdit) return children;

  const toggle = (ks: string[], on: boolean) => {
    setSelected((s) => (on ? new Set([...s, ...ks]) : new Set([...s].filter((k) => !ks.includes(k)))));
    if (!on) setErrors((m) => without(m, (k) => !ks.includes(k)));
  };
  const checked = picks.filter((p) => selected.has(p.key)); // page order
  const chosen = checked.filter((p) => !p.act); // the ones to plan
  const busy = step !== null || acting;

  const planned = (key: string, workOrder: string) => {
    setAsked((m) => without(m, (k) => k !== key));
    setDone((m) => new Map([...m, [key, workOrder]]));
  };

  // One at a time, in page order. A done row leaves the selection, and so does an asked one (it shows its repo
  // choice); a failed one stays checked, with its error.
  const start = async () => {
    const ids = new Map<string, string>();
    setQueue(chosen.map((p) => p.key));
    setErrors((m) => without(m, (k) => !selected.has(k)));
    setAsked((m) => without(m, (k) => !selected.has(k)));
    await runMany(
      chosen,
      async (p) => {
        // A board group's notification goes to the board (its account is picked there); else to the row's account.
        const r =
          p.kind === "task" ? await planTaskAction({ id: p.ticket }) : await planNotification({ board: p.board ?? undefined, account: p.board ? undefined : p.account, id: p.id ?? "" });
        if ("id" in r) ids.set(p.key, r.id);
        return r;
      },
      (s) => {
        const ask = s.asked ?? [];
        setStep(s);
        setDone((m) => new Map([...m, ...s.done.map((k) => [k, ids.get(k) ?? ""] as const)]));
        setErrors((m) => new Map([...m, ...s.failed.map((f) => [f.key, f.error] as const)]));
        setAsked((m) => new Map([...m, ...ask.map((a) => [a.key, a.options] as const)]));
        setSelected((sel) => new Set([...sel].filter((k) => !s.done.includes(k) && !ask.some((a) => a.key === k))));
      },
    );
    setStep(null);
    setQueue([]);
    router.refresh();
  };

  // Pausar and Parar are one write, Retomar another; the ones it applied to leave the selection.
  const act = async (a: (typeof ACTS)[number]) => {
    const ps = checked.filter((p) => p.act === a);
    setActing(true);
    const send = a === "resume" ? resumeTicketsAction : pauseTicketsAction;
    const r = await send({ ids: ps.map((p) => p.workOrder ?? p.ticket) }).catch(() => ({ error: "network" }));
    const done = new Set("done" in r ? r.done : []);
    setSkipped(ps.length - done.size);
    setSelected((sel) => new Set([...sel].filter((k) => !ps.some((p) => p.key === k && done.has(p.workOrder ?? p.ticket)))));
    setActing(false);
    router.refresh();
  };

  const plural = (key: string, n: number, vars: Record<string, string> = {}) => t(`${key}.${n === 1 ? "one" : "other"}`, { n, ...vars });
  const retry = !busy && chosen.length > 0 && chosen.every((p) => errors.has(p.key));
  let label: ReactNode = null;
  let detail: ReactNode = null;
  const asking = step?.asked?.length ?? 0;
  if (step) {
    const planning = step.done.length + (step.running ? 1 : 0); // the Planners opened, and the one opening
    const vars: Record<string, number> = { running: planning, failed: step.failed.length, queued: step.total - planning - step.failed.length - asking };
    label = (
      <>
        {t("notifications.many.running", { i: Math.min(step.index + 1, step.total), n: step.total })}
        <span aria-hidden className="ml-2.5 inline-flex h-1 w-[120px] rounded-[2px] bg-muted align-middle">
          <span className="rounded-[2px] bg-primary" style={{ width: `${((step.done.length + step.failed.length) / Math.max(step.total, 1)) * 100}%` }} />
        </span>
      </>
    );
    // "1 planejando · 1 falhou · 1 na fila", the failures in red.
    detail = t("notifications.many.counts")
      .split(" · ")
      .map((part, i) => (
        <Fragment key={part}>
          {i > 0 && " · "}
          <span className={cn(part.includes("{failed}") && vars.failed > 0 && "text-destructive")}>{part.replace(/\{(\w+)\}/g, (_, k: string) => String(vars[k]))}</span>
        </Fragment>
      ));
    if (asking) detail = [detail, <Fragment key="asked"> · {plural("tasks.many.asked", asking)}</Fragment>];
  } else if (checked.length && checked.every((p) => p.kind === "task")) {
    // Tasks: the account the plans go to, when they are all of one board.
    const account = chosen.length ? barAccount(chosen, accounts) : null;
    const board = chosen[0]?.board;
    label = retry ? <span className="text-destructive">{plural("notifications.many.failed", chosen.length)}</span> : plural("notifications.many.selected", checked.length);
    detail =
      skipped > 0 ? (
        <span className="text-destructive">{plural("tasks.bar.skipped", skipped)}</span>
      ) : account && board ? (
        <>
          <span className="max-md:hidden">
            {t("tasks.many.account", { account: "\u0000", board: boards[board] ?? board })
              .split("\u0000")
              .flatMap((x, i) => [i > 0 && <span key={i} className="font-mono text-foreground">{account}</span>, x])}
          </span>
          <span className="md:hidden">{t("notifications.many.account", { account })}</span>
        </>
      ) : null;
  } else if (chosen.length) {
    const accountsOf = [...new Set(chosen.map((p) => p.account))];
    label = retry ? <span className="text-destructive">{plural("notifications.many.failed", chosen.length)}</span> : plural("notifications.many.selected", chosen.length);
    detail = accountsOf.length === 1 ? t("notifications.many.account", { account: accountsOf[0] }) : t("notifications.many.accounts", { n: accountsOf.length });
  }

  const clear = !busy && (
    <button type="button" onClick={() => (toggle([...selected], false), setSkipped(0))} className="px-1 text-[13px] leading-4 font-medium text-muted-foreground underline decoration-1 underline-offset-2 hover:text-foreground">
      {t("notifications.many.clear")}
    </button>
  );

  return (
    <Ctx.Provider value={{ picks: new Map(picks.map((p) => [p.key, p])), selected, done, errors, asked, step, queue, query, toggle, planned }}>
      {children}
      {(busy || checked.length > 0) && (
        // Below md fixed 12 px above the tab bar (this box keeps its room at the end of the list); from md it floats at
        // the bottom of the main column.
        <div className="h-[60px] md:sticky md:bottom-6 md:z-10 md:h-auto">
          <div className="fixed inset-x-3 bottom-[76px] z-20 flex items-center gap-2.5 rounded-[12px] border bg-background py-2.5 pr-2.5 pl-3.5 shadow-[0_8px_24px_#0a0a0a1a,0_1px_2px_#0a0a0a0f] md:static md:h-14 md:gap-4 md:rounded-[10px] md:py-0 md:pr-3 md:pl-5 md:shadow-[0_8px_24px_#0a0a0a14,0_1px_2px_#0a0a0a0f]">
            <div role="status" className="flex min-w-0 grow flex-col gap-0.5 md:flex-row md:items-baseline md:gap-2.5">
              <div className="flex items-baseline gap-2.5">
                <p className="text-sm leading-5 font-semibold whitespace-nowrap">{label}</p>
                <span className="flex md:hidden">{clear}</span>
              </div>
              <p className="truncate text-xs leading-4 text-muted-foreground md:text-[13px] md:leading-5">{detail}</p>
            </div>
            <span className="flex max-md:hidden">{clear}</span>
            {ACTS.map(
              (a) =>
                checked.some((p) => p.act === a) && (
                  <Button key={a} variant="outline" disabled={busy} onClick={() => act(a)} className="h-9 rounded-sm px-3.5 text-[13px] leading-4 md:h-8">
                    {t(`tasks.bar.${a}`)}
                  </Button>
                ),
            )}
            {(chosen.length > 0 || step) && (
              <Button disabled={busy} onClick={start} className="h-9 rounded-sm px-3.5 text-[13px] leading-4 md:h-8">
                {step ? t("notifications.planning") : t(retry ? "notifications.many.retry" : "notifications.many.plan", { n: chosen.length })}
              </Button>
            )}
          </div>
        </div>
      )}
    </Ctx.Provider>
  );
}

// A native checkbox drawn as the design's: 16 px, a check or a dash (`mixed`), in a 28 px tall hit area.
function Box({ checked, mixed = false, disabled, label, onChange, className }: { checked: boolean; mixed?: boolean; disabled: boolean; label: string; onChange: (on: boolean) => void; className?: string }) {
  const ref = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (ref.current) ref.current.indeterminate = mixed;
  }, [mixed]);
  return (
    <label className={cn("relative flex h-7 shrink-0 cursor-pointer items-center has-disabled:cursor-default", className)}>
      <input
        ref={ref}
        type="checkbox"
        checked={checked}
        disabled={disabled}
        aria-label={label}
        onChange={(e) => onChange(e.target.checked)}
        className="peer size-4 shrink-0 cursor-pointer appearance-none rounded-[4px] border border-ring bg-background outline-none checked:border-primary checked:bg-primary indeterminate:border-primary indeterminate:bg-primary focus-visible:ring-3 focus-visible:ring-ring/50 disabled:cursor-default"
      />
      <svg aria-hidden viewBox="0 0 12 12" className="pointer-events-none absolute top-1/2 left-0.5 hidden size-3 -translate-y-1/2 text-primary-foreground peer-checked:block">
        <path d="M2.5 6.2l2.3 2.3 4.7-5" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" />
      </svg>
      <span aria-hidden className="pointer-events-none absolute top-1/2 left-1 hidden h-0.5 w-2 -translate-y-1/2 rounded-[1px] bg-primary-foreground peer-indeterminate:block" />
    </label>
  );
}

// The header checkbox of an account's assigned block: all, none or mixed; it covers only that block's rows.
export function SelectAll({ keys, label }: { keys: string[]; label: string }) {
  const s = useContext(Ctx);
  if (!s) return null;
  const open = keys.filter((k) => !s.done.has(k));
  if (!open.length) return <span className="w-5 shrink-0" />;
  const state = allState(open, s.selected);
  return <Box className="w-5" checked={state === "all"} mixed={state === "some"} disabled={s.step !== null} label={label} onChange={(on) => s.toggle(open, on)} />;
}

const NOTE = "truncate text-xs leading-4";

// One row of the list: the checkbox lane (the owner's; empty for a row that cannot be planned), the first line `lead`
// (dot, id, date), the `title`, the second line `note`, from md the columns `cols`, and the `action`. During a run the
// row shows its state; an asked task row shows its repo choice in place of the action. `className`: the row's own look
// (its height, the amber of a row that needs the user); `inset`: below md, how far the lines under `lead` start (they
// line up with its text); `href`: a click on the row (not on one of its controls) opens it.
export function PickRow({
  pick,
  canEdit,
  lead,
  title,
  note,
  cols,
  action,
  className,
  inset,
  href: open,
}: {
  pick: string | null;
  canEdit: boolean;
  lead: ReactNode;
  title: ReactNode;
  note: ReactNode;
  cols?: ReactNode;
  action: ReactNode;
  className?: string;
  inset?: string;
  href?: string;
}) {
  const { t } = useI18n();
  const router = useRouter();
  const s = useContext(Ctx);
  const p = pick ? s?.picks.get(pick) : undefined;
  const state = s && p ? stateOf(s, p.key) : "idle";
  const pending = state === "waiting" || state === "running";
  const indent = inset ?? (canEdit ? "pl-[52px]" : "pl-6");
  const line =
    state === "done" ? (
      <p className={cn(NOTE, "font-medium text-success")}>{t("notifications.many.row.done")}</p>
    ) : state === "error" ? (
      <p role="alert" className="text-xs leading-4 font-medium wrap-anywhere text-destructive md:truncate">
        {t("notifications.many.row.failed", { error: planErrorText(t, s!.errors.get(p!.key)!) })}
      </p>
    ) : state === "running" ? (
      <p className={cn(NOTE, "text-muted-foreground")}>{t("notifications.planning")}</p>
    ) : state === "asked" ? (
      <p className={cn(NOTE, "font-medium text-[#B45309]")}>{t("tasks.many.row.asked")}</p>
    ) : state === "waiting" ? (
      <p className={cn(NOTE, "text-muted-foreground")}>
        {t("notifications.many.row.queued")}
        {note && <> · {note}</>}
      </p>
    ) : (
      note && <p className={cn(NOTE, "text-muted-foreground")}>{note}</p>
    );

  return (
    <div
      onClick={(e) => {
        if (open && !(e.target as HTMLElement).closest("a,button,input,select,label")) router.push(open);
      }}
      className={cn(
        "flex flex-col gap-1 border-t py-3 md:h-[60px] md:flex-row md:items-center md:gap-0 md:py-0",
        open && "cursor-pointer hover:bg-muted/50",
        className,
        (state === "selected" || pending) && "bg-muted",
        state === "error" && "bg-destructive/6",
      )}
    >
      <div className="flex items-center md:contents">
        {canEdit && (
          <span className={cn("flex w-7 shrink-0", state === "waiting" && "opacity-40")}>
            {s && p && state !== "done" && <Box className="w-7" checked={s.selected.has(p.key)} disabled={s.step !== null} label={p.ticket} onChange={(on) => s.toggle([p.key], on)} />}
          </span>
        )}
        {lead}
      </div>
      <div className={cn("flex min-w-0 grow flex-col gap-0.5 md:pr-4 md:pl-0", indent)}>
        {title}
        {line}
      </div>
      {cols}
      <div
        className={cn(
          // A repo choice (an asked task) widens it; the title gives the room.
          "flex pt-1 empty:hidden md:w-auto md:min-w-[150px] md:shrink-0 md:justify-end md:pt-0 md:pl-0 md:empty:flex",
          indent,
          pending && "pointer-events-none opacity-40",
        )}
      >
        {state === "asked" ? (
          <RepoChoice id={p!.ticket} options={s!.asked.get(p!.key)!} canEdit={canEdit} onPlanned={(w) => s!.planned(p!.key, w)} className="md:pr-4" />
        ) : state === "done" ? (
          <Link
            href={href(taskHref(s!.done.get(p!.key) || p!.ticket), s!.query)}
            prefetch={false}
            className="flex h-[30px] items-center rounded-md border border-border px-3 text-[13px] leading-4 font-medium whitespace-nowrap hover:bg-muted"
          >
            {t("notifications.open")}
          </Link>
        ) : (
          action
        )}
      </div>
    </div>
  );
}

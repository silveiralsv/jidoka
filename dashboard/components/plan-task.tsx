"use client";
// Planejar of one task (a Tasks row, the task page): planTaskAction({ id }) opens its Planner on the board's account.
// A task of a team or project its board has no repo for asks which one (RepoChoice): the repos the board knows, or
// another folder; the board remembers the choice for the next task of that team or project. An org board never asks
// (lib/plan-task.ts): its Planner picks the repo. `canEdit` false (a visitor who may not write): disabled.
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { planTaskAction } from "@/app/actions";
import { call } from "@/components/chat-client";
import { useI18n } from "@/components/i18n-provider";
import { Button } from "@/components/ui/button";
import { planErrorText } from "@/components/work-order-actions";
import { cn } from "@/lib/utils";

const base = (path: string) => path.split("/").at(-1) || path;
const FIELD = "h-[30px] min-w-0 rounded-sm border bg-background px-2 font-mono text-[13px] leading-4 outline-none focus-visible:border-foreground";

function Failure({ error }: { error: string | null }) {
  const { t } = useI18n();
  if (!error) return null;
  return (
    <p role="alert" className="text-xs leading-4 text-destructive">
      {error === "unknown_repo" ? t("tasks.repo.invalid") : planErrorText(t, error)}
    </p>
  );
}

// "Em qual repo?": one of `options`, or another folder; Planejar aqui plans the task there. `onPlanned`: the work
// order's id, after the plan opened.
export function RepoChoice({
  id,
  options,
  canEdit,
  onPlanned,
  className,
}: {
  id: string;
  options: string[];
  canEdit: boolean;
  onPlanned?: (workOrder: string) => void;
  className?: string;
}) {
  const { t } = useI18n();
  const router = useRouter();
  const [repo, setRepo] = useState(options[0] ?? "");
  const [other, setOther] = useState(options.length === 0);
  const [path, setPath] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const chosen = other ? path.trim() : repo;
  const plan = () =>
    start(async () => {
      const r = await call(() => planTaskAction({ id, repo: chosen }));
      if ("error" in r) return setError(r.error);
      if ("needs" in r) return setError("unknown_repo");
      onPlanned?.(r.id);
      router.refresh();
    });
  return (
    <div className={cn("flex w-full min-w-0 flex-col gap-1.5", className)}>
      <form
        className="flex min-w-0 flex-wrap items-center gap-1.5 md:flex-nowrap md:justify-end"
        onSubmit={(e) => {
          e.preventDefault();
          if (chosen) plan();
        }}
      >
        <label className="text-xs leading-4 font-medium whitespace-nowrap">{t("tasks.repo.title")}</label>
        {options.length > 0 && (
          <select
            value={other ? "" : repo}
            disabled={!canEdit || pending}
            onChange={(e) => {
              setOther(e.target.value === "");
              if (e.target.value) setRepo(e.target.value);
            }}
            className={cn(FIELD, "max-w-[160px]")}
            aria-label={t("tasks.repo.title")}
          >
            {options.map((o) => (
              <option key={o} value={o} title={o}>
                {base(o)}
              </option>
            ))}
            <option value="">{t("tasks.repo.other")}</option>
          </select>
        )}
        {other && (
          <input
            value={path}
            onChange={(e) => setPath(e.target.value)}
            disabled={!canEdit || pending}
            placeholder={t("tasks.repo.other")}
            aria-label={t("tasks.repo.other")}
            autoComplete="off"
            spellCheck={false}
            className={cn(FIELD, "w-[180px]")}
          />
        )}
        <Button type="submit" disabled={!canEdit || pending || !chosen} className="h-[30px] rounded-sm px-3 text-[13px] leading-4">
          {pending ? t("notifications.planning") : t("tasks.repo.plan")}
        </Button>
      </form>
      <Failure error={error} />
    </div>
  );
}

// The Planejar button. `strong`: filled (a Todo task, the next natural step); else outlined (Backlog).
export function PlanTask({ id, canEdit, strong = true, className }: { id: string; canEdit: boolean; strong?: boolean; className?: string }) {
  const { t } = useI18n();
  const router = useRouter();
  const [asked, setAsked] = useState<string[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  if (asked) return <RepoChoice id={id} options={asked} canEdit={canEdit} className={className} />;
  const plan = () =>
    start(async () => {
      setError(null);
      const r = await call(() => planTaskAction({ id }));
      if ("error" in r) return setError(r.error);
      if ("needs" in r) return setAsked(r.options);
      router.refresh();
    });
  return (
    <div className={cn("flex flex-col gap-1 md:items-end", className)}>
      <Button
        variant={strong ? "default" : "outline"}
        disabled={!canEdit || pending}
        title={canEdit ? undefined : t("notifications.assigned.error.forbidden")}
        onClick={plan}
        className="h-8 w-fit rounded-sm px-3 text-[13px] leading-4 md:h-[30px]"
      >
        {pending ? t("notifications.planning") : t("tasks.plan")}
      </Button>
      <Failure error={error} />
    </div>
  );
}

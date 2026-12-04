"use client";
// The rows of the Settings tab: per repo, a select of the skills (or the default pr-watch), and Undo / Save when the
// choice differs from what is saved. Below md each row is a card. The save is a server action.
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { saveSetting } from "@/app/actions";
import { useI18n } from "@/components/i18n-provider";
import { Button } from "@/components/ui/button";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import type { Skill } from "@/lib/settings";
import { cn } from "@/lib/utils";

// `leads`: the live CTO's running Leads; null when the repo has no live CTO. `changed`: "changed <when>", or null.
export type SettingsRow = { repo: string; leads: number | null; skill: string | null; changed: string | null };
type Result = { ok: true; notified: boolean } | { error: string };

export function SettingsRows({ rows, skills, canEdit }: { rows: SettingsRow[]; skills: Skill[]; canEdit: boolean }) {
  return rows.map((r) => <Row key={r.repo} row={r} skills={skills} canEdit={canEdit} />);
}

function Row({ row, skills, canEdit }: { row: SettingsRow; skills: Skill[]; canEdit: boolean }) {
  const { t, fmt } = useI18n();
  const router = useRouter();
  const live = row.leads !== null;
  // `base`: what is saved, as this row knows it. A new server value (a refresh) is followed unless the row has a change.
  const [seen, setSeen] = useState(row.skill);
  const [base, setBase] = useState(row.skill);
  const [draft, setDraft] = useState(row.skill);
  if (row.skill !== seen) {
    setSeen(row.skill);
    setBase(row.skill);
    if (draft === base) setDraft(row.skill);
  }
  const dirty = draft !== base;
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);
  const [pending, start] = useTransition();

  const save = () =>
    start(async () => {
      let r: Result;
      try {
        r = await saveSetting({ repo: row.repo, skill: draft });
      } catch {
        r = { error: "network" };
      }
      if ("error" in r) return setError(r.error);
      setError(null);
      setBase(draft);
      setDone(r.notified ? t("settings.saved.notified", { time: fmt.time(new Date()) }) : t(live ? "settings.saved.notNotified" : "settings.saved.noCto"));
      router.refresh();
    });

  const skill = draft === null ? null : skills.find((s) => s.name === draft);
  const description =
    draft === null ? t(live ? "settings.defaultDescription" : "settings.noCtoHint") : skill ? skill.description : t("settings.missingSkill");
  const status = done ?? row.changed ?? t("settings.never");
  // Below md the line under the select is the status once there is one, and the description while the row has a change.
  const phoneStatus = !dirty && (done ?? row.changed);
  const ctoText = !live ? t("settings.cto.none") : row.leads ? t(row.leads === 1 ? "settings.cto.lead" : "settings.cto.leads", { n: row.leads }) : t("settings.cto.live");
  // A saved skill that is not installed anymore stays in the list, so the select still shows it.
  const names = [...skills.map((s) => s.name), ...[base, draft].filter((n): n is string => n !== null && !skills.some((s) => s.name === n))];
  const items = [{ value: null, label: t("settings.default") }, ...[...new Set(names)].map((n) => ({ value: n, label: `/${n}` }))];

  return (
    <div
      className={cn(
        "flex flex-col gap-2 rounded-xl border p-3.5 md:flex-row md:items-center md:gap-5 md:rounded-none md:border-0 md:border-b md:border-neutral-100 md:px-5 md:py-4 md:last:border-b-0",
        dirty && "border-2 border-auto bg-blue-50 p-[13px] md:px-5 md:py-4",
      )}
    >
      <div className="flex items-center justify-between gap-2 md:w-[200px] md:shrink-0 md:flex-col md:items-start md:justify-start md:gap-0.5">
        <span className="font-mono text-sm leading-[18px] font-medium wrap-anywhere">{row.repo}</span>
        <span className={cn("flex items-center gap-1.5 text-xs leading-4", live ? "text-green-700 md:text-muted-foreground" : "text-muted-foreground")}>
          <span className={cn("hidden size-1.5 shrink-0 rounded-full md:inline-block", live ? "bg-success" : "border border-neutral-400")} aria-hidden />
          {ctoText}
        </span>
      </div>

      <div className="flex min-w-0 flex-col gap-2 md:grow md:gap-1">
        <Select items={items} value={draft} onValueChange={(v) => setDraft(v as string | null)} disabled={!canEdit || pending}>
          <SelectTrigger
            aria-label={`${t("settings.onPrOpen.title")} · ${row.repo}`}
            className={cn(
              "w-full rounded-md bg-background px-3 text-[13px] leading-4 data-[size=default]:h-10 md:data-[size=default]:h-9",
              draft === null ? "text-neutral-600" : "font-mono text-foreground",
              dirty && "md:border-2 md:border-auto",
            )}
          >
            <SelectValue>
              {(v: string | null) =>
                v === null ? (
                  <>
                    <span className="md:hidden">{t("settings.defaultShort")}</span>
                    <span className="hidden md:inline">{t("settings.default")}</span>
                  </>
                ) : (
                  `/${v}`
                )
              }
            </SelectValue>
          </SelectTrigger>
          <SelectContent>
            {items.map((i) => (
              <SelectItem key={i.value ?? ""} value={i.value} className={cn("text-[13px]", i.value !== null && "font-mono")}>
                {i.label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <p className={cn("text-xs leading-4 text-muted-foreground", dirty && "max-md:text-neutral-600", phoneStatus && "max-md:hidden")}>{description}</p>
        {phoneStatus && <p className="text-xs leading-4 text-muted-foreground md:hidden">{phoneStatus}</p>}
        {error && (
          <p role="alert" className="text-xs leading-4 text-destructive">
            {t(`settings.error.${error}`)}
          </p>
        )}
      </div>

      <div className={cn("flex gap-2 md:w-[180px] md:shrink-0 md:justify-end", !dirty && "max-md:hidden")}>
        {dirty ? (
          <>
            <Button variant="outline" disabled={pending} onClick={() => setDraft(base)} className="h-10 flex-1 rounded-md bg-background md:h-8 md:flex-none md:px-3 md:text-[13px]">
              {t("settings.undo")}
            </Button>
            <Button disabled={pending} onClick={save} className="h-10 flex-1 rounded-md md:h-8 md:flex-none md:px-3 md:text-[13px]">
              {t("settings.save")}
            </Button>
          </>
        ) : (
          <p className="text-right text-xs leading-4 text-muted-foreground">{status}</p>
        )}
      </div>
    </div>
  );
}

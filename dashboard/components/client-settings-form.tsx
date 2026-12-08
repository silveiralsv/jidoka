"use client";
// The settings of one client (an account): its command, its repos, its Linear and Shortcut tokens, auto intake, chats in parallel and,
// per repo, the skill a Lead runs when a PR opens. Each control saves on change through its server action and shows
// "saved" or the error next to it; a switch or a select shows the new value while it saves and goes back on an error.
// A token is only sent: the input is a password field, emptied after each save, and no token ever comes back.
import { useRouter } from "next/navigation";
import { startTransition, useOptimistic, useState, useTransition } from "react";
import {
  clearLinearTokenSetting,
  clearShortcutTokenSetting,
  saveClientSettings,
  saveLinearTokenSetting,
  saveRepoSkillSetting,
  saveShortcutTokenSetting,
} from "@/app/actions";
import { useI18n } from "@/components/i18n-provider";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { canAutoIntake } from "@/lib/auto-intake";
import type { AccountSettings, Skill } from "@/lib/client-settings";
import { cn } from "@/lib/utils";

type Result = { ok: true; workspace?: string } | { error: string };

// One save at a time per control: `optimistic` runs first, inside the transition; a save that lands refreshes the page.
function useSave() {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [result, setResult] = useState<Result | null>(null);
  const run = (save: () => Promise<Result>, optimistic?: () => void) =>
    start(async () => {
      optimistic?.();
      let r: Result;
      try {
        r = await save();
      } catch {
        r = { error: "network" };
      }
      startTransition(() => {
        setResult(r);
        if (!("error" in r)) router.refresh();
      });
    });
  return { pending, result, run };
}

// "Saved", or the error: the control's own message (settings.<scope>.error.<code>) when it has one.
function Outcome({ result, scope, ok }: { result: Result | null; scope?: string; ok?: string }) {
  const { t } = useI18n();
  if (!result) return null;
  if ("ok" in result) return <span className="text-xs leading-4 text-muted-foreground">{ok ?? t("settings.saved")}</span>;
  const own = `settings.${scope}.error.${result.error}`;
  return (
    <span role="alert" className="text-xs leading-4 text-destructive">
      {scope && t(own) !== own ? t(own) : t(`settings.error.${result.error}`)}
    </span>
  );
}

function Row({ label, hint, children, className }: { label: string; hint: string; children: React.ReactNode; className?: string }) {
  return (
    <div className={cn("flex flex-col gap-2.5 border-b py-3.5 md:min-h-14 md:flex-row md:items-center md:gap-0 md:py-3", className)}>
      <div className="flex flex-col gap-0.5 md:w-[240px] md:shrink-0 md:pr-4">
        <span className="text-sm leading-5 font-medium">{label}</span>
        <span className="text-xs leading-4 text-muted-foreground">{hint}</span>
      </div>
      <div className="flex min-w-0 grow flex-wrap items-center gap-x-2.5 gap-y-1.5">{children}</div>
    </div>
  );
}

const BOX = "flex h-8 min-w-0 items-center rounded-md border px-2.5 font-mono text-[13px] leading-4";

export function ClientSettingsForm({ account: a, skills, canEdit, home }: { account: AccountSettings; skills: Skill[]; canEdit: boolean; home: string }) {
  const { t } = useI18n();
  return (
    <div className="flex w-full max-w-[720px] min-w-0 flex-col">
      <Row label={t("settings.account.label")} hint={t("settings.account.hint")}>
        <span className={BOX}>
          <span className="truncate">{a.name}</span>
        </span>
      </Row>
      <Repos a={a} canEdit={canEdit} home={home} />
      <TrackerToken tracker="linear" a={a} canEdit={canEdit} />
      <TrackerToken tracker="shortcut" a={a} canEdit={canEdit} />
      <AutoIntake a={a} canEdit={canEdit} />
      <MaxParallel a={a} canEdit={canEdit} />
      <OnPrOpen a={a} skills={skills} canEdit={canEdit} />
    </div>
  );
}

function Repos({ a, canEdit, home }: { a: AccountSettings; canEdit: boolean; home: string }) {
  const { t } = useI18n();
  const { pending, result, run } = useSave();
  const [path, setPath] = useState("");
  const tilde = (p: string) => (home && p.startsWith(`${home}/`) ? `~${p.slice(home.length)}` : p);
  const save = (repos: string[], after?: () => void) =>
    run(async () => {
      const r = await saveClientSettings({ account: a.name, repos });
      if ("ok" in r) after?.();
      return r;
    });

  return (
    <Row label={t("settings.repos.label")} hint={t("settings.repos.hint")} className="md:items-start md:py-4">
      <div className="flex w-full min-w-0 flex-col gap-2">
        {a.repos.length ? (
          <ul className="flex flex-col">
            {a.repos.map((r) => (
              <li key={r.path} className="flex min-h-8 items-center justify-between gap-3">
                <span className="truncate font-mono text-[13px] leading-4" title={r.path}>
                  {tilde(r.path)}
                </span>
                {a.saved.includes(r.path) ? (
                  <Button
                    variant="ghost"
                    size="sm"
                    disabled={!canEdit || pending}
                    onClick={() => save(a.saved.filter((p) => p !== r.path))}
                    className="h-7 shrink-0 px-2 text-xs text-muted-foreground"
                  >
                    {t("settings.repos.remove")}
                  </Button>
                ) : (
                  <span className="shrink-0 text-xs leading-4 text-muted-foreground">{t("settings.repos.fromHistory")}</span>
                )}
              </li>
            ))}
          </ul>
        ) : (
          <span className="text-[13px] leading-5 text-muted-foreground">{t("settings.repos.empty")}</span>
        )}
        <form
          className="flex min-w-0 gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            if (path.trim()) save([...a.saved, path.trim()], () => setPath(""));
          }}
        >
          <Input
            value={path}
            onChange={(e) => setPath(e.target.value)}
            placeholder={t("settings.repos.placeholder")}
            aria-label={t("settings.repos.placeholder")}
            disabled={!canEdit || pending}
            autoComplete="off"
            spellCheck={false}
            className="h-8 min-w-0 rounded-md font-mono text-[13px] md:text-[13px]"
          />
          <Button type="submit" variant="outline" disabled={!canEdit || pending || !path.trim()} className="h-8 rounded-md px-3 text-[13px]">
            {t("settings.repos.add")}
          </Button>
        </form>
        <Outcome result={result} scope="repos" />
      </div>
    </Row>
  );
}

const TOKEN_ACTIONS = {
  linear: { save: saveLinearTokenSetting, clear: clearLinearTokenSetting },
  shortcut: { save: saveShortcutTokenSetting, clear: clearShortcutTokenSetting },
};

// The token row of one tracker: its texts are `settings.<tracker>.*`, its actions the tracker's save and clear.
function TrackerToken({ tracker, a, canEdit }: { tracker: keyof typeof TOKEN_ACTIONS; a: AccountSettings; canEdit: boolean }) {
  const { t } = useI18n();
  const { pending, result, run } = useSave();
  const [editing, setEditing] = useState(false);
  const { set, last4, workspace, problem } = a[tracker];
  const { save, clear } = TOKEN_ACTIONS[tracker];
  const k = (key: string) => `settings.${tracker}.${key}`;
  const okText = result && "ok" in result ? (result.workspace ? t(k("saved"), { workspace: result.workspace }) : t(k("removed"))) : undefined;

  return (
    <Row label={t(k("label"))} hint={t(k("hint"))} className="md:min-h-[72px]">
      {set && !editing ? (
        <>
          <span className={BOX}>••••••••{last4 ?? ""}</span>
          <span className="flex items-center gap-1.5 text-xs leading-4 text-muted-foreground">
            <span className={cn("size-1.5 shrink-0 rounded-full", workspace ? "bg-success" : "bg-neutral-300")} aria-hidden />
            {workspace ?? t(k("noWorkspace"))}
          </span>
          <span className="flex gap-1">
            <Button variant="ghost" size="sm" disabled={!canEdit || pending} onClick={() => setEditing(true)} className="h-7 px-2 text-[13px]">
              {t(k("change"))}
            </Button>
            <Button
              variant="ghost"
              size="sm"
              disabled={!canEdit || pending}
              onClick={() => run(() => clear({ account: a.name }))}
              className="h-7 px-2 text-[13px] text-muted-foreground"
            >
              {t(k("remove"))}
            </Button>
          </span>
        </>
      ) : (
        <form
          className="flex w-full min-w-0 gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            const token = String(new FormData(e.currentTarget).get("token") ?? "");
            e.currentTarget.reset();
            run(async () => {
              const r = await save({ account: a.name, token });
              if ("ok" in r) setEditing(false);
              return r;
            });
          }}
        >
          <Input
            name="token"
            type="password"
            autoComplete="off"
            spellCheck={false}
            placeholder={t(k("placeholder"))}
            aria-label={t(k("label"))}
            disabled={!canEdit || pending}
            className="h-8 min-w-0 rounded-md font-mono text-[13px] md:max-w-[280px] md:text-[13px]"
          />
          <Button type="submit" disabled={!canEdit || pending} className="h-8 rounded-md px-3 text-[13px]">
            {t(k("save"))}
          </Button>
          {set && (
            <Button type="button" variant="ghost" disabled={pending} onClick={() => setEditing(false)} className="h-8 px-2 text-[13px]">
              {t(k("cancel"))}
            </Button>
          )}
        </form>
      )}
      {problem && <span className="basis-full text-xs leading-4 text-[#B45309]">{t(k(problem))}</span>}
      {result && (
        <span className="basis-full">
          <Outcome result={result} scope={tracker} ok={okText} />
        </span>
      )}
    </Row>
  );
}

function AutoIntake({ a, canEdit }: { a: AccountSettings; canEdit: boolean }) {
  const { t } = useI18n();
  const { pending, result, run } = useSave();
  const [on, setOn] = useOptimistic(a.autoIntake);
  // The watch needs a Linear or Shortcut token and a repo of the account's own settings; turning it off is always allowed.
  const blocked = !on && !canAutoIntake(a);
  return (
    <Row label={t("settings.autoIntake.label")} hint={t("settings.autoIntake.hint")} className="md:min-h-16">
      <Switch
        checked={on}
        disabled={!canEdit || pending || blocked}
        aria-label={t("settings.autoIntake.label")}
        onCheckedChange={(v) => run(() => saveClientSettings({ account: a.name, autoIntake: v }), () => setOn(v))}
        className="data-[size=default]:h-5 data-[size=default]:w-9"
      />
      <span className={cn("text-[13px] leading-[18px]", blocked ? "text-muted-foreground" : "text-neutral-700")}>
        {blocked ? t("settings.autoIntake.needs") : t("settings.autoIntake.on")}
      </span>
      <Outcome result={result} />
    </Row>
  );
}

function MaxParallel({ a, canEdit }: { a: AccountSettings; canEdit: boolean }) {
  const { t } = useI18n();
  const { pending, result, run } = useSave();
  const [n, setN] = useOptimistic(a.maxParallel);
  const values = Array.from({ length: 10 }, (_, i) => i + 1);
  return (
    <Row label={t("settings.maxParallel.label")} hint={t("settings.maxParallel.hint")}>
      <Select
        items={values.map((v) => ({ value: v, label: String(v) }))}
        value={n}
        onValueChange={(v) => run(() => saveClientSettings({ account: a.name, maxParallel: Number(v) }), () => setN(Number(v)))}
        disabled={!canEdit || pending}
      >
        <SelectTrigger aria-label={t("settings.maxParallel.label")} className="h-8 min-w-16 rounded-md px-3 font-mono text-[13px]">
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          {values.map((v) => (
            <SelectItem key={v} value={v} className="font-mono text-[13px]">
              {v}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
      <Outcome result={result} />
    </Row>
  );
}

function OnPrOpen({ a, skills, canEdit }: { a: AccountSettings; skills: Skill[]; canEdit: boolean }) {
  const { t } = useI18n();
  return (
    <section className="flex flex-col gap-1 pt-5">
      <h2 className="text-sm leading-5 font-medium">{t("settings.onPrOpen.title")}</h2>
      <p className="pb-2 text-xs leading-4 text-muted-foreground">{t("settings.onPrOpen.hint")}</p>
      {a.repos.length ? (
        <div className="flex flex-col border-b">
          {a.repos.map((r) => (
            <RepoSkill key={r.path} repo={r} skills={skills} canEdit={canEdit} />
          ))}
        </div>
      ) : (
        <p className="border-t py-3 text-[13px] leading-5 text-muted-foreground">{t("settings.onPrOpen.empty")}</p>
      )}
    </section>
  );
}

function RepoSkill({ repo, skills, canEdit }: { repo: AccountSettings["repos"][number]; skills: Skill[]; canEdit: boolean }) {
  const { t } = useI18n();
  const { pending, result, run } = useSave();
  const [skill, setSkill] = useOptimistic(repo.skill);
  // A saved skill that is not installed any more stays in the list, so the select still shows it.
  const names = [...new Set([...skills.map((s) => s.name), ...(repo.skill ? [repo.skill] : [])])];
  const items = [{ value: null, label: t("settings.onPrOpen.none") }, ...names.map((n) => ({ value: n, label: `/${n}` }))];
  return (
    <div className="flex flex-col gap-2 border-t py-2.5 md:h-12 md:flex-row md:items-center md:gap-0 md:py-0">
      <span className="truncate font-mono text-[13px] leading-4 md:w-[240px] md:shrink-0 md:pr-4" title={repo.path}>
        {repo.name}
      </span>
      <div className="flex min-w-0 flex-wrap items-center gap-2.5">
        <Select
          items={items}
          value={skill}
          onValueChange={(v) => {
            const next = (v as string | null) ?? null;
            run(() => saveRepoSkillSetting({ repo: repo.path, skill: next }), () => setSkill(next));
          }}
          disabled={!canEdit || pending}
        >
          <SelectTrigger
            aria-label={`${t("settings.onPrOpen.title")} · ${repo.name}`}
            className={cn("h-8 max-w-full rounded-md px-2.5 text-[13px]", skill === null ? "text-muted-foreground" : "border-foreground font-mono text-foreground")}
          >
            <SelectValue />
          </SelectTrigger>
          <SelectContent alignItemWithTrigger={false} align="start" className="w-64">
            {items.map((i) => (
              <SelectItem key={i.value ?? ""} value={i.value} className={cn("text-[13px]", i.value !== null && "font-mono")}>
                {i.label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <Outcome result={result} />
      </div>
    </div>
  );
}

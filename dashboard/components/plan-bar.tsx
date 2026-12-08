"use client";
// The "Planejar" bar of the Work orders list: paste a link (resolvePlanLink says what it is and which account it
// suggests), pick model and effort, the client (an account, with its week usage) and, when that account has more than
// one, the repo; Planejar creates the work order and opens its page. Below md the controls are stacked, and the
// page's "Planejar" button shows them. `canEdit` false (a visitor who may not write): the bar is disabled and says why.
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useEffectEvent, useRef, useState, useTransition } from "react";
import { planLink, resolvePlanLink } from "@/app/actions";
import { useI18n } from "@/components/i18n-provider";
import { Button } from "@/components/ui/button";
import { Select, SelectContent, SelectGroup, SelectItem, SelectLabel, SelectTrigger, SelectValue } from "@/components/ui/select";
import { workOrderHref } from "@/components/work-order-row";
import type { PlanLink } from "@/lib/plan-link";
import { parseShortcutUrl } from "@/lib/shortcut";
import { cn } from "@/lib/utils";

export type PlanAccount = { name: string; repos: string[]; week: number | null; workspace: string | null };

const MODELS = ["opus", "sonnet", "haiku"];
const base = (path: string) => path.split("/").at(-1) ?? path;
const PILL = "h-[30px] gap-1.5 rounded-md border-0 bg-muted px-2.5 text-[13px] leading-4 data-[size=default]:h-[30px] [&_svg:not([class*='size-'])]:size-3";

export function PlanBar({
  accounts,
  efforts,
  initialUrl = "",
  initialAccount = null,
  canEdit,
  className,
}: {
  accounts: PlanAccount[];
  efforts: readonly string[];
  initialUrl?: string;
  initialAccount?: string | null;
  canEdit: boolean;
  className?: string;
}) {
  const { t, fmt } = useI18n();
  const router = useRouter();
  const first = accounts.find((a) => a.name === initialAccount) ?? accounts.find((a) => a.repos.length) ?? accounts[0];
  const [url, setUrl] = useState(initialUrl);
  const [link, setLink] = useState<PlanLink | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [resolving, setResolving] = useState(false);
  const [model, setModel] = useState("opus");
  const [effort, setEffort] = useState("high");
  const [account, setAccount] = useState<string | null>(first?.name ?? null);
  const [repo, setRepo] = useState<string | null>(first?.repos[0] ?? null);
  const [pending, start] = useTransition();
  const seq = useRef(0); // the newest lookup; an older answer is dropped
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);

  const chosen = accounts.find((a) => a.name === account) ?? null;
  const pick = (name: string) => {
    setAccount(name);
    setRepo(accounts.find((a) => a.name === name)?.repos[0] ?? null);
  };

  const resolve = async (value: string) => {
    const n = ++seq.current;
    setResolving(true);
    let r: PlanLink | { error: string };
    try {
      r = await resolvePlanLink({ url: value });
    } catch {
      r = { error: "network" };
    }
    if (n !== seq.current) return;
    setResolving(false);
    if ("error" in r) {
      setLink(null);
      setError(r.error);
      return;
    }
    setError(null);
    setLink(r);
    if (r.suggestedAccount && accounts.some((a) => a.name === r.suggestedAccount)) pick(r.suggestedAccount);
  };

  // A link from the Notificações page (?plan=) is read once, as if pasted.
  const resolveInitial = useEffectEvent(() => resolve(initialUrl));
  useEffect(() => {
    if (!initialUrl || !canEdit) return;
    const id = setTimeout(() => void resolveInitial(), 0);
    return () => clearTimeout(id);
  }, [initialUrl, canEdit]);

  const change = (value: string) => {
    setUrl(value);
    setLink(null);
    setError(null);
    setResolving(false);
    seq.current++;
    clearTimeout(timer.current);
    if (value.trim()) timer.current = setTimeout(() => void resolve(value.trim()), 300);
  };

  const submit = () =>
    start(async () => {
      let r: { ok: true; id: string } | { error: string };
      try {
        r = await planLink({ url: url.trim(), account: account ?? "", repo: repo ?? "", model, effort });
      } catch {
        r = { error: "network" };
      }
      if ("error" in r) return setError(r.error);
      router.push(workOrderHref(r.id));
    });

  const suggested = link?.suggestedAccount ?? null;
  const elsewhere = suggested && account && suggested !== account;
  const workspace = accounts.find((a) => a.name === suggested)?.workspace;
  const shortcut = !!link && !!parseShortcutUrl(link.url); // a Shortcut story or epic, else a Linear issue or project
  const what = !link
    ? null
    : link.kind === "project"
      ? t(`planLink.${shortcut ? "epic" : "project"}.${link.children === 1 ? "one" : "other"}`, { title: link.title, n: link.children ?? 0 })
      : link.kind === "issue"
        ? t(shortcut ? "planLink.story" : "planLink.issue", { ticket: link.ticket, title: link.title })
        : link.title;
  const week = (a: PlanAccount) => (a.week === null ? "–" : fmt.percent(a.week / 100));
  const locked = canEdit ? undefined : t("planLink.error.forbidden");

  return (
    <div className={cn("flex-col gap-3", className)}>
      <div
        className={cn(
          "flex flex-col gap-2 rounded-lg border p-2 md:h-11 md:flex-row md:items-center md:py-0 md:pr-1.5 md:pl-3.5",
          url ? "border-foreground" : "border-border",
        )}
      >
        <input
          type="url"
          value={url}
          onChange={(e) => change(e.target.value)}
          readOnly={!canEdit}
          title={locked}
          placeholder={t("planLink.placeholder")}
          aria-label={t("planLink.placeholder")}
          autoComplete="off"
          spellCheck={false}
          className="h-9 min-w-0 grow bg-transparent px-1.5 font-mono text-[13px] leading-5 outline-none placeholder:font-sans placeholder:text-sm placeholder:text-muted-foreground md:h-auto md:px-0"
        />
        <div className="flex min-w-0 flex-wrap items-center gap-1.5 md:shrink-0 md:flex-nowrap">
          <div className="flex h-[30px] items-center rounded-md bg-muted">
            <Select items={MODELS.map((m) => ({ value: m, label: t(`planLink.models.${m}`) }))} value={model} onValueChange={(v) => setModel(String(v))} disabled={!canEdit}>
              <SelectTrigger aria-label={t("planLink.model")} className={cn(PILL, "pr-0 font-medium [&>svg]:hidden")}>
                <SelectValue />
              </SelectTrigger>
              <SelectContent alignItemWithTrigger={false} align="start" className="w-40">
                {MODELS.map((m) => (
                  <SelectItem key={m} value={m} className="text-[13px]">
                    {t(`planLink.models.${m}`)}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            <Select items={efforts.map((e) => ({ value: e, label: t(`planLink.efforts.${e}`) }))} value={effort} onValueChange={(v) => setEffort(String(v))} disabled={!canEdit}>
              <SelectTrigger aria-label={t("planLink.effort")} className={cn(PILL, "pl-1.5 text-xs text-muted-foreground")}>
                <SelectValue />
              </SelectTrigger>
              <SelectContent alignItemWithTrigger={false} align="start" className="w-44">
                {efforts.map((e) => (
                  <SelectItem key={e} value={e} className="text-[13px]">
                    {t(`planLink.efforts.${e}`)}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <Select items={accounts.map((a) => ({ value: a.name, label: a.name }))} value={account} onValueChange={(v) => pick(String(v))} disabled={!canEdit}>
            <SelectTrigger aria-label={t("planLink.client")} className={cn(PILL, "border font-mono", elsewhere ? "border-foreground" : "border-transparent")}>
              <SelectValue />
            </SelectTrigger>
            <SelectContent alignItemWithTrigger={false} align="end" className="w-80 p-1.5">
              <SelectGroup>
                <SelectLabel className="px-2 py-1.5 text-xs font-medium">{t("planLink.clientMenu")}</SelectLabel>
                {accounts.map((a) => (
                  <SelectItem key={a.name} value={a.name} className="h-11 rounded-md px-2 pr-8">
                    <span className="flex min-w-0 grow flex-col">
                      <span className={cn("truncate font-mono text-[13px] leading-[18px]", a.name === account && "font-medium")}>{a.name}</span>
                      {a.name === suggested && <span className="text-xs leading-4 text-muted-foreground">{t("planLink.suggested")}</span>}
                    </span>
                    <span className="font-mono text-xs leading-4 text-neutral-700">{week(a)}</span>
                  </SelectItem>
                ))}
              </SelectGroup>
            </SelectContent>
          </Select>
          {chosen && chosen.repos.length > 1 && (
            <Select items={chosen.repos.map((r) => ({ value: r, label: base(r) }))} value={repo} onValueChange={(v) => setRepo(String(v))} disabled={!canEdit}>
              <SelectTrigger aria-label={t("planLink.repo")} className={cn(PILL, "font-mono")}>
                <SelectValue />
              </SelectTrigger>
              <SelectContent alignItemWithTrigger={false} align="end" className="w-56">
                {chosen.repos.map((r) => (
                  <SelectItem key={r} value={r} className="font-mono text-[13px]">
                    {base(r)}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          )}
        </div>
        <Button onClick={submit} disabled={!canEdit || !link || !account || !repo || pending} title={locked} className="h-10 rounded-md px-3.5 text-sm md:h-8">
          {pending ? t("planLink.planning") : t("planLink.submit")}
        </Button>
      </div>
      {(locked || resolving || error || link || (chosen && !chosen.repos.length)) && (
        <div className="flex flex-col gap-0.5 text-[13px] leading-[18px]">
          {locked && <p className="text-muted-foreground">{locked}</p>}
          {resolving && <p className="text-muted-foreground">{t("planLink.resolving")}</p>}
          {what && <p className="wrap-anywhere text-neutral-700">{what}</p>}
          {elsewhere && (
            <p className="text-muted-foreground">
              {workspace
                ? t("planLink.otherWorkspace", { workspace, suggested: suggested ?? "", account: account ?? "" })
                : t("planLink.otherAccount", { suggested: suggested ?? "", account: account ?? "" })}
            </p>
          )}
          {chosen && !chosen.repos.length && (
            <p className="text-muted-foreground">
              {t("planLink.noRepo", { account: chosen.name })}{" "}
              <Link href={`/settings?account=${encodeURIComponent(chosen.name)}`} prefetch={false} className="font-medium text-foreground underline-offset-2 hover:underline">
                {t("planLink.addRepo")}
              </Link>
            </p>
          )}
          {error && (
            <p role="alert" className="text-destructive">
              {t(`planLink.error.${error}`)}
            </p>
          )}
        </div>
      )}
    </div>
  );
}

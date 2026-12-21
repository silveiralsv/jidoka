"use client";
// The app shell: from md a left sidebar (logo, nav, the boards as the filter of Tasks, the week limit of each account,
// the language and this machine's tailnet); below md a tab bar fixed at the bottom (Costs and the language are on the
// Settings page there). The nav and the tab bar keep the query's client across screens. A board picked on Tasks or
// Settings stays there; from any other screen it opens Tasks (?board filters Tasks only).
import { GlobeIcon, PlusIcon } from "lucide-react";
import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useTransition } from "react";
import { setLanguage } from "@/app/actions";
import { useI18n } from "@/components/i18n-provider";
import { WeekBars } from "@/components/usage-bars";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import type { AccountBar } from "@/lib/chat-view";
import { LOCALES } from "@/lib/i18n";
import { boardHref, href, readQuery } from "@/lib/query";
import { cn } from "@/lib/utils";

const NAV = [
  ["/", "nav.overview"],
  ["/tasks", "nav.tasks"],
  ["/chats", "nav.chats"],
  ["/notifications", "nav.notifications"],
  ["/log", "nav.log"],
  ["/costs", "nav.costs"],
  ["/settings", "nav.settings"],
] as const;
const TABS = [
  ["/tasks", "nav.tasks"],
  ["/chats", "nav.chats"],
  ["/notifications", "nav.notificationsShort"],
  ["/log", "nav.log"],
  ["/settings", "nav.settingsShort"],
] as const;

const useActive = () => {
  const pathname = usePathname();
  return (path: string) => pathname === path || pathname.startsWith(`${path}/`);
};

// `boards`: boardCounts (lib/task-view.ts), "all" first; `needs` puts the amber dot. `unread`: the unread
// notifications badge (a server component in Suspense), next to Notificações. `tailnet`: this machine on the tailnet
// (lib/tailnet.ts), null when Tailscale does not run.
export function Sidebar({
  boards,
  chats,
  bars,
  unread,
  tailnet,
}: {
  boards: { id: string; name: string | null; count: number; needs: boolean }[];
  chats: number;
  bars: AccountBar[];
  unread?: React.ReactNode;
  tailnet: { name: string; online: boolean } | null;
}) {
  const { t } = useI18n();
  const active = useActive();
  const pathname = usePathname();
  const query = readQuery(Object.fromEntries(useSearchParams()));
  const total = boards[0]?.count ?? 0;
  // Tasks and Settings keep the board; any other screen goes to Tasks.
  const from = active("/tasks") || active("/settings") ? pathname : "/tasks";
  const picked = active("/tasks") || active("/settings") ? query.board : null;

  return (
    <aside className="sticky top-0 hidden h-svh w-[248px] shrink-0 flex-col justify-between overflow-y-auto border-r bg-primary-foreground px-3 pt-5 pb-4 md:flex">
      <div className="flex flex-col gap-6">
        <Link href={href("/tasks", query)} prefetch={false} className="flex items-center gap-2 px-2">
          <span className="size-[18px] shrink-0 rounded-[5px] bg-primary" />
          <span className="text-base leading-5 font-semibold tracking-[-0.02em]">jidoka</span>
        </Link>
        <nav className="flex flex-col gap-0.5">
          {NAV.map(([path, key]) => (
            <Link
              key={path}
              href={href(path, query)}
              prefetch={false}
              className={cn(
                "flex h-8 shrink-0 items-center justify-between rounded-sm px-2 text-sm leading-5 text-neutral-700 hover:bg-muted",
                active(path) && "bg-[#EDEDED] font-medium text-foreground hover:bg-[#EDEDED]",
              )}
            >
              {t(key)}
              {path === "/tasks" && <span className="font-mono text-xs leading-4 font-normal text-muted-foreground">{total}</span>}
              {path === "/chats" && <span className="font-mono text-xs leading-4 font-normal text-muted-foreground">{chats}</span>}
              {path === "/notifications" && unread}
            </Link>
          ))}
        </nav>
        <div className="flex flex-col gap-0.5">
          <span className="flex h-[22px] items-center justify-between px-2 pb-1.5 text-xs leading-4 font-medium text-muted-foreground">
            {t("boards.title")}
            <Link href="/settings?new=1" prefetch={false} aria-label={t("boards.new")} title={t("boards.new")} className="-m-1 rounded-sm p-1 hover:text-foreground">
              <PlusIcon className="size-3" />
            </Link>
          </span>
          {boards.map((b) => (
            <Link
              key={b.id}
              href={boardHref(from, query, b.id)}
              prefetch={false}
              aria-current={picked === b.id ? "true" : undefined}
              className={cn(
                "flex h-[30px] shrink-0 items-center justify-between gap-2 rounded-sm px-2 text-sm leading-5 text-neutral-700 hover:bg-muted",
                picked === b.id && "font-medium text-foreground",
              )}
            >
              <span className="truncate">{b.name ?? t("boards.all")}</span>
              <span className="flex shrink-0 items-center gap-2 font-mono text-xs leading-4 font-normal text-muted-foreground">
                {b.needs && b.id !== "all" && <span role="img" aria-label={t("boards.needsYou")} className="size-1.5 rounded-full bg-warning" />}
                {b.count}
              </span>
            </Link>
          ))}
        </div>
      </div>
      <div className="flex flex-col gap-3.5 px-2 pt-6">
        <WeekBars bars={bars} t={t} />
        <div className="flex flex-col gap-3 border-t pt-3">
          <LanguageSelect />
          {tailnet ? (
            <span className="flex items-center gap-2 text-xs leading-4 text-neutral-700">
              <span className={cn("size-2 shrink-0 rounded-[4px]", tailnet.online ? "bg-success" : "bg-chart-6")} />
              <span className="truncate">{t("nav.tailnet", { name: tailnet.name })}</span>
            </span>
          ) : (
            <span className="text-xs leading-4 text-muted-foreground">{t("nav.noTailnet")}</span>
          )}
        </div>
      </div>
    </aside>
  );
}

export function TabBar({ chats, unread }: { chats: number; unread?: React.ReactNode }) {
  const { t } = useI18n();
  const active = useActive();
  const query = readQuery(Object.fromEntries(useSearchParams()));
  return (
    <nav className="fixed inset-x-0 bottom-0 z-10 flex h-16 items-center gap-2 border-t bg-background px-5 pb-2.5 md:hidden">
      {TABS.map(([path, key]) => (
        <Link
          key={path}
          href={href(path, query)}
          prefetch={false}
          className={cn("flex h-full flex-1 items-center justify-center gap-1 text-center text-[13px] leading-4 whitespace-nowrap text-muted-foreground", active(path) && "font-semibold text-foreground")}
        >
          {t(key)}
          {path === "/chats" && ` · ${chats}`}
          {path === "/notifications" && unread}
        </Link>
      ))}
    </nav>
  );
}

// `short`: the trigger shows the language code ("PT", "EN") instead of the item label.
export function LanguageSelect({ short = false }: { short?: boolean }) {
  const { t, locale } = useI18n();
  const router = useRouter();
  const [, startTransition] = useTransition();
  return (
    <Select
      items={LOCALES.map((l) => ({ value: l, label: t(`nav.lang.${l}`) }))}
      value={locale}
      onValueChange={(v) =>
        startTransition(async () => {
          await setLanguage(String(v));
          router.refresh();
        })
      }
    >
      <SelectTrigger aria-label={t("nav.language")} className={cn("h-8 rounded-md bg-background px-2.5 text-[13px] font-medium shadow-xs", short ? "shrink-0" : "w-full")}>
        <GlobeIcon className="size-4 text-muted-foreground" />
        {short ? <SelectValue>{(v: string) => v.split("-")[0].toUpperCase()}</SelectValue> : <SelectValue />}
      </SelectTrigger>
      <SelectContent>
        {LOCALES.map((l) => (
          <SelectItem key={l} value={l}>
            {t(`nav.lang.${l}`)}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}

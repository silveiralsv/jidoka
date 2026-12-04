"use client";
import { Badge } from "@/components/ui/badge";
import { GlobeIcon } from "lucide-react";
import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useTransition } from "react";
import { setLanguage } from "@/app/actions";
import { useI18n } from "@/components/i18n-provider";
import { QuerySelect } from "@/components/query-controls";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { LOCALES } from "@/lib/i18n";
import { cn } from "@/lib/utils";
import { PERIODS, href, readQuery } from "@/lib/query";

const TABS = [
  ["/", "nav.overview"],
  ["/work-orders", "nav.workOrders"],
  ["/prs", "nav.prs"],
  ["/costs", "nav.costs"],
  ["/log", "nav.log"],
  ["/settings", "nav.settings"],
] as const;

export function Header({ ctos, withData, total }: { ctos: string[]; withData: number; total: number }) {
  const { t, locale } = useI18n();
  const pathname = usePathname();
  const router = useRouter();
  const query = readQuery(Object.fromEntries(useSearchParams()));
  const [, startTransition] = useTransition();
  // A tab's page or a page under it (/work-orders/ACM-1).
  const tab = TABS.find(([path]) => pathname === path || (path !== "/" && pathname.startsWith(`${path}/`)))?.[0] ?? "/";

  const ctoOptions = [{ value: "all", label: t("header.allCtos") }, ...ctos.map((name) => ({ value: name, label: name }))];
  const logo = (
    <Link href={href("/", query)} prefetch={false} className="flex items-center gap-2">
      <span className="size-2.5 rounded-full bg-destructive" />
      <span className="text-[17px] leading-[22px] font-semibold tracking-[-0.01em] md:text-[15px] md:leading-[18px]">jidoka</span>
    </Link>
  );
  const live = (
    <Badge variant="outline" className="gap-1.5">
      <span className={withData ? "size-1.5 rounded-full bg-success" : "size-1.5 rounded-full bg-muted-foreground"} />
      <span className="md:hidden">
        {withData}/{total}
      </span>
      <span className="hidden md:inline">{t("header.ctosWithData", { n: withData, total })}</span>
    </Badge>
  );
  // `short`: the trigger shows the language code ("PT", "EN") instead of the item label.
  const language = (short: boolean) => (
    <Select
      items={LOCALES.map((l) => ({ value: l, label: t(`header.lang.${l}`) }))}
      value={locale}
      onValueChange={(v) =>
        startTransition(async () => {
          await setLanguage(String(v));
          router.refresh();
        })
      }
    >
      <SelectTrigger aria-label={t("header.language")} className={cn("h-9 rounded-md bg-background px-2.5 font-medium shadow-xs", short && "data-[size=default]:h-9")}>
        <GlobeIcon className="size-4 text-muted-foreground" />
        {short ? <SelectValue>{(v: string) => v.split("-")[0].toUpperCase()}</SelectValue> : <SelectValue />}
      </SelectTrigger>
      <SelectContent>
        {LOCALES.map((l) => (
          <SelectItem key={l} value={l}>
            {t(`header.lang.${l}`)}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
  const tabs = (list: string, trigger: string) => (
    <Tabs value={tab}>
      <TabsList className={list}>
        {TABS.map(([path, key]) => (
          <TabsTrigger key={path} value={path} nativeButton={false} render={<Link href={href(path, query)} prefetch={false} />} className={trigger}>
            {t(key)}
          </TabsTrigger>
        ))}
      </TabsList>
    </Tabs>
  );

  // Below md: 3 rows (logo, live, language · CTO, period · tabs). From md: one row, which wraps below xl so it never overflows.
  return (
    <header className="shrink-0 border-b md:flex md:h-14 md:items-center md:justify-between md:px-6 md:max-xl:h-auto md:max-xl:flex-wrap md:max-xl:gap-y-2 md:max-xl:py-2.5">
      <div className="flex flex-col gap-3 px-4 py-3 md:hidden">
        <div className="flex items-center justify-between gap-2">
          {logo}
          <div className="flex min-w-0 items-center gap-2">
            {live}
            {language(true)}
          </div>
        </div>
        <div className="flex gap-2">
          <QuerySelect param="cto" value={query.cto} fallback="all" className="min-w-0 flex-1 justify-between data-[size=default]:h-9" options={ctoOptions} />
          <QuerySelect
            param="days"
            value={String(query.days)}
            fallback="14"
            className="data-[size=default]:h-9"
            options={PERIODS.map((d) => ({ value: String(d), label: t("common.days", { n: d }) }))}
          />
        </div>
        {tabs("w-full justify-start overflow-x-auto group-data-horizontal/tabs:h-11", "flex-none px-3")}
      </div>
      <div className="hidden items-center gap-4 md:flex">
        {logo}
        <span className="h-4 w-px bg-border" />
        <QuerySelect param="cto" value={query.cto} fallback="all" className="w-[200px] justify-between" options={ctoOptions} />
        {tabs("group-data-horizontal/tabs:h-9", "px-3")}
      </div>
      <div className="hidden items-center gap-3 md:flex">
        {live}
        <QuerySelect
          param="days"
          value={String(query.days)}
          fallback="14"
          options={PERIODS.map((d) => ({ value: String(d), label: t("header.lastDays", { n: d }) }))}
        />
        {language(false)}
      </div>
    </header>
  );
}

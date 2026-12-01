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
import { PERIODS, href, readQuery } from "@/lib/query";

const TABS = [
  ["/", "nav.overview"],
  ["/plans", "nav.plans"],
  ["/prs", "nav.prs"],
  ["/costs", "nav.costs"],
  ["/log", "nav.log"],
] as const;

export function Header({ ctos, withData, total }: { ctos: string[]; withData: number; total: number }) {
  const { t, locale } = useI18n();
  const pathname = usePathname();
  const router = useRouter();
  const query = readQuery(Object.fromEntries(useSearchParams()));
  const [, startTransition] = useTransition();
  const tab = TABS.find(([path]) => path === pathname)?.[0] ?? "/";

  return (
    <header className="flex h-14 shrink-0 items-center justify-between border-b px-6">
      <div className="flex items-center gap-4">
        <Link href={href("/", query)} prefetch={false} className="flex items-center gap-2">
          <span className="size-2.5 rounded-full bg-destructive" />
          <span className="text-[15px] leading-[18px] font-semibold tracking-[-0.01em]">jidoka</span>
        </Link>
        <span className="h-4 w-px bg-border" />
        <QuerySelect
          param="cto"
          value={query.cto}
          fallback="all"
          className="w-[200px] justify-between"
          options={[{ value: "all", label: t("header.allCtos") }, ...ctos.map((name) => ({ value: name, label: name }))]}
        />
        <Tabs value={tab}>
          <TabsList className="group-data-horizontal/tabs:h-9">
            {TABS.map(([path, key]) => (
              <TabsTrigger key={path} value={path} nativeButton={false} render={<Link href={href(path, query)} prefetch={false} />} className="px-3">
                {t(key)}
              </TabsTrigger>
            ))}
          </TabsList>
        </Tabs>
      </div>
      <div className="flex items-center gap-3">
        <Badge variant="outline" className="gap-1.5">
          <span className={withData ? "size-1.5 rounded-full bg-success" : "size-1.5 rounded-full bg-muted-foreground"} />
          {t("header.ctosWithData", { n: withData, total })}
        </Badge>
        <QuerySelect
          param="days"
          value={String(query.days)}
          fallback="14"
          options={PERIODS.map((d) => ({ value: String(d), label: t("header.lastDays", { n: d }) }))}
        />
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
          <SelectTrigger aria-label={t("header.language")} className="h-9 rounded-md bg-background px-2.5 font-medium shadow-xs">
            <GlobeIcon className="size-4 text-muted-foreground" />
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {LOCALES.map((l) => (
              <SelectItem key={l} value={l}>
                {t(`header.lang.${l}`)}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>
    </header>
  );
}

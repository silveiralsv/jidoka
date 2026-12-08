// Configurações, per client (an account of this machine): one tab per account (?account=<name>), then that account's
// settings (components/client-settings-form.tsx). Only the owner saves; anyone else sees them read only. Next to them
// (below them on the phone), Segurança: who the dashboard answers, and the owner's tailnet devices (read only). Below md
// the top row also holds the language and the link to Costs: the phone's tab bar has neither.
import { homedir } from "node:os";
import { headers } from "next/headers";
import Link from "next/link";
import { ClientSettingsForm } from "@/components/client-settings-form";
import { LanguageSelect } from "@/components/sidebar";
import { mayWrite } from "@/lib/auth";
import { getClientSettings } from "@/lib/client-settings";
import { getI18n } from "@/lib/i18n/server";
import { href, readQuery, type SearchParams } from "@/lib/query";
import { tailnetStatus } from "@/lib/tailnet";
import { cn } from "@/lib/utils";

export default async function SettingsPage({ searchParams }: { searchParams: Promise<SearchParams> }) {
  const [{ t, fmt }, s, h, sp, tailnet] = await Promise.all([getI18n(), getClientSettings(), headers(), searchParams, tailnetStatus()]);
  const owner = mayWrite(Object.fromEntries(h));
  const query = readQuery(sp);
  const want = query.get("account");
  const current = s.accounts.find((a) => a.name === want) ?? s.accounts[0];

  return (
    <div className="flex min-w-0 flex-col gap-5 md:gap-6">
      <div className="flex items-center justify-between gap-3 md:hidden">
        <LanguageSelect short />
        <Link href={href("/costs", query)} prefetch={false} className="w-fit text-sm leading-[18px] text-auto">
          {t("settings.costs")} ›
        </Link>
      </div>
      <h1 className="text-[28px] leading-[34px] font-semibold tracking-[-0.02em] md:text-[30px] md:leading-9">{t("settings.title")}</h1>
      {current && (
        <nav className="flex flex-wrap gap-x-[22px] border-b">
          {s.accounts.map((a) => (
            <Link
              key={a.name}
              href={`/settings?account=${encodeURIComponent(a.name)}`}
              prefetch={false}
              aria-current={a === current ? "page" : undefined}
              className={cn(
                "-mb-px border-b-2 pb-2.5 font-mono text-[13px] leading-5 whitespace-nowrap",
                a === current ? "border-foreground font-medium text-foreground" : "border-transparent text-muted-foreground hover:text-foreground",
              )}
            >
              {a.name}
            </Link>
          ))}
        </nav>
      )}
      {current && !owner && <p className="text-[13px] leading-5 text-muted-foreground">{t("settings.readOnly")}</p>}
      <div className="flex min-w-0 flex-col gap-8 xl:flex-row xl:gap-16">
        <div className="flex min-w-0 grow basis-0 flex-col">
          {current ? (
            <ClientSettingsForm key={current.name} account={current} skills={s.skills} canEdit={owner} home={homedir()} />
          ) : (
            <p className="text-sm text-muted-foreground">{t("settings.noAccounts")}</p>
          )}
        </div>
        <section className="flex flex-col gap-3.5 xl:w-[360px] xl:shrink-0">
          <div className="flex flex-col gap-1">
            <h2 className="text-sm leading-5 font-semibold">{t("settings.security.title")}</h2>
            <p className="text-[13px] leading-[18px] text-muted-foreground">{t("settings.security.description")}</p>
          </div>
          {tailnet ? (
            <ul className="flex flex-col">
              {tailnet.devices.map((d, i) => (
                <li key={`${i}-${d.name}`} className="flex h-11 shrink-0 items-center gap-2.5 border-t last:border-b">
                  <span className={cn("size-2 shrink-0 rounded-[4px]", d.online ? "bg-success" : "bg-chart-6")} />
                  <span className="min-w-0 grow basis-0 truncate font-mono text-[13px] leading-4">{d.name}</span>
                  <span className="shrink-0 text-xs leading-4 text-muted-foreground">
                    {d.self
                      ? t("settings.security.thisMac")
                      : d.online
                        ? t("settings.security.online")
                        : d.lastSeen
                          ? t("settings.security.seen", { ago: fmt.ago(d.lastSeen) })
                          : t("settings.security.offline")}
                  </span>
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-xs leading-4 text-muted-foreground">{t("nav.noTailnet")}</p>
          )}
        </section>
      </div>
    </div>
  );
}

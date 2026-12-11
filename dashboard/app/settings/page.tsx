// Configurações, per board (RF6, RF7): one tab per board (?board=<id>) and "+ Novo board" (?new=1 opens it), then that
// board's form (components/board-settings.tsx). With no board yet, the entry that creates them from the per-account
// configuration. Only the owner saves; anyone else sees it read only. Next to it (below it on the phone), Geral:
// Segurança, who the dashboard answers, and the owner's tailnet devices (read only). Below md the top row also holds
// the language and the link to Costs: the phone's tab bar has neither.
import { headers } from "next/headers";
import Link from "next/link";
import { BoardForm, MigrateBoards, NewBoard } from "@/components/board-settings";
import { LanguageSelect } from "@/components/sidebar";
import { mayWrite } from "@/lib/auth";
import { getBoardSettings } from "@/lib/board-settings";
import { getI18n } from "@/lib/i18n/server";
import { href, readQuery, type SearchParams } from "@/lib/query";
import { tailnetStatus } from "@/lib/tailnet";
import { readLimits, weekUsedOf } from "@/lib/usage-limits";
import { cn } from "@/lib/utils";

export default async function SettingsPage({ searchParams }: { searchParams: Promise<SearchParams> }) {
  const [{ t, fmt }, h, sp, tailnet, limits] = await Promise.all([getI18n(), headers(), searchParams, tailnetStatus(), readLimits()]);
  const s = await getBoardSettings({ readLimits: async () => limits });
  const owner = mayWrite(Object.fromEntries(h));
  const query = readQuery(sp);
  const current = s.boards.find((b) => b.id === query.get("board")) ?? s.boards[0];
  const used = weekUsedOf(limits);
  // Every account of this machine, with its weekly limit left and the board it is in (the Novo board dialog).
  const accounts = [
    ...s.boards.flatMap((b) => b.accounts.map((a) => ({ ...a, board: b.name }))),
    ...s.freeAccounts.map((name) => {
      const u = used(name);
      return { name, weekFree: u === null ? null : 100 - u, board: null };
    }),
  ].sort((a, b) => a.name.localeCompare(b.name));
  const count = (b: (typeof s.boards)[number]) => b.sources.reduce((n, x) => n + (x.tasks ?? 0), 0);

  return (
    <div className="flex min-w-0 flex-col gap-5 md:gap-6">
      <div className="flex items-center justify-between gap-3 md:hidden">
        <LanguageSelect short />
        <Link href={href("/costs", query)} prefetch={false} className="w-fit text-sm leading-[18px] text-auto">
          {t("settings.costs")} ›
        </Link>
      </div>
      <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
        <h1 className="text-[28px] leading-[34px] font-semibold tracking-[-0.02em] md:text-[30px] md:leading-9">{t("settings.title")}</h1>
        <p className="text-sm leading-5 text-muted-foreground">{t("settings.board.hint")}</p>
      </div>
      <nav className="flex min-w-0 items-end gap-x-6 overflow-x-auto border-b">
        {s.boards.map((b) => (
          <Link
            key={b.id}
            href={`/settings?board=${encodeURIComponent(b.id)}`}
            prefetch={false}
            aria-current={b === current ? "page" : undefined}
            className={cn(
              "-mb-px flex shrink-0 items-baseline gap-1.5 border-b-2 pb-[9px] text-sm leading-5 whitespace-nowrap",
              b === current ? "border-foreground font-medium text-foreground" : "border-transparent text-muted-foreground hover:text-foreground",
            )}
          >
            {b.name}
            <span className="font-mono text-xs leading-4 font-normal text-muted-foreground">{count(b)}</span>
          </Link>
        ))}
        <NewBoard accounts={accounts} canEdit={owner} open={query.get("new") === "1"} />
        <span className="grow" />
        <a href="#general" className="hidden shrink-0 pb-[11px] text-[13px] leading-5 whitespace-nowrap text-muted-foreground hover:text-foreground md:block">
          {t("settings.board.general")} ›
        </a>
      </nav>
      {!owner && <p className="text-[13px] leading-5 text-muted-foreground">{t("settings.readOnly")}</p>}
      <div className="flex min-w-0 flex-col gap-8 xl:flex-row xl:gap-16">
        <div className="flex min-w-0 grow basis-0 flex-col">
          {current ? <BoardForm key={current.id} board={current} accounts={accounts} skills={s.skills} canEdit={owner} /> : <MigrateBoards canEdit={owner} />}
        </div>
        <section id="general" className="flex scroll-mt-6 flex-col gap-3.5 xl:w-[320px] xl:shrink-0">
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

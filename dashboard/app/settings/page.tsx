// The Settings tab: per repository, the skill a Lead runs when it opens a pull request (default: its pr-watch loop).
// Only the owner saves; a save tells that repo's live CTO. Below md it also links to Costs.
import { homedir } from "node:os";
import { headers } from "next/headers";
import Link from "next/link";
import { SettingsRows, type SettingsRow } from "@/components/settings-client";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { canSend } from "@/lib/auth";
import { getI18n } from "@/lib/i18n/server";
import { skillsRoot } from "@/lib/paths";
import { href, readQuery, type SearchParams } from "@/lib/query";
import { getSettings, settingsFile } from "@/lib/settings";

const tilde = (p: string) => (p.startsWith(`${homedir()}/`) ? `~${p.slice(homedir().length)}` : p);

export default async function SettingsPage({ searchParams }: { searchParams: Promise<SearchParams> }) {
  const [{ t, fmt }, s, h, sp] = await Promise.all([getI18n(), getSettings(), headers(), searchParams]);
  const owner = canSend(Object.fromEntries(h));
  const now = new Date();
  // "changed <when>" is formatted here, on the server, so the client never formats a date while it hydrates.
  const rows: SettingsRow[] = s.repos.map((r) => {
    const at = r.updated ? new Date(r.updated) : null;
    return {
      repo: r.repo,
      leads: r.cto ? r.cto.leads : null,
      skill: r.onPrOpen.skill,
      changed: at && !Number.isNaN(at.getTime()) ? t("settings.changed", { when: fmt.when(at, now) }) : null,
    };
  });
  const title = "text-2xl leading-[30px] font-bold tracking-tight";

  return (
    <>
      <div className="-mx-4 -mt-4 flex flex-col gap-1.5 border-b px-4 pt-4 pb-4 md:hidden">
        <div className="flex items-center justify-between gap-3">
          <Link href={href("/", readQuery(sp))} prefetch={false} className="w-fit text-sm leading-[18px] text-auto">
            ‹ jidoka
          </Link>
          {/* The phone's tab bar has no Costs: it is reached from here. */}
          <Link href={href("/costs", readQuery(sp))} prefetch={false} className="w-fit text-sm leading-[18px] text-auto">
            {t("settings.costs")} ›
          </Link>
        </div>
        <h1 className={title}>{t("settings.title")}</h1>
        <p className="text-[13px] leading-[19px] text-neutral-600">{t("settings.introPhone")}</p>
      </div>
      <div className="flex w-full max-w-[1040px] flex-col gap-3 md:gap-6 md:p-2">
        <div className="hidden flex-col gap-1.5 md:flex">
          <h1 className={title}>{t("settings.title")}</h1>
          <p className="text-sm leading-5 text-neutral-600">{t("settings.intro")}</p>
        </div>
        {s.settingsError && (
          <Alert variant="destructive">
            <AlertDescription>{t("settings.invalidJson", { file: tilde(settingsFile()) })}</AlertDescription>
          </Alert>
        )}
        {!owner && <p className="text-[13px] leading-5 text-muted-foreground">{t("settings.readOnly")}</p>}
        <section className="flex flex-col gap-3 md:gap-0 md:overflow-clip md:rounded-xl md:border">
          <header className="hidden flex-col gap-0.5 border-b bg-primary-foreground px-5 py-4 md:flex">
            <h2 className="text-[15px] leading-[18px] font-semibold">{t("settings.onPrOpen.title")}</h2>
            <p className="text-[13px] leading-4 text-muted-foreground">{t("settings.onPrOpen.hint")}</p>
          </header>
          {rows.length ? (
            <SettingsRows rows={rows} skills={s.skills} canEdit={owner && !s.settingsError} />
          ) : (
            <p className="text-sm text-muted-foreground md:px-5 md:py-4">{t("settings.empty")}</p>
          )}
        </section>
        <p className="hidden text-[13px] leading-5 text-muted-foreground md:block">{t("settings.footer", { dir: tilde(skillsRoot()) })}</p>
      </div>
    </>
  );
}

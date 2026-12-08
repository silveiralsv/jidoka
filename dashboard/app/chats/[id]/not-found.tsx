import Link from "next/link";
import { getI18n } from "@/lib/i18n/server";

export default async function ChatNotFound() {
  const { t } = await getI18n();
  return (
    <div className="flex flex-col gap-3">
      <Link href="/chats" prefetch={false} className="w-fit text-[13px] leading-4 text-muted-foreground hover:text-foreground">
        ‹ {t("nav.chats")}
      </Link>
      <p className="text-sm text-muted-foreground">{t("chats.notFound")}</p>
    </div>
  );
}

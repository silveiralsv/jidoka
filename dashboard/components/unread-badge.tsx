// The count of unread Linear notifications across accounts and of the scheduler's alarms, for the Notificações link;
// its title says which is which, as the page's header does. Render it inside Suspense: a slow Linear never holds the
// page.
import { readAlarms } from "@/lib/alarms";
import { getI18n } from "@/lib/i18n/server";
import { badgeCount, getNotifications, unreadCount } from "@/lib/notifications";
import { cn } from "@/lib/utils";

type T = Awaited<ReturnType<typeof getI18n>>["t"];

// "Do Linear · 5 não lidas · 4 alarmes": the Notificações header and the badge's title.
export const notificationSummary = (t: T, unread: number, alarms: number) =>
  [
    t(`notifications.summary.${unread === 0 ? "none" : unread === 1 ? "one" : "other"}`, { n: unread }),
    ...(alarms ? [t(`notifications.alarmCount.${alarms === 1 ? "one" : "other"}`, { n: alarms })] : []),
  ].join(" · ");

export async function UnreadBadge({ className }: { className?: string }) {
  const [{ t }, groups, alarms] = await Promise.all([getI18n(), getNotifications().catch(() => []), readAlarms()]);
  const n = badgeCount(groups, alarms);
  if (!n) return null;
  return (
    <span
      title={notificationSummary(t, unreadCount(groups), alarms.length)}
      className={cn("flex h-4 min-w-4 items-center justify-center rounded-full bg-auto px-1 font-mono text-[11px] leading-none font-medium text-white", className)}
    >
      {n}
    </span>
  );
}

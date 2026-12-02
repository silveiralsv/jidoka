import { Badge } from "@/components/ui/badge";
import { Card } from "@/components/ui/card";
import { cn } from "@/lib/utils";

// A number with its label, a small badge, and two lines that explain it.
// Below md: the badge sits on the label row (only when `mobileBadge`), the value has the full width, and only the first line shows.
export function KpiCard({
  label,
  value,
  badge,
  title,
  sub,
  tone,
  mobileBadge = true,
  className,
}: {
  label: string;
  value: string;
  badge: string;
  title: string;
  sub: string;
  tone?: "auto" | "destructive";
  mobileBadge?: boolean;
  className?: string;
}) {
  return (
    <Card className={cn("flex-1 basis-0 gap-1.5 px-4 md:gap-5 md:px-6", className)}>
      <div className="flex items-start justify-between gap-2">
        <div className="flex min-w-0 flex-1 flex-col gap-1.5 md:min-w-auto md:flex-initial">
          <div className="flex flex-wrap items-start justify-between gap-x-2 gap-y-1">
            <span className="text-[13px] leading-4 text-muted-foreground md:text-sm md:leading-[18px]">{label}</span>
            {mobileBadge && (
              <Badge variant="outline" className="md:hidden">
                {badge}
              </Badge>
            )}
          </div>
          <span
            className={cn(
              "text-[clamp(1.25rem,6.7vw,1.625rem)] leading-8 font-semibold tracking-tight md:text-3xl md:leading-9",
              tone === "auto" && "text-auto",
              tone === "destructive" && "text-destructive",
            )}
          >
            {value}
          </span>
        </div>
        <Badge variant="outline" className="hidden md:inline-flex">
          {badge}
        </Badge>
      </div>
      <div className="flex flex-col gap-1">
        <span className="text-xs text-muted-foreground md:text-sm md:leading-[18px] md:font-medium md:text-foreground">{title}</span>
        <span className="hidden text-sm leading-[18px] text-muted-foreground md:inline">{sub}</span>
      </div>
    </Card>
  );
}

import { Badge } from "@/components/ui/badge";
import { Card } from "@/components/ui/card";
import { cn } from "@/lib/utils";

// A number with its label, a small badge, and two lines that explain it.
export function KpiCard({ label, value, badge, title, sub, tone }: { label: string; value: string; badge: string; title: string; sub: string; tone?: "auto" | "destructive" }) {
  return (
    <Card className="flex-1 basis-0 px-6">
      <div className="flex items-start justify-between gap-2">
        <div className="flex flex-col gap-1.5">
          <span className="text-sm leading-[18px] text-muted-foreground">{label}</span>
          <span className={cn("text-3xl leading-9 font-semibold tracking-tight", tone === "auto" && "text-auto", tone === "destructive" && "text-destructive")}>
            {value}
          </span>
        </div>
        <Badge variant="outline">{badge}</Badge>
      </div>
      <div className="flex flex-col gap-1">
        <span className="text-sm leading-[18px] font-medium">{title}</span>
        <span className="text-sm leading-[18px] text-muted-foreground">{sub}</span>
      </div>
    </Card>
  );
}

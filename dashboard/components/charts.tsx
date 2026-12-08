"use client";
// Recharts through the shadcn chart component: the donut of the Costs page.
import { Cell, Pie, PieChart } from "recharts";
import { useI18n } from "@/components/i18n-provider";
import { ChartContainer, ChartTooltip, ChartTooltipContent, type ChartConfig } from "@/components/ui/chart";
import { cn } from "@/lib/utils";

export type Series = { key: string; label: string; color: string; total?: number };

// A donut with the total in the middle. Always 200 x 200 px.
export function DonutChart({ data, center, caption, className }: { data: Series[]; center: string; caption: string; className?: string }) {
  const { fmt } = useI18n();
  const config: ChartConfig = Object.fromEntries(data.map((s) => [s.key, { label: s.label, color: s.color }]));
  return (
    <ChartContainer config={config} width={200} height={200} className={cn("relative mx-auto aspect-square h-[200px]", className)}>
      <PieChart>
        <ChartTooltip cursor={false} content={<ChartTooltipContent hideLabel nameKey="key" valueFormatter={fmt.currency} />} />
        <Pie data={data} dataKey="total" nameKey="key" innerRadius={56} outerRadius={84} strokeWidth={2} isAnimationActive={false}>
          {data.map((s) => (
            <Cell key={s.key} fill={s.color} />
          ))}
        </Pie>
        <text x="50%" y="50%" textAnchor="middle" dominantBaseline="middle">
          <tspan x="50%" dy="-0.4em" className="fill-foreground text-lg font-semibold tracking-tight">
            {center}
          </tspan>
          <tspan x="50%" dy="1.5em" className="fill-muted-foreground text-xs">
            {caption}
          </tspan>
        </text>
      </PieChart>
    </ChartContainer>
  );
}

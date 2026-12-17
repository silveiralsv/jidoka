"use client";
// Recharts through the shadcn chart component: the donut and the week bars of the Costs page.
import { Bar, BarChart, CartesianGrid, Cell, Pie, PieChart, XAxis, YAxis } from "recharts";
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

export type WeekRow = { key: string; label: string; current: number; previous: number };

// Two bars for each row: the 7 days before (muted) and the last 7 days. 52 px for each row.
export function WeekBars({ data, current, previous, className }: { data: WeekRow[]; current: string; previous: string; className?: string }) {
  const { fmt } = useI18n();
  const config: ChartConfig = { previous: { label: previous, color: "var(--chart-5)" }, current: { label: current, color: "var(--chart-1)" } };
  return (
    <ChartContainer config={config} className={cn("aspect-auto w-full", className)} style={{ height: data.length * 52 + 28 }}>
      <BarChart data={data} layout="vertical" margin={{ left: 0, right: 12, top: 0, bottom: 0 }} barGap={2}>
        <CartesianGrid horizontal={false} />
        <XAxis type="number" tickLine={false} axisLine={false} tickFormatter={(v: number) => fmt.currency(v)} />
        <YAxis type="category" dataKey="label" width={132} tickLine={false} axisLine={false} className="font-mono" />
        <ChartTooltip cursor={false} content={<ChartTooltipContent valueFormatter={fmt.currency} />} />
        <Bar dataKey="previous" fill="var(--color-previous)" radius={3} isAnimationActive={false} />
        <Bar dataKey="current" fill="var(--color-current)" radius={3} isAnimationActive={false} />
      </BarChart>
    </ChartContainer>
  );
}

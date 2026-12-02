"use client";
// Recharts through the shadcn chart component: the multi-line trend and the donut.
import { CartesianGrid, Cell, Line, LineChart, Pie, PieChart, XAxis, YAxis } from "recharts";
import { useI18n } from "@/components/i18n-provider";
import { ChartContainer, ChartLegend, ChartTooltip, ChartTooltipContent, type ChartConfig } from "@/components/ui/chart";
import { cn } from "@/lib/utils";

export type Series = { key: string; label: string; color: string; total?: number };

// One line per series over the days of the period ("date" = "YYYY-MM-DD"). Monotone curves never dip below 0.
// Below md the chart is shorter and the legend sits under it: a list when the series have totals, else one centered row.
// The tooltip never leaves the chart box (Recharts' default allowEscapeViewBox = false), so it stays on screen.
export function TrendChart({ data, series, money = false }: { data: Record<string, string | number>[]; series: Series[]; money?: boolean }) {
  const { fmt } = useI18n();
  const config: ChartConfig = Object.fromEntries(series.map((s) => [s.key, { label: s.label, color: s.color }]));
  const value = money ? fmt.currency : fmt.number;
  const mobileLegend = series.some((s) => s.total !== undefined) ? (
    <div className="flex flex-col gap-2 pt-3 text-xs md:hidden">
      {series.map((s) => (
        <div key={s.key} className="flex items-center gap-2">
          <span className="size-2 shrink-0 rounded-[2px]" style={{ backgroundColor: s.color }} />
          <span className="min-w-0 flex-1 truncate">{s.label}</span>
          {s.total !== undefined && <span className="font-mono">{value(s.total)}</span>}
        </div>
      ))}
    </div>
  ) : (
    <div className="flex flex-wrap items-center justify-center gap-x-4 gap-y-1 pt-2.5 text-xs md:hidden">
      {series.map((s) => (
        <span key={s.key} className="flex items-center gap-1.5">
          <span className="size-2 rounded-[2px]" style={{ backgroundColor: s.color }} />
          {s.label}
        </span>
      ))}
    </div>
  );
  return (
    <>
      <ChartContainer config={config} className="aspect-auto h-44 w-full md:h-72">
        <LineChart data={data} margin={{ top: 12, left: 12, right: 12 }}>
          <CartesianGrid vertical={false} />
          <XAxis
            dataKey="date"
            tickLine={false}
            axisLine={false}
            tickMargin={10}
            minTickGap={24}
            interval="preserveStartEnd"
            tickFormatter={(d: string) => fmt.day(d)}
          />
          <YAxis hide domain={[0, "auto"]} />
          <ChartTooltip
            cursor={false}
            content={<ChartTooltipContent labelFormatter={(_, payload) => fmt.day(String(payload?.[0]?.payload?.date ?? ""))} valueFormatter={value} />}
          />
          {series.map((s) => (
            <Line key={s.key} dataKey={s.key} type="monotone" stroke={`var(--color-${s.key})`} strokeWidth={2} dot={false} />
          ))}
          <ChartLegend
            content={() => (
              <div className="hidden flex-wrap items-center justify-center gap-x-4 gap-y-1 pt-5 text-[13px] md:flex">
                {series.map((s) => (
                  <span key={s.key} className="flex items-center gap-1.5">
                    <span className="size-2 rounded-[2px]" style={{ backgroundColor: s.color }} />
                    {s.label}
                    {s.total !== undefined && <span className="text-muted-foreground">· {value(s.total)}</span>}
                  </span>
                ))}
              </div>
            )}
          />
        </LineChart>
      </ChartContainer>
      {mobileLegend}
    </>
  );
}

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

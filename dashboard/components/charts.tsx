"use client";
// Recharts through the shadcn chart component: the multi-line trend and the donut.
import { CartesianGrid, Cell, Line, LineChart, Pie, PieChart, XAxis, YAxis } from "recharts";
import { useI18n } from "@/components/i18n-provider";
import { ChartContainer, ChartLegend, ChartTooltip, ChartTooltipContent, type ChartConfig } from "@/components/ui/chart";

export type Series = { key: string; label: string; color: string; total?: number };

// One line per series over the days of the period ("date" = "YYYY-MM-DD"). Monotone curves never dip below 0.
export function TrendChart({ data, series, money = false }: { data: Record<string, string | number>[]; series: Series[]; money?: boolean }) {
  const { fmt } = useI18n();
  const config: ChartConfig = Object.fromEntries(series.map((s) => [s.key, { label: s.label, color: s.color }]));
  const value = money ? fmt.currency : fmt.number;
  return (
    <ChartContainer config={config} className="aspect-auto h-72 w-full">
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
            <div className="flex flex-wrap items-center justify-center gap-x-4 gap-y-1 pt-5 text-[13px]">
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
  );
}

// A donut with the total in the middle.
export function DonutChart({ data, center, caption }: { data: Series[]; center: string; caption: string }) {
  const { fmt } = useI18n();
  const config: ChartConfig = Object.fromEntries(data.map((s) => [s.key, { label: s.label, color: s.color }]));
  return (
    <ChartContainer config={config} className="relative mx-auto aspect-square h-[200px]">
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

"use client";
// Controls that read and write the page query (?days, ?status, ?client, ...). The server pages re-render from it.
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useEffect, useRef } from "react";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { cn } from "@/lib/utils";

export type Option = { value: string; label: string };

// Sets (or, with null or the default, removes) query params and navigates.
export function useSetQuery() {
  const router = useRouter();
  const pathname = usePathname();
  const params = useSearchParams();
  return (updates: Record<string, string | null>, replace = false) => {
    const next = new URLSearchParams(params.toString());
    for (const [k, v] of Object.entries(updates)) {
      if (v === null || v === "") next.delete(k);
      else next.set(k, v);
    }
    const qs = next.toString();
    const url = qs ? `${pathname}?${qs}` : pathname;
    if (replace) router.replace(url, { scroll: false });
    else router.push(url, { scroll: false });
  };
}

export function QuerySelect({
  param,
  value,
  fallback,
  options,
  className,
  icon,
}: {
  param: string;
  value: string;
  fallback: string; // the value that means "no param"
  options: Option[];
  className?: string;
  icon?: React.ReactNode;
}) {
  const setQuery = useSetQuery();
  return (
    <Select
      items={options}
      value={value}
      onValueChange={(v) => setQuery({ [param]: v === fallback ? null : String(v) })}
    >
      <SelectTrigger className={cn("h-9 rounded-md bg-background px-3 shadow-xs", className)}>
        {icon}
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        {options.map((o) => (
          <SelectItem key={o.value} value={o.value}>
            {o.label}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}

// A row of links that scrolls sideways, its current link (aria-current) scrolled into view when it mounts.
export function ScrollRow({ label, className, children }: { label: string; className?: string; children: React.ReactNode }) {
  const ref = useRef<HTMLElement>(null);
  useEffect(() => {
    ref.current?.querySelector("[aria-current]")?.scrollIntoView({ block: "nearest", inline: "nearest" });
  }, []);
  return (
    <nav ref={ref} aria-label={label} className={cn("flex overflow-x-auto [scrollbar-width:none]", className)}>
      {children}
    </nav>
  );
}

// A segmented control: one value of `param`. Below md it is a row of chips that scrolls sideways.
export function QuerySegments({ param, value, fallback, options }: { param: string; value: string; fallback: string; options: { value: string; label: React.ReactNode }[] }) {
  const setQuery = useSetQuery();
  const pick = (v: unknown[]) => v[0] !== undefined && setQuery({ [param]: v[0] === fallback ? null : String(v[0]) });
  return (
    <>
      <ToggleGroup variant="outline" spacing={2} value={[value]} onValueChange={pick} className="w-full overflow-x-auto md:hidden">
        {options.map((o) => (
          <ToggleGroupItem
            key={o.value}
            value={o.value}
            className="h-9 rounded-full px-3 text-[13px] aria-pressed:border-primary aria-pressed:bg-primary aria-pressed:text-primary-foreground"
          >
            {o.label}
          </ToggleGroupItem>
        ))}
      </ToggleGroup>
      <ToggleGroup variant="outline" spacing={0} value={[value]} onValueChange={pick} className="hidden rounded-md bg-background shadow-xs md:flex">
        {options.map((o) => (
          <ToggleGroupItem key={o.value} value={o.value} className="h-9 px-3 text-muted-foreground aria-pressed:bg-muted aria-pressed:text-foreground">
            {o.label}
          </ToggleGroupItem>
        ))}
      </ToggleGroup>
    </>
  );
}

"use client";
// Controls that read and write the page query (?cto, ?days, ?q, ...). The server pages re-render from it.
import { SearchIcon } from "lucide-react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { Input } from "@/components/ui/input";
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

// A text filter that writes ?<param>= a moment after the user stops typing.
export function QuerySearch({ param = "q", value, placeholder, className }: { param?: string; value: string; placeholder: string; className?: string }) {
  const setQuery = useSetQuery();
  const [text, setText] = useState(value);
  const first = useRef(true);
  useEffect(() => {
    if (first.current) {
      first.current = false;
      return;
    }
    const id = setTimeout(() => setQuery({ [param]: text.trim() || null }, true), 250);
    return () => clearTimeout(id);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- only the text triggers a new query
  }, [text]);
  return (
    <div className={cn("relative w-full shrink-0 md:w-80", className)}>
      <SearchIcon className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground" />
      <Input
        type="search"
        value={text}
        onChange={(e) => setText(e.target.value)}
        placeholder={placeholder}
        aria-label={placeholder}
        className="h-10 rounded-md pl-9 shadow-xs md:h-9"
      />
    </div>
  );
}

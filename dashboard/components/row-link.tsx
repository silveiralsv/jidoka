"use client";
// A table row that selects its target on click. Links inside the row (a ticket) keep their own target;
// keyboard users reach the same target through the row's name link.
import { useRouter } from "next/navigation";
import { cn } from "@/lib/utils";

// `href` null: a plain row.
export function RowLink({ href, className, children }: { href: string | null; className?: string; children: React.ReactNode }) {
  const router = useRouter();
  return (
    <div
      className={cn(href && "cursor-pointer hover:bg-muted/50", className)}
      onClick={(e) => {
        if (href && !(e.target as HTMLElement).closest("a")) router.push(href);
      }}
    >
      {children}
    </div>
  );
}

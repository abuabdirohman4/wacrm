"use client";

import { ArrowDown, ArrowUp, ArrowUpDown } from "lucide-react";
import { TableHead } from "@/components/ui/table";
import { cn } from "@/lib/utils";

interface SortableHeadProps extends React.ComponentProps<typeof TableHead> {
  /** null = not the active sort column. */
  direction: "asc" | "desc" | null;
  onSort: () => void;
}

/** Clickable table header: arrow shows the active sort column and its direction. */
export function SortableHead({ direction, onSort, className, children, ...props }: SortableHeadProps) {
  const Icon = direction === "asc" ? ArrowUp : direction === "desc" ? ArrowDown : ArrowUpDown;
  return (
    <TableHead
      {...props}
      aria-sort={direction === "asc" ? "ascending" : direction === "desc" ? "descending" : "none"}
      className={cn("text-muted-foreground", className)}
    >
      <button
        type="button"
        onClick={onSort}
        className={cn(
          "-mx-1 inline-flex items-center gap-1 rounded px-1 py-0.5 transition-colors hover:text-foreground",
          direction && "text-foreground",
        )}
      >
        {children}
        <Icon className={cn("size-3.5", !direction && "opacity-40")} />
      </button>
    </TableHead>
  );
}

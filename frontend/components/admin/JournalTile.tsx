import type { ReactNode } from "react";
import { cn } from "@/lib/utils";

/** Journal, computers: one small tile per topic (Café, Dépense, Caisse, Stock); its details open in a side panel. */
export function JournalTile({
  icon,
  iconClass,
  title,
  hotkey,
  sub,
  onClick,
  className,
  children,
}: {
  icon: ReactNode;
  iconClass: string;
  title: ReactNode;
  hotkey?: string;
  sub?: ReactNode;
  onClick: () => void;
  className?: string;
  /** Badges or a button on the right, outside the main button */
  children?: ReactNode;
}) {
  return (
    <div
      className={cn(
        "flex h-[54px] min-w-0 items-center gap-2 rounded-xl border bg-card pr-2.5 shadow-sm transition-[border-color,box-shadow] duration-200 hover:border-primary/40 hover:shadow motion-reduce:transition-none max-sm:hidden",
        className
      )}
    >
      <button
        type="button"
        onClick={onClick}
        aria-haspopup="dialog"
        className="flex h-full min-w-0 flex-1 items-center gap-2.5 rounded-xl pl-2.5 text-left"
      >
        <span
          aria-hidden
          className={cn(
            "grid h-[34px] w-[34px] shrink-0 place-items-center rounded-[10px] sm:max-[1340px]:hidden [&_svg]:h-4 [&_svg]:w-4",
            iconClass
          )}
        >
          {icon}
        </span>
        <span className="min-w-0">
          <span className="flex items-center gap-1.5 whitespace-nowrap text-sm font-bold">
            {title}
            {hotkey ? (
              <kbd className="rounded border bg-muted px-1.5 text-[10px] font-medium leading-4 text-muted-foreground">{hotkey}</kbd>
            ) : null}
          </span>
          {sub ? <span className="block truncate text-[11px] leading-4 text-muted-foreground">{sub}</span> : null}
        </span>
      </button>
      {children}
    </div>
  );
}

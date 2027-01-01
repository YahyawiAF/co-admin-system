"use client";

import type { ReactNode } from "react";
import { ChevronLeft } from "lucide-react";
import { cn } from "@/lib/utils";
import { Sheet, SheetClose, SheetContent, SheetTitle } from "@/components/ui/sheet";

/** Phones: a full screen that slides over the page, with a back arrow and an optional fixed footer. */
export function PhoneScreen({
  open,
  onOpenChange,
  title,
  side = "right",
  footer,
  wide = false,
  children,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  side?: "left" | "right";
  footer?: ReactNode;
  /** Used up to 768 px (seat screens), not only on phones under 640 px */
  wide?: boolean;
  children: ReactNode;
}) {
  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      {/* The back arrow replaces the sheet's own small cross */}
      <SheetContent
        side={side}
        aria-describedby={undefined}
        className={cn(
          "flex w-full flex-col gap-0 border-0 bg-background p-0 pt-[env(safe-area-inset-top)] [&>button:last-child]:hidden",
          wide
            ? "duration-300 motion-reduce:animate-none data-[state=open]:duration-300 sm:max-w-none md:hidden"
            : "sm:hidden",
        )}
      >
        <div className="flex h-[60px] shrink-0 items-center gap-1 pl-1.5 pr-4">
          <SheetClose aria-label="Retour" className="grid h-11 w-11 shrink-0 place-items-center rounded-full transition-colors duration-150 active:bg-muted">
            <ChevronLeft className="h-6 w-6" />
          </SheetClose>
          <SheetTitle className="truncate text-xl font-extrabold">{title}</SheetTitle>
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-4 pb-8">{children}</div>
        {footer ? (
          <div className="shrink-0 bg-card px-4 pb-[calc(0.875rem+env(safe-area-inset-bottom))] pt-3 shadow-[0_-1px_0_rgba(15,23,42,0.08)]">
            {footer}
          </div>
        ) : null}
      </SheetContent>
    </Sheet>
  );
}

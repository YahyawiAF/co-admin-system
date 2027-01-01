"use client";

import type { ReactNode } from "react";
import { PhoneScreen } from "@/components/admin/PhoneScreen";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { useIsNarrow } from "@/lib/use-is-phone";
import { cn } from "@/lib/utils";

/** Full screen under 768 px, a dialog on a computer. */
export function ResponsiveScreen({
  open,
  onOpenChange,
  title,
  footer,
  className,
  children,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  footer?: ReactNode;
  /** Dialog size on a computer */
  className?: string;
  children: ReactNode;
}) {
  const narrow = useIsNarrow();
  if (narrow) {
    return (
      <PhoneScreen wide open={open} onOpenChange={onOpenChange} title={title} footer={footer}>
        {children}
      </PhoneScreen>
    );
  }
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent aria-describedby={undefined} className={cn("max-h-[94vh] overflow-y-auto sm:max-w-md", className)}>
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
        </DialogHeader>
        {children}
        {footer}
      </DialogContent>
    </Dialog>
  );
}

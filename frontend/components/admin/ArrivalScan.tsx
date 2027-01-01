"use client";

import { useState } from "react";
import dynamic from "next/dynamic";
import { QrCode, ScanLine } from "lucide-react";
import { useStaffAccess } from "@/lib/staff-access";
import { cn } from "@/lib/utils";

const ScanShareScreen = dynamic(() => import("./ScanShareScreen").then((m) => m.ScanShareScreen));
const CheckInScanDialog = dynamic(() => import("./CheckInScanDialog").then((m) => m.CheckInScanDialog));

export type ArrivalScanKind = "share" | "scan";

/** « Faire scanner » and « Scanner », side by side. */
export function ArrivalScanButtons({ onOpen, glass = false, className }: { onOpen: (k: ArrivalScanKind) => void; glass?: boolean; className?: string }) {
  const { can } = useStaffAccess();
  if (!can("journal", "write")) return null;
  const look = glass
    ? "border border-white/35 bg-white/15 text-white"
    : "border-2 border-indigo-200 bg-card text-indigo-700 dark:border-indigo-900 dark:text-indigo-200";
  return (
    <div className={cn("grid grid-cols-2 gap-2", className)}>
      {(
        [
          ["share", "Faire scanner", QrCode],
          ["scan", "Scanner", ScanLine],
        ] as const
      ).map(([kind, label, Icon]) => (
        <button
          key={kind}
          type="button"
          onClick={() => onOpen(kind)}
          className={cn(
            "flex h-14 min-w-0 items-center justify-center gap-1.5 rounded-2xl px-1.5 text-[15px] font-extrabold transition-transform duration-150 active:scale-95 motion-reduce:transition-none",
            look,
          )}
        >
          <Icon className="h-5 w-5 shrink-0" />
          <span className="truncate">{label}</span>
        </button>
      ))}
    </div>
  );
}

/** The two screens, mounted once per page. */
export function ArrivalScanScreens({ open, setOpen }: { open: ArrivalScanKind | null; setOpen: (k: ArrivalScanKind | null) => void }) {
  return (
    <>
      <ScanShareScreen open={open === "share"} onOpenChange={(o) => setOpen(o ? "share" : null)} />
      <CheckInScanDialog open={open === "scan"} onOpenChange={(o) => setOpen(o ? "scan" : null)} />
    </>
  );
}

/** Both, for a page that only needs the buttons. */
export function ArrivalScan(props: { glass?: boolean; className?: string }) {
  const [open, setOpen] = useState<ArrivalScanKind | null>(null);
  return (
    <>
      <ArrivalScanButtons {...props} onOpen={setOpen} />
      <ArrivalScanScreens open={open} setOpen={setOpen} />
    </>
  );
}

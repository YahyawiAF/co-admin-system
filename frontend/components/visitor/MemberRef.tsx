"use client";

import { useEffect, useState } from "react";
import { useParams, usePathname } from "next/navigation";
import { Check, Copy } from "lucide-react";
import { toast } from "sonner";
import { useMobileStatus } from "@/lib/hooks/use-mobile-status";
import { takeScanNote } from "@/lib/scan-code";
import { useVisitorSession } from "@/lib/visitor-session";
import { loadVisitorCache } from "@/lib/visitorCache";
import { cn } from "@/lib/utils";

/** My reference, from the last known data when there is no internet. */
export function useMyRef(): string | null {
  const { org } = useParams<{ org: string }>();
  const { memberId } = useVisitorSession();
  const { data: status } = useMobileStatus();
  const cached = typeof window === "undefined" ? null : loadVisitorCache(org);
  return status?.member?.ref ?? (cached?.memberId === memberId ? cached?.ref : null) ?? null;
}

export function useCopyRef(value: string | null) {
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    if (!copied) return;
    const t = setTimeout(() => setCopied(false), 1500);
    return () => clearTimeout(t);
  }, [copied]);
  const copy = async () => {
    if (!value) return;
    try {
      await navigator.clipboard.writeText(value);
      setCopied(true);
    } catch {
      toast.message(`Ta référence : ${value}`);
    }
  };
  return { copied, copy };
}

/** Small reference in the shared header: always the same place, tap to copy. */
export function MyRefChip({ className }: { className?: string }) {
  const ref = useMyRef();
  const { copied, copy } = useCopyRef(ref);
  if (!ref) return null;
  return (
    <button
      type="button"
      onClick={() => void copy()}
      aria-label={copied ? "Référence copiée" : `Ma référence ${ref}, toucher pour copier`}
      className={cn(
        // The button is small, the finger area is not
        "relative inline-flex h-[22px] items-center gap-1 rounded-md bg-indigo-50 px-1.5 font-mono text-[13px] font-extrabold tracking-wider text-indigo-700 transition-colors duration-150 after:absolute after:-inset-x-2 after:-bottom-2 after:-top-3 active:bg-indigo-100",
        className,
      )}
    >
      {ref}
      {copied ? <Check className="h-3 w-3 text-emerald-600" strokeWidth={3} /> : <Copy className="h-3 w-3 opacity-60" />}
    </button>
  );
}

/** What became of the scanned QR, told once the next page is there. */
export function ScanNoteToast() {
  const { org } = useParams<{ org: string }>();
  const pathname = usePathname();
  const onEntry = pathname.endsWith("/entry");
  useEffect(() => {
    if (onEntry) return;
    const note = takeScanNote(org);
    if (!note) return;
    // Next tick: the toaster mounts after this page
    setTimeout(() => (note.good ? toast.success : toast.warning)(note.text, { duration: 8000 }), 300);
  }, [org, onEntry]);
  return null;
}

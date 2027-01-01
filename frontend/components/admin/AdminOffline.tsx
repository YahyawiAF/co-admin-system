"use client";

import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { format, isToday } from "date-fns";
import { WifiOff } from "lucide-react";
import { useNavItems } from "@/components/admin/admin-nav";
import { lastOnlineAt, onServerChange, savePages, serverFailed } from "@/lib/admin-offline";
import { useRealtime } from "@/lib/realtime/RealtimeProvider";
import { cn } from "@/lib/utils";

const SAVE_PAGES_AFTER_MS = 10_000;

/** Windows the pages load only when opened: their code is not named in the page, so it is fetched here. */
const loadWindows = () =>
  Promise.all([
    import("@/components/admin/JournalEditSheet"),
    import("@/components/admin/AssignSeatDialog"),
    import("@/components/admin/stock/BuyDialogs"),
    import("@/components/admin/MemberDetailSheet"),
    import("@/components/admin/MemberLedgerDialog"),
    import("@/components/admin/finance/QuickExpenseDialog"),
    import("@/components/admin/JournalReglerDialog"),
    import("@/components/admin/JournalCaisseDrawer"),
    import("@/components/admin/ScanShareScreen"),
    import("@/components/admin/CheckInScanDialog"),
  ]);

const onNetwork = (l: () => void) => {
  window.addEventListener("online", l);
  window.addEventListener("offline", l);
  return () => {
    window.removeEventListener("online", l);
    window.removeEventListener("offline", l);
  };
};

/** « Hors ligne depuis 14:32 » on every admin page, and fresh lists once the server answers again. */
export function AdminOffline() {
  const qc = useQueryClient();
  const { connected } = useRealtime();
  const online = useSyncExternalStore(onNetwork, () => navigator.onLine, () => true);
  const failed = useSyncExternalStore(onServerChange, serverFailed, () => false);
  // One failed call while the live link is up is not « offline »
  const offline = !online || (failed && !connected);

  const [since, setSince] = useState("");
  const wasOffline = useRef(false);
  useEffect(() => {
    if (offline) {
      wasOffline.current = true;
      const at = lastOnlineAt();
      setSince(at ? ` depuis ${format(at, isToday(at) ? "HH:mm" : "dd/MM HH:mm")}` : "");
    } else if (wasOffline.current) {
      wasOffline.current = false;
      void qc.invalidateQueries();
    }
  }, [offline, qc]);

  const paths = [...new Set(useNavItems().map((i) => i.href.split("?")[0]))].join(" ");
  useEffect(() => {
    const t = setTimeout(() => {
      loadWindows().catch(() => undefined);
      void savePages(paths.split(" "));
    }, SAVE_PAGES_AFTER_MS);
    return () => clearTimeout(t);
  }, [paths]);

  return (
    <div
      role="status"
      className={cn(
        "sticky top-[calc(58px+env(safe-area-inset-top))] z-20 grid transition-[grid-template-rows,opacity,visibility] duration-300 ease-out motion-reduce:transition-none sm:top-14",
        offline ? "grid-rows-[1fr] opacity-100" : "invisible grid-rows-[0fr] opacity-0"
      )}
    >
      <div className="overflow-hidden">
        <p className="flex items-center justify-center gap-2 bg-amber-100 px-4 py-2 text-sm font-semibold text-amber-950">
          <WifiOff className="h-4 w-4 shrink-0" />
          {offline || since ? `Hors ligne${since} · lecture seule` : null}
        </p>
      </div>
    </div>
  );
}

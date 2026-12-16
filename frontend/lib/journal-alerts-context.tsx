"use client";

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type MutableRefObject,
  type ReactNode,
} from "react";
import type { Abonnement, Journal } from "@/lib/types";

export type JournalAlertsData = {
  rows: Journal[];
  subByMember: Map<string, Abonnement>;
  tomorrowReservations: Journal[];
  paymentRemindAbos: Abonnement[];
  /** Café products with no stock left (hidden on the mobile app) */
  outOfStock?: { id: string; name: string }[];
  now: number;
};

export type JournalAlertsActions = {
  onFocusRow?: (row: Journal) => void;
  onFilterOverstay?: () => void;
  onFilterLeavingSoon?: () => void;
  onViewTomorrow?: () => void;
  onViewPaymentRemind?: () => void;
};

/** @deprecated use JournalAlertsData */
export type JournalAlertsPayload = JournalAlertsData & JournalAlertsActions;

type Ctx = {
  data: JournalAlertsData | null;
  setData: (d: JournalAlertsData | null) => void;
  actionsRef: MutableRefObject<JournalAlertsActions>;
  open: boolean;
  setOpen: (v: boolean) => void;
  /** Reminder id → hidden until (ms) */
  snoozed: Record<string, number>;
  snooze: (id: string, until: number) => void;
};

const SNOOZE_KEY = "journal-rappels-snooze";

// shortcut: snooze is kept per browser (localStorage), move it to the server if several people share the desk.
function readSnoozed(): Record<string, number> {
  try {
    const all = JSON.parse(localStorage.getItem(SNOOZE_KEY) || "{}") as Record<string, number>;
    return Object.fromEntries(Object.entries(all).filter(([, until]) => until > Date.now()));
  } catch {
    return {};
  }
}

const JournalAlertsContext = createContext<Ctx | null>(null);

export function JournalAlertsProvider({ children }: { children: ReactNode }) {
  const [data, setData] = useState<JournalAlertsData | null>(null);
  const [open, setOpen] = useState(false);
  const actionsRef = useRef<JournalAlertsActions>({});
  const [snoozed, setSnoozed] = useState<Record<string, number>>({});

  useEffect(() => setSnoozed(readSnoozed()), []);

  const snooze = useCallback((id: string, until: number) => {
    setSnoozed((prev) => {
      const next = { ...prev, [id]: until };
      try {
        localStorage.setItem(SNOOZE_KEY, JSON.stringify(next));
      } catch {
        /* ignore */
      }
      return next;
    });
  }, []);

  const value = useMemo(
    () => ({ data, setData, actionsRef, open, setOpen, snoozed, snooze }),
    [data, open, snoozed, snooze],
  );

  return (
    <JournalAlertsContext.Provider value={value}>
      {children}
    </JournalAlertsContext.Provider>
  );
}

export function useJournalAlerts() {
  const ctx = useContext(JournalAlertsContext);
  if (!ctx) {
    throw new Error("useJournalAlerts must be used within JournalAlertsProvider");
  }
  return ctx;
}

/** Register journal alert data (stable deps only — callbacks go via actionsRef). */
export function useJournalAlertsDataEffect(data: JournalAlertsData | null) {
  const { setData } = useJournalAlerts();

  useEffect(() => {
    setData(data);
    return () => setData(null);
  }, [data, setData]);
}

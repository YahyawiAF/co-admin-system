"use client";

import { useMemo, useState } from "react";
import { toast } from "sonner";
import { Wifi } from "lucide-react";
import { QuestSheet } from "@/components/visitor/quest/QuestSheet";
import { mobileApi } from "@/lib/api/resources";

type SpaceWifiSource = { wifiSsid?: string | null; wifiPassword?: string | null };

/** App pointage refused off the space Wi-Fi (server « OFF_WIFI »): join it, then retry. */
export function WifiGateSheet({
  open,
  onOpenChange,
  spaces,
  memberId,
  retrying,
  onRetry,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  spaces: SpaceWifiSource[];
  memberId: string | null;
  retrying: boolean;
  onRetry: () => void;
}) {
  const [asked, setAsked] = useState(false);
  const networks = useMemo(() => {
    const seen = new Map<string, { ssid: string; password: string }>();
    for (const s of spaces) {
      const ssid = (s.wifiSsid || "").trim();
      if (ssid) seen.set(ssid.toLowerCase(), { ssid, password: (s.wifiPassword || "").trim() });
    }
    return [...seen.values()];
  }, [spaces]);

  const copy = async (password: string) => {
    try {
      await navigator.clipboard.writeText(password);
      toast.success("Code copié");
    } catch {
      toast.error("Copie impossible");
    }
  };

  const askReception = async () => {
    if (!memberId || asked) return;
    try {
      await mobileApi.sendVisitorStaffMessage({
        memberId,
        text: "📶 Je suis à l’accueil sans Wi-Fi, tu peux me pointer ?",
      });
      setAsked(true);
      toast.success("L’accueil est prévenu");
    } catch (e) {
      toast.error((e as Error).message);
    }
  };

  return (
    <QuestSheet
      open={open}
      onOpenChange={onOpenChange}
      eyebrow="Pointage"
      icon={<Wifi className="h-5 w-5" />}
      title="Connecte-toi au Wi-Fi"
      subtitle="Puis appuie sur Réessayer."
      footer={
        <div className="space-y-1">
          <button
            type="button"
            disabled={retrying}
            onClick={onRetry}
            className="h-12 w-full rounded-full bg-gradient-to-r from-indigo-600 to-violet-600 font-extrabold text-white transition-transform duration-150 active:scale-[0.98] disabled:opacity-70 motion-reduce:transition-none"
          >
            {retrying ? "…" : "Réessayer"}
          </button>
          <button
            type="button"
            disabled={asked}
            onClick={askReception}
            className="h-10 w-full text-[13px] font-semibold text-slate-500 transition-colors duration-200 disabled:text-emerald-600"
          >
            {asked ? "Accueil prévenu ✓" : "Pas de Wi-Fi ? Demander à l’accueil"}
          </button>
        </div>
      }
    >
      <div className="space-y-2">
        {networks.map((n, i) => (
          <div
            key={n.ssid}
            style={{ animationDelay: `${i * 60}ms` }}
            className="v-rise flex items-center justify-between gap-3 rounded-2xl border border-slate-200 px-3 py-2.5"
          >
            <p className="min-w-0 truncate font-mono font-bold text-slate-900">{n.ssid}</p>
            {n.password ? (
              <button
                type="button"
                onClick={() => copy(n.password)}
                className="shrink-0 rounded-full bg-indigo-50 px-3 py-1.5 text-[13px] font-bold text-indigo-700 transition-colors duration-200 hover:bg-indigo-100"
              >
                Copier le code
              </button>
            ) : null}
          </div>
        ))}
      </div>
    </QuestSheet>
  );
}

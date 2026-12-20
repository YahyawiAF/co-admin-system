"use client";

import { useEffect, useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import QRCode from "qrcode";
import { Download, Wifi } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Switch } from "@/components/ui/switch";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { organizationsApi, type WifiCheck } from "@/lib/api/resources";
import { cn } from "@/lib/utils";

const QUERY_KEY = ["space-wifi"];
const RECEPTION_PC_KEY = "cowork-reception-pc";
const BEAT_MS = 2 * 60_000;
/** Same as the server's SPACE_IP_FRESH_MS */
const FRESH_MS = 10 * 60_000;

function isReceptionPc() {
  try {
    return localStorage.getItem(RECEPTION_PC_KEY) === "1";
  } catch {
    return false;
  }
}

/**
 * Admin layout: the reception PC tells the server the space's public IP every 2 min,
 * so app pointage can check « on the space Wi-Fi » even when the box changes its IP.
 */
export function useSpaceWifiBeat(enabled: boolean) {
  useEffect(() => {
    if (!enabled) return;
    const beat = () => {
      if (isReceptionPc()) organizationsApi.spaceWifiBeat().catch(() => {});
    };
    beat();
    const t = setInterval(beat, BEAT_MS);
    return () => clearInterval(t);
  }, [enabled]);
}

/** WIFI: QR format (phone camera joins the network); \ ; , : " must be escaped */
function wifiQrText(ssid: string, password: string) {
  const esc = (v: string) => v.replace(/([\\;,:"])/g, "\\$1");
  return password
    ? `WIFI:T:WPA;S:${esc(ssid)};P:${esc(password)};;`
    : `WIFI:T:nopass;S:${esc(ssid)};;`;
}

type SpaceWifiSource = { wifiSsid?: string | null; wifiPassword?: string | null };

const MODES: { value: WifiCheck; label: string }[] = [
  { value: "OFF", label: "Arrêt" },
  { value: "NOTE", label: "Noter" },
  { value: "BLOCK", label: "Bloquer" },
];

/** Espace: app pointage only on the space Wi-Fi + Wi-Fi QR codes for reception. */
export function SpaceWifiSettings({ spaces }: { spaces: SpaceWifiSource[] }) {
  const qc = useQueryClient();
  const { data } = useQuery({
    queryKey: QUERY_KEY,
    queryFn: () => organizationsApi.spaceWifi(),
    refetchInterval: 60_000,
    retry: false,
  });
  const [receptionPc, setReceptionPc] = useState(false);
  useEffect(() => setReceptionPc(isReceptionPc()), []);

  const save = useMutation({
    mutationFn: (mode: WifiCheck) => organizationsApi.updateSpaceWifi(mode),
    onSuccess: (d) => qc.setQueryData(QUERY_KEY, d),
    onError: (e: Error) => toast.error(e.message),
  });

  const toggleReceptionPc = (on: boolean) => {
    try {
      if (on) localStorage.setItem(RECEPTION_PC_KEY, "1");
      else localStorage.removeItem(RECEPTION_PC_KEY);
    } catch {
      toast.error("Ce navigateur bloque le réglage");
      return;
    }
    setReceptionPc(on);
    if (on) {
      organizationsApi
        .spaceWifiBeat()
        .then(() => qc.invalidateQueries({ queryKey: QUERY_KEY }))
        .catch((e: Error) => toast.error(e.message));
    }
  };

  const networks = useMemo(() => {
    const seen = new Map<string, { ssid: string; password: string }>();
    for (const s of spaces) {
      const ssid = (s.wifiSsid || "").trim();
      if (!ssid) continue;
      const password = (s.wifiPassword || "").trim();
      seen.set(`${ssid.toLowerCase()}|${password}`, { ssid, password });
    }
    return [...seen.values()];
  }, [spaces]);

  const [qrs, setQrs] = useState<Record<string, string>>({});
  useEffect(() => {
    let alive = true;
    Promise.all(
      networks.map(async (n) => [n.ssid, await QRCode.toDataURL(wifiQrText(n.ssid, n.password), { width: 480, margin: 1 })] as const)
    )
      .then((rows) => alive && setQrs(Object.fromEntries(rows)))
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, [networks]);

  const seenAt = data?.seenAt ? new Date(data.seenAt) : null;
  const minutes = seenAt ? Math.max(0, Math.round((Date.now() - seenAt.getTime()) / 60_000)) : null;
  const fresh = seenAt ? Date.now() - seenAt.getTime() < FRESH_MS : false;

  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2 text-base">
          <Wifi className="h-4 w-4" aria-hidden />
          Pointage Wi-Fi
        </CardTitle>
      </CardHeader>
      <CardContent className="space-y-4">
        <div className="flex items-center gap-2 text-sm">
          <span
            className={cn(
              "h-2.5 w-2.5 rounded-full transition-colors duration-300 motion-reduce:transition-none",
              fresh ? "bg-emerald-500" : "bg-amber-500"
            )}
          />
          {fresh
            ? `Internet de l’espace · vu il y a ${minutes} min`
            : "Pas vu · activez « PC de l’accueil » sur le PC de l’accueil"}
        </div>

        <label className="flex items-center justify-between gap-3 rounded-xl border p-3">
          <span className="font-medium">Ce PC est à l’accueil</span>
          <Switch checked={receptionPc} onCheckedChange={toggleReceptionPc} />
        </label>

        <div className="grid grid-cols-3 gap-1 rounded-full bg-slate-100 p-1 text-sm font-semibold dark:bg-muted">
          {MODES.map((m) => (
            <button
              key={m.value}
              type="button"
              disabled={save.isPending}
              onClick={() => save.mutate(m.value)}
              className={cn(
                "rounded-full py-2 transition-colors duration-200 motion-reduce:transition-none",
                data?.mode === m.value
                  ? "bg-white text-indigo-700 shadow-sm dark:bg-background"
                  : "text-slate-600 hover:text-slate-900"
              )}
            >
              {m.label}
            </button>
          ))}
        </div>
        <p className="text-sm text-muted-foreground">
          Aujourd’hui : <b className="text-foreground">{data?.offWifiToday ?? 0}</b> pointage(s) 📶 4G
        </p>

        {networks.length ? (
          <div className="grid gap-3 sm:grid-cols-2">
            {networks.map((n) => (
              <div key={n.ssid} className="flex flex-col items-center gap-2 rounded-xl border p-3">
                {qrs[n.ssid] ? (
                  <img
                    src={qrs[n.ssid]}
                    alt={`QR Wi-Fi ${n.ssid}`}
                    className="h-36 w-36 rounded-lg bg-white p-1 animate-in fade-in-0 zoom-in-95 duration-300 motion-reduce:animate-none"
                  />
                ) : (
                  <div className="h-36 w-36 rounded-lg bg-slate-50" />
                )}
                <p className="font-mono text-sm font-semibold">{n.ssid}</p>
                {qrs[n.ssid] ? (
                  <Button asChild variant="ghost" size="sm">
                    <a href={qrs[n.ssid]} download={`wifi-${n.ssid.replace(/\s+/g, "-")}.png`}>
                      <Download className="mr-2 h-4 w-4" aria-hidden />
                      QR à imprimer
                    </a>
                  </Button>
                ) : null}
              </div>
            ))}
          </div>
        ) : null}
      </CardContent>
    </Card>
  );
}

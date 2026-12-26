"use client";

import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { Wifi } from "lucide-react";
import {
  AlertDialog,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { organizationsApi, type WifiCheck } from "@/lib/api/resources";
import { cn } from "@/lib/utils";

const QUERY_KEY = ["space-wifi"];
const BEAT_KEY = ["space-wifi-beat"];
/** Address someone said « Non » to on this computer: { ip, at } */
const NOT_SPACE_KEY = "cowork-not-space-ip";
const NOT_SPACE_MS = 12 * 60 * 60_000;
const BEAT_MS = 2 * 60_000;
/** Same as the server's SPACE_IP_FRESH_MS */
const FRESH_MS = 10 * 60_000;

function saidNo(ip: string) {
  try {
    const no = JSON.parse(localStorage.getItem(NOT_SPACE_KEY) || "null");
    return no?.ip === ip && Date.now() - no.at < NOT_SPACE_MS;
  } catch {
    return false;
  }
}

/** A phone can be in the space but on 4G: only computers may name a new address */
const isPhone = () => /Mobi|Android|iPhone|iPad/i.test(navigator.userAgent);

function useSpaceAddress() {
  const qc = useQueryClient();
  const { data } = useQuery({
    queryKey: BEAT_KEY,
    queryFn: () => organizationsApi.spaceWifiBeat(),
    refetchInterval: BEAT_MS,
    refetchIntervalInBackground: true,
    retry: false,
  });
  const confirm = useMutation({
    mutationFn: (ip: string) => organizationsApi.spaceWifiBeat({ confirmIp: ip }),
    onSuccess: (d) => {
      qc.setQueryData(BEAT_KEY, d);
      qc.invalidateQueries({ queryKey: QUERY_KEY });
      qc.invalidateQueries({ queryKey: ["staff-shift-beat"] });
      if (!d.ask) toast.success("Wi-Fi de l’espace enregistré");
    },
    onError: (e: Error) => toast.error(e.message),
  });
  return { ask: data?.ask && !isPhone() ? data.ask : null, confirm };
}

/** Every admin screen: keeps the space's address fresh, asks before saving a new one. */
export function SpaceAddressPrompt() {
  const { ask, confirm } = useSpaceAddress();
  const [no, setNo] = useState<string | null>(null);
  const sayNo = () => {
    if (!ask) return;
    setNo(ask);
    organizationsApi.spaceWifiBeat({ refuseIp: ask }).catch(() => {});
    try {
      localStorage.setItem(NOT_SPACE_KEY, JSON.stringify({ ip: ask, at: Date.now() }));
    } catch {
      /* asked again after a reload */
    }
  };

  return (
    <AlertDialog open={!!ask && ask !== no && !saidNo(ask)}>
      <AlertDialogContent className="max-w-sm rounded-3xl motion-reduce:animate-none">
        <AlertDialogHeader>
          <AlertDialogTitle className="flex items-center justify-center gap-2 sm:justify-start">
            <Wifi className="h-5 w-5 text-indigo-600" aria-hidden />
            Ce PC est sur le Wi-Fi de l’espace ?
          </AlertDialogTitle>
          <AlertDialogDescription>Ailleurs ou en 4G : réponds Non.</AlertDialogDescription>
        </AlertDialogHeader>
        <div className="grid grid-cols-2 gap-2">
          <Button variant="outline" size="lg" disabled={confirm.isPending} onClick={sayNo}>
            Non
          </Button>
          <Button size="lg" disabled={confirm.isPending} onClick={() => ask && confirm.mutate(ask)}>
            Oui
          </Button>
        </div>
      </AlertDialogContent>
    </AlertDialog>
  );
}

const MODES: { value: WifiCheck; label: string }[] = [
  { value: "OFF", label: "Arrêt" },
  { value: "NOTE", label: "Noter" },
  { value: "BLOCK", label: "Bloquer" },
];

/** Espace › Wi-Fi: app pointage only on the space Wi-Fi. */
export function SpaceWifiSettings() {
  const qc = useQueryClient();
  const { data } = useQuery({
    queryKey: QUERY_KEY,
    queryFn: () => organizationsApi.spaceWifi(),
    refetchInterval: 60_000,
    retry: false,
  });
  const { ask, confirm } = useSpaceAddress();

  const save = useMutation({
    mutationFn: (mode: WifiCheck) => organizationsApi.updateSpaceWifi(mode),
    onSuccess: (d) => qc.setQueryData(QUERY_KEY, d),
    onError: (e: Error) => toast.error(e.message),
  });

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
            : "Pas vu · ouvrez l’admin sur un PC de l’espace"}
        </div>

        {data?.answer ? (
          <p className="text-sm text-muted-foreground">
            {data.answer.yes ? "Nouvelle adresse confirmée par" : "Adresse inchangée · Non de"}{" "}
            <b className="text-foreground">{data.answer.by || "—"}</b> ·{" "}
            {new Date(data.answer.at).toLocaleString("fr-FR", {
              day: "numeric",
              month: "short",
              hour: "2-digit",
              minute: "2-digit",
            })}
          </p>
        ) : null}
        {/* Someone tapped « Non » by mistake */}
        {ask ? (
          <Button variant="outline" className="w-full" disabled={confirm.isPending} onClick={() => confirm.mutate(ask)}>
            Ce PC est sur le Wi-Fi de l’espace
          </Button>
        ) : null}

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
      </CardContent>
    </Card>
  );
}

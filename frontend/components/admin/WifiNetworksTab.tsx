"use client";

import { useEffect, useMemo, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import QRCode from "qrcode";
import { Download, Plus } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { SpaceWifiSettings } from "@/components/admin/SpaceWifiSettings";
import { facilityApi } from "@/lib/api/resources";
import type { Space } from "@/lib/types";
import { cn } from "@/lib/utils";

type Network = { ssid: string; password: string; spaceIds: string[] };

/** WIFI: QR format (phone camera joins the network); \ ; , : " must be escaped */
function wifiQrText(ssid: string, password: string) {
  const esc = (v: string) => v.replace(/([\\;,:"])/g, "\\$1");
  return password
    ? `WIFI:T:WPA;S:${esc(ssid)};P:${esc(password)};;`
    : `WIFI:T:nopass;S:${esc(ssid)};;`;
}

/** Each space stores its own Wi-Fi; here the same name + code across spaces is one network. */
function groupNetworks(spaces: Space[]): Network[] {
  const byKey = new Map<string, Network>();
  for (const s of spaces) {
    const ssid = (s.wifiSsid || "").trim();
    if (!ssid) continue;
    const password = (s.wifiPassword || "").trim();
    const key = `${ssid.toLowerCase()}|${password}`;
    const n = byKey.get(key) ?? { ssid, password, spaceIds: [] };
    n.spaceIds.push(s.id);
    byKey.set(key, n);
  }
  return [...byKey.values()];
}

type Draft = { original: Network | null; ssid: string; password: string; spaceIds: string[] };

/** Espace › Wi-Fi: add / change / remove networks, QR to print, pointage Wi-Fi. */
export function WifiNetworksTab({ spaces }: { spaces: Space[] }) {
  const qc = useQueryClient();
  const networks = useMemo(() => groupNetworks(spaces), [spaces]);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [saving, setSaving] = useState(false);
  const [qrs, setQrs] = useState<Record<string, string>>({});

  useEffect(() => {
    let alive = true;
    Promise.all(
      networks.map(
        async (n) => [`${n.ssid}|${n.password}`, await QRCode.toDataURL(wifiQrText(n.ssid, n.password), { width: 480, margin: 1 })] as const
      )
    )
      .then((rows) => alive && setQrs(Object.fromEntries(rows)))
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, [networks]);

  const spaceName = (id: string) => spaces.find((s) => s.id === id)?.name || "—";

  /** Writes the network on the chosen spaces and clears it from spaces taken off it. */
  const apply = async (
    set: string[],
    clear: string[],
    wifi: { wifiSsid: string | null; wifiPassword: string | null },
    done: string
  ) => {
    setSaving(true);
    try {
      await Promise.all([
        ...set.map((id) => facilityApi.updateSpace(id, wifi)),
        ...clear.map((id) => facilityApi.updateSpace(id, { wifiSsid: null, wifiPassword: null })),
      ]);
      await qc.invalidateQueries({ queryKey: ["facility-layout"] });
      toast.success(done);
      setDraft(null);
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setSaving(false);
    }
  };

  const save = () => {
    if (!draft) return;
    const ssid = draft.ssid.trim();
    if (!ssid) return toast.error("Nom du Wi-Fi manquant");
    if (!draft.spaceIds.length) return toast.error("Choisissez au moins un espace");
    const clear = (draft.original?.spaceIds || []).filter((id) => !draft.spaceIds.includes(id));
    void apply(draft.spaceIds, clear, { wifiSsid: ssid, wifiPassword: draft.password.trim() || null }, "Wi-Fi enregistré");
  };

  const toggleSpace = (id: string) =>
    setDraft((d) =>
      d && { ...d, spaceIds: d.spaceIds.includes(id) ? d.spaceIds.filter((x) => x !== id) : [...d.spaceIds, id] }
    );

  const form = draft ? (
    <div className="space-y-3 border-b pb-4 animate-in fade-in-0 slide-in-from-top-1 duration-200 motion-reduce:animate-none">
      <div className="grid gap-3 sm:grid-cols-2">
        <div className="space-y-1">
          <Label htmlFor="wifi-ssid">Nom</Label>
          <Input
            id="wifi-ssid"
            autoFocus
            value={draft.ssid}
            onChange={(e) => setDraft({ ...draft, ssid: e.target.value })}
            placeholder="Collabora"
          />
        </div>
        <div className="space-y-1">
          <Label htmlFor="wifi-pass">Code</Label>
          <Input
            id="wifi-pass"
            value={draft.password}
            onChange={(e) => setDraft({ ...draft, password: e.target.value })}
          />
        </div>
      </div>
      <div className="space-y-1.5">
        <p className="text-sm">Pour quels espaces ?</p>
        <div className="flex flex-wrap gap-1.5">
          {spaces.map((s) => {
            const on = draft.spaceIds.includes(s.id);
            return (
              <button
                key={s.id}
                type="button"
                aria-pressed={on}
                onClick={() => toggleSpace(s.id)}
                className={cn(
                  "rounded-full px-3 py-1 text-sm transition-colors duration-200 motion-reduce:transition-none",
                  on ? "bg-indigo-600 text-white" : "bg-slate-100 text-slate-700 hover:bg-slate-200 dark:bg-muted dark:text-foreground"
                )}
              >
                {s.name}
              </button>
            );
          })}
        </div>
      </div>
      <div className="flex flex-wrap gap-2">
        <Button size="sm" disabled={saving} onClick={save}>
          Enregistrer
        </Button>
        <Button size="sm" variant="ghost" disabled={saving} onClick={() => setDraft(null)}>
          Annuler
        </Button>
        {draft.original ? (
          <Button
            size="sm"
            variant="ghost"
            className="ml-auto text-rose-600 hover:text-rose-700"
            disabled={saving}
            onClick={() =>
              void apply([], draft.original!.spaceIds, { wifiSsid: null, wifiPassword: null }, "Wi-Fi supprimé")
            }
          >
            Supprimer
          </Button>
        ) : null}
      </div>
    </div>
  ) : null;

  return (
    <div className="space-y-4">
      <Card>
        <CardHeader className="flex flex-row items-center justify-between space-y-0">
          <CardTitle className="text-base">Réseaux Wi-Fi</CardTitle>
          <Button
            size="sm"
            onClick={() => setDraft({ original: null, ssid: "", password: "", spaceIds: [] })}
            disabled={!!draft && !draft.original}
          >
            <Plus className="mr-1 h-4 w-4" aria-hidden />
            Ajouter un Wi-Fi
          </Button>
        </CardHeader>
        <CardContent>
          {draft && !draft.original ? form : null}
          <div className="divide-y">
            {networks.map((n) =>
              draft?.original?.ssid === n.ssid && draft.original.password === n.password ? (
                <div key={`${n.ssid}|${n.password}`} className="py-3">
                  {form}
                </div>
              ) : (
                <div
                  key={`${n.ssid}|${n.password}`}
                  className="flex items-center gap-3 py-3 animate-in fade-in-0 duration-200 motion-reduce:animate-none"
                >
                  {qrs[`${n.ssid}|${n.password}`] ? (
                    <img src={qrs[`${n.ssid}|${n.password}`]} alt={`QR Wi-Fi ${n.ssid}`} className="h-14 w-14 shrink-0 rounded bg-white" />
                  ) : (
                    <div className="h-14 w-14 shrink-0 rounded bg-slate-50" />
                  )}
                  <div className="min-w-0 flex-1">
                    <p className="truncate font-mono font-semibold">{n.ssid}</p>
                    <p className="truncate text-xs text-muted-foreground">{n.spaceIds.map(spaceName).join(" · ")}</p>
                  </div>
                  <Button
                    size="sm"
                    variant="ghost"
                    onClick={() => setDraft({ original: n, ssid: n.ssid, password: n.password, spaceIds: n.spaceIds })}
                  >
                    Modifier
                  </Button>
                  {qrs[`${n.ssid}|${n.password}`] ? (
                    <Button asChild size="sm" variant="ghost">
                      <a href={qrs[`${n.ssid}|${n.password}`]} download={`wifi-${n.ssid.replace(/\s+/g, "-")}.png`}>
                        <Download className="mr-1 h-4 w-4" aria-hidden />
                        QR
                      </a>
                    </Button>
                  ) : null}
                </div>
              )
            )}
            {!networks.length && !draft ? (
              <p className="py-3 text-sm text-muted-foreground">Aucun Wi-Fi pour le moment.</p>
            ) : null}
          </div>
        </CardContent>
      </Card>

      <SpaceWifiSettings />
    </div>
  );
}

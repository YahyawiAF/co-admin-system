"use client";

import { useEffect, useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { format } from "date-fns";
import { fr } from "date-fns/locale";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { Switch } from "@/components/ui/switch";
import { cn } from "@/lib/utils";
import { analyticsApi } from "@/lib/api/resources";
import type { PerformanceOverview, PerformanceSettings } from "@/lib/types";
import { money as dt } from "./finance-ui";

export const closeLabel = (h: number) => (h === 24 ? "minuit" : h > 24 ? `${h - 24}h (lendemain)` : `${h}h`);

export function SettingsDialog({
  open,
  onOpenChange,
  settings,
}: {
  open: boolean;
  onOpenChange: (o: boolean) => void;
  settings?: PerformanceSettings;
}) {
  const queryClient = useQueryClient();
  const [form, setForm] = useState<PerformanceSettings | null>(null);
  useEffect(() => {
    if (open && settings) setForm(settings);
  }, [open, settings]);

  const save = useMutation({
    mutationFn: (s: PerformanceSettings) =>
      analyticsApi.updatePerformanceSettings(s.facilityId, {
        openHour: s.openHour,
        closeHour: s.closeHour,
        alwaysOpen: s.alwaysOpen,
        regularVisitsPerWeek: s.regularVisitsPerWeek,
        inactiveAlertDays: s.inactiveAlertDays,
        googleReviewUrl: s.googleReviewUrl?.trim() || null,
        reviewAfterVisits: s.reviewAfterVisits,
        referralPoints: s.referralPoints,
      }),
    onSuccess: () => {
      toast.success("Réglages enregistrés");
      void queryClient.invalidateQueries({ queryKey: ["performance"] });
      onOpenChange(false);
    },
    onError: (e: Error) => toast.error(e.message || "Erreur"),
  });

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent phoneSheet className="fin max-h-[92vh] max-w-md overflow-y-auto">
        <DialogHeader>
          <DialogTitle>Réglages de l'analyse</DialogTitle>
          <DialogDescription>
            Servent à calculer les places occupées, repérer les habitués, demander des avis et récompenser le parrainage.
          </DialogDescription>
        </DialogHeader>
        {form ? (
          <div className="space-y-5">
            <div className="flex items-center justify-between gap-3 rounded-lg border p-3">
              <div>
                <div className="text-sm font-medium">Ouvert 24h/24</div>
                <div className="text-xs text-muted-foreground">
                  Pour les périodes spéciales (examens…)
                </div>
              </div>
              <Switch
                checked={form.alwaysOpen}
                onCheckedChange={(v) => setForm({ ...form, alwaysOpen: v })}
              />
            </div>
            <div className={cn("grid grid-cols-2 gap-3", form.alwaysOpen && "opacity-50")}>
              <div className="space-y-1.5">
                <Label>Ouverture</Label>
                <Select
                  disabled={form.alwaysOpen}
                  value={String(form.openHour)}
                  onValueChange={(v) => {
                    const openHour = Number(v);
                    setForm({
                      ...form,
                      openHour,
                      closeHour: Math.max(form.closeHour, openHour + 1),
                    });
                  }}
                >
                  <SelectTrigger>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {Array.from({ length: 24 }, (_, h) => (
                      <SelectItem key={h} value={String(h)}>
                        {h}h
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              <div className="space-y-1.5">
                <Label>Fermeture</Label>
                <Select
                  disabled={form.alwaysOpen}
                  value={String(form.closeHour)}
                  onValueChange={(v) => setForm({ ...form, closeHour: Number(v) })}
                >
                  <SelectTrigger>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {Array.from({ length: 30 - form.openHour }, (_, i) => form.openHour + 1 + i).map(
                      (h) => (
                        <SelectItem key={h} value={String(h)}>
                          {closeLabel(h)}
                        </SelectItem>
                      ),
                    )}
                  </SelectContent>
                </Select>
              </div>
              <p className="col-span-2 text-xs text-muted-foreground">
                Les jours où des clients restent plus tard, l'analyse élargit
                automatiquement les heures d'ouverture.
              </p>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1.5">
                <Label>Habitué = visites / semaine</Label>
                <Input
                  type="number"
                  min={1}
                  max={7}
                  value={form.regularVisitsPerWeek}
                  onChange={(e) =>
                    setForm({ ...form, regularVisitsPerWeek: Number(e.target.value) })
                  }
                />
              </div>
              <div className="space-y-1.5">
                <Label>Alerte absence (jours)</Label>
                <Input
                  type="number"
                  min={2}
                  max={60}
                  value={form.inactiveAlertDays}
                  onChange={(e) =>
                    setForm({ ...form, inactiveAlertDays: Number(e.target.value) })
                  }
                />
              </div>
            </div>
            <div className="space-y-3 border-t pt-4">
              <div className="space-y-1.5">
                <Label>Lien avis Google</Label>
                <Input
                  type="url"
                  placeholder="https://g.page/r/…/review"
                  value={form.googleReviewUrl ?? ""}
                  onChange={(e) => setForm({ ...form, googleReviewUrl: e.target.value })}
                />
                <p className="text-xs text-muted-foreground">
                  Google Business Profile → « Demander des avis ». Vide = pas de demande d&apos;avis.
                </p>
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div className="space-y-1.5">
                  <Label>Demander l&apos;avis après (visites)</Label>
                  <Input
                    type="number"
                    min={1}
                    max={100}
                    value={form.reviewAfterVisits}
                    onChange={(e) =>
                      setForm({ ...form, reviewAfterVisits: Number(e.target.value) })
                    }
                  />
                </div>
                <div className="space-y-1.5">
                  <Label>Parrainage (points chacun)</Label>
                  <Input
                    type="number"
                    min={0}
                    max={10000}
                    step={50}
                    value={form.referralPoints}
                    onChange={(e) =>
                      setForm({ ...form, referralPoints: Number(e.target.value) })
                    }
                  />
                  <p className="text-xs text-muted-foreground">
                    {form.referralPoints / 100} DT · 0 = parrainage désactivé
                  </p>
                </div>
              </div>
            </div>
          </div>
        ) : (
          <Skeleton className="h-40" />
        )}
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>
            Annuler
          </Button>
          <Button disabled={!form || save.isPending} onClick={() => form && save.mutate(form)}>
            Enregistrer
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

export function TargetDialog({
  open,
  onOpenChange,
  data,
  facilityId,
}: {
  open: boolean;
  onOpenChange: (o: boolean) => void;
  data?: PerformanceOverview;
  facilityId?: string;
}) {
  const queryClient = useQueryClient();
  const [revenue, setRevenue] = useState("");
  const [netRevenue, setNetRevenue] = useState("");
  const [occupancy, setOccupancy] = useState("");
  useEffect(() => {
    if (!open || !data) return;
    setRevenue(data.target ? String(data.target.revenue) : "");
    setNetRevenue(data.target?.net ? String(data.target.net.revenue) : "");
    setOccupancy(data.target?.occupancyPct != null ? String(data.target.occupancyPct) : "");
  }, [open, data]);

  const save = useMutation({
    mutationFn: (value: number | null) =>
      analyticsApi.setPerformanceTarget({
        facilityId,
        year: data!.period.year,
        month: data!.period.month,
        revenue: value,
        netRevenue: netRevenue.trim() !== "" && Number.isFinite(Number(netRevenue)) ? Number(netRevenue) : null,
        occupancyPct: occupancy ? Number(occupancy) : null,
      }),
    onSuccess: () => {
      toast.success("Objectif enregistré");
      void queryClient.invalidateQueries({ queryKey: ["performance"] });
      onOpenChange(false);
    },
    onError: (e: Error) => toast.error(e.message || "Erreur"),
  });

  const monthName = data
    ? format(new Date(data.period.year, data.period.month - 1, 1), "MMMM yyyy", { locale: fr })
    : "";
  // Same weekdays 4 weeks earlier for passes + café, same date last month for abonnements
  const samePeriodBefore = data?.period.isCurrent ? data.comparable : null;

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent phoneSheet className="fin max-w-sm">
        <DialogHeader>
          <DialogTitle>Objectif de {monthName}</DialogTitle>
          <DialogDescription>
            Il reste valable les mois suivants tant que vous ne le changez pas.
          </DialogDescription>
        </DialogHeader>
        <div className="space-y-4">
          <div className="space-y-1.5">
            <Label>Argent à encaisser (DT)</Label>
            <Input
              type="number"
              min={0}
              inputMode="decimal"
              value={revenue}
              onChange={(e) => setRevenue(e.target.value)}
              placeholder="ex. 6000"
            />
            {data?.projected != null && data.period.isCurrent ? (
              <p className="text-xs text-muted-foreground">
                Le prévu du mois est de {dt(data.projected)}.
                {samePeriodBefore
                  ? ` Mêmes jours il y a 4 semaines : ${dt(samePeriodBefore.revenue)}.`
                  : ""}
              </p>
            ) : null}
          </div>
          <div className="space-y-1.5">
            <Label>Bénéfice voulu (DT), facultatif</Label>
            <Input
              type="number"
              inputMode="decimal"
              value={netRevenue}
              onChange={(e) => setNetRevenue(e.target.value)}
              placeholder="ex. 2500"
            />
            <p className="text-xs text-muted-foreground">
              Argent encaissé moins les dépenses.{data ? ` Dépenses prévues ce mois : ${dt(data.breakEven.total)}.` : ""}
            </p>
          </div>
          <div className="space-y-1.5">
            <Label>Places occupées (%), facultatif</Label>
            <Input
              type="number"
              min={0}
              max={100}
              value={occupancy}
              onChange={(e) => setOccupancy(e.target.value)}
              placeholder="ex. 40"
            />
          </div>
        </div>
        <DialogFooter className="gap-2 sm:justify-between">
          {data?.target && !data.target.inherited ? (
            <Button variant="ghost" className="text-rose-600" onClick={() => save.mutate(null)}>
              Supprimer
            </Button>
          ) : (
            <span />
          )}
          <Button
            disabled={!data || !(Number(revenue) > 0) || save.isPending}
            onClick={() => save.mutate(Number(revenue))}
          >
            Enregistrer
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

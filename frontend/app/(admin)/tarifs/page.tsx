"use client";

import { creneauLabel, DAY_SHORT, hasCreneau } from "@/lib/price-availability";
import { useEffect, useMemo, useState } from "react";
import { useConseilDraft } from "@/lib/hooks/use-conseil-draft";
import { useForm } from "react-hook-form";
import { z } from "zod";
import { zodResolver } from "@hookform/resolvers/zod";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Pencil, Trash2, Sparkles } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";
import { Switch } from "@/components/ui/switch";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectLabel,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from "@/components/ui/alert-dialog";
import { pricesApi, facilityApi } from "@/lib/api/resources";
import { queryKeys } from "@/lib/query-client";
import {
  BillingUnit,
  PriceCategory,
  PriceType,
  PromoValueKind,
  type AppInstallPromo,
  type Price,
} from "@/lib/types";
import { format } from "date-fns";
import { fr } from "date-fns/locale";
import {
  BILLING_UNIT_LABEL,
  formatTarifPrice,
  PRICE_CATEGORY_LABEL,
  priceCategoriesOf,
  priceMatchesSpace,
  tarifSubtitle,
} from "@/lib/tarif-labels";
import {
  defaultOccupyForCategory,
} from "@/lib/space-occupy";
import {
  PROMO_SCOPE_LABEL,
  PROMO_SCOPE_ORDER,
  promoCategoriesOf,
} from "@/lib/promo-price";
import { cn } from "@/lib/utils";

const VISIT_PRICE_CATS = [
  PriceCategory.JOURNEE,
  PriceCategory.OPEN_SPACE,
  PriceCategory.SALLE,
] as const;

function togglePriceCategory(
  current: PriceCategory[],
  cat: PriceCategory
): PriceCategory[] {
  if (cat === PriceCategory.ABONNEMENT) {
    return [PriceCategory.ABONNEMENT];
  }
  const withoutAbo = current.filter((c) => c !== PriceCategory.ABONNEMENT);
  const on = withoutAbo.includes(cat);
  if (on) {
    const next = withoutAbo.filter((c) => c !== cat);
    return next.length ? next : withoutAbo;
  }
  return [...withoutAbo, cat];
}

const schema = z.object({
  name: z.string().min(1),
  price: z.coerce.number().min(0),
  category: z.nativeEnum(PriceCategory),
  categories: z.array(z.nativeEnum(PriceCategory)).min(1),
  billingUnit: z.nativeEnum(BillingUnit),
  durationHours: z.preprocess(
    (v) => (v === "" || v === null || v === undefined ? null : Number(v)),
    z.number().nullable().optional()
  ),
  periodDays: z.coerce.number().optional().nullable(),
  spaceId: z.string().optional(),
  spaceIds: z.array(z.string()).optional(),
  occupySeat: z.boolean().optional(),
  occupyWhole: z.boolean().optional(),
  reserveSeat: z.boolean().optional(),
  reserveSeatFromHour: z.preprocess(
    (v) => (v === "" || v === null || v === undefined ? null : Number(v)),
    z.number().nullable().optional()
  ),
  reserveSeatToHour: z.preprocess(
    (v) => (v === "" || v === null || v === undefined ? null : Number(v)),
    z.number().nullable().optional()
  ),
  isActive: z.boolean().optional(),
  creneau: z.boolean().optional(),
  availableFromHour: z.coerce.number().int().min(0).max(23).optional(),
  availableToHour: z.coerce.number().int().min(1).max(30).optional(),
  availableDays: z.array(z.number()).optional(),
});

type FormValues = z.infer<typeof schema>;

function PriceFormDialog({
  price,
  trigger,
  open: controlledOpen,
  onOpenChange,
  initial,
  onCreated,
}: {
  price?: Price | null;
  trigger?: React.ReactNode;
  open?: boolean;
  onOpenChange?: (o: boolean) => void;
  /** Pre-filled by a Directeur draft (« Préparer le tarif ») */
  initial?: { name?: string; price?: number; fromHour?: number; toHour?: number } | null;
  onCreated?: (id: string) => void;
}) {
  const [internal, setInternal] = useState(false);
  const open = controlledOpen ?? internal;
  const setOpen = onOpenChange ?? setInternal;
  const queryClient = useQueryClient();
  const { data: layout } = useQuery({
    queryKey: ["facility-layout"],
    queryFn: () => facilityApi.layout(),
  });
  const spaces = layout?.spaces || [];
  const { data: history = [] } = useQuery({
    queryKey: ["price-history", price?.id],
    queryFn: () => pricesApi.history(price!.id),
    enabled: open && !!price?.id,
  });
  const form = useForm<FormValues>({
    resolver: zodResolver(schema),
    defaultValues: {
      name: "",
      price: 0,
      category: PriceCategory.JOURNEE,
      categories: [PriceCategory.JOURNEE],
      billingUnit: BillingUnit.PACK,
      durationHours: 2,
      periodDays: 7,
      spaceId: "",
      spaceIds: [],
      occupySeat: true,
      occupyWhole: false,
      reserveSeat: false,
      reserveSeatFromHour: null,
      reserveSeatToHour: null,
      isActive: true,
      creneau: false,
      availableFromHour: 8,
      availableToHour: 12,
      availableDays: [],
    },
  });

  useEffect(() => {
    if (!open) return;
    const cats = priceCategoriesOf(price || {});
    const categories = cats.length
      ? cats
      : [price?.category || PriceCategory.JOURNEE];
    form.reset({
      name: price?.name || "",
      price: price?.price || 0,
      category: categories[0],
      categories,
      billingUnit: price?.billingUnit || BillingUnit.PACK,
      durationHours:
        price?.billingUnit === BillingUnit.HOURLY &&
        !categories.includes(PriceCategory.ABONNEMENT)
          ? price?.durationHours ?? null
          : price?.durationHours ?? 2,
      periodDays: price?.periodDays ?? 7,
      spaceId: price?.spaceId || "",
      spaceIds: price?.spaceIds?.length
        ? price.spaceIds
        : price?.spaceId
          ? [price.spaceId]
          : [],
      occupySeat:
        price?.occupySeat ??
        defaultOccupyForCategory(categories[0]).occupySeat,
      occupyWhole:
        price?.occupyWhole ??
        defaultOccupyForCategory(categories[0]).occupyWhole,
      reserveSeat: !!price?.reserveSeat,
      reserveSeatFromHour: price?.reserveSeatFromHour ?? null,
      reserveSeatToHour: price?.reserveSeatToHour ?? null,
      isActive: price?.isActive !== false,
      creneau: hasCreneau(price || {}),
      availableFromHour: price?.availableFromHour ?? 8,
      availableToHour: price?.availableToHour ?? 12,
      availableDays: price?.availableDays ?? [],
      // A new tarif prepared by the Directeur: name, price and its time slot
      ...(!price && initial
        ? {
            name: initial.name ?? "",
            price: initial.price ?? 0,
            ...(initial.fromHour != null && initial.toHour != null
              ? { creneau: true, availableFromHour: initial.fromHour, availableToHour: Math.min(24, initial.toHour) }
              : {}),
          }
        : {}),
    });
  }, [open, price, initial]);

  const billingUnit = form.watch("billingUnit");
  const categories = form.watch("categories") || [];
  const category = categories[0] || form.watch("category");
  const isAbo = categories.includes(PriceCategory.ABONNEMENT);
  const reserveSeat = form.watch("reserveSeat");
  const occupySeat = form.watch("occupySeat");
  const occupyWhole = form.watch("occupyWhole");
  const spaceIds = form.watch("spaceIds") || [];
  const isActive = form.watch("isActive");
  const creneau = form.watch("creneau");
  const creneauDays = form.watch("availableDays") || [];

  const matchingSpaces = useMemo(
    () =>
      spaces.filter(
        (s) =>
          isAbo ||
          priceMatchesSpace({ category, categories }, s)
      ),
    [spaces, isAbo, category, categories]
  );

  const save = useMutation({
    mutationFn: (v: FormValues) => {
      const cats = v.categories?.length
        ? v.categories
        : [v.category || PriceCategory.JOURNEE];
      const primary = cats[0];
      const type =
        primary === PriceCategory.ABONNEMENT
          ? PriceType.abonnement
          : PriceType.journal;
      const body = {
        name: v.name,
        price: v.price,
        category: primary,
        categories: cats,
        billingUnit: v.billingUnit,
        durationHours:
          primary === PriceCategory.ABONNEMENT
            ? v.durationHours
            : v.billingUnit === BillingUnit.PERIOD
              ? null
              : v.billingUnit === BillingUnit.HOURLY && !v.durationHours
                ? null
                : v.durationHours,
        periodDays:
          v.billingUnit === BillingUnit.PERIOD ? v.periodDays : null,
        spaceId: (v.spaceIds && v.spaceIds[0]) || v.spaceId || "",
        spaceIds: v.spaceIds || [],
        occupySeat: v.occupySeat !== false,
        occupyWhole: !!v.occupyWhole,
        reserveSeat:
          primary === PriceCategory.ABONNEMENT ? !!v.reserveSeat : false,
        reserveSeatFromHour:
          primary === PriceCategory.ABONNEMENT && v.reserveSeat
            ? v.reserveSeatFromHour
            : null,
        reserveSeatToHour:
          primary === PriceCategory.ABONNEMENT && v.reserveSeat
            ? v.reserveSeatToHour
            : null,
        isActive: v.isActive !== false,
        availableFromHour:
          v.creneau && primary !== PriceCategory.ABONNEMENT ? v.availableFromHour ?? null : null,
        availableToHour:
          v.creneau && primary !== PriceCategory.ABONNEMENT ? v.availableToHour ?? null : null,
        availableDays:
          v.creneau && primary !== PriceCategory.ABONNEMENT ? v.availableDays ?? [] : [],
        type,
        timePeriod: { start: "0", end: String(v.durationHours || 0) },
      };
      if (price?.id) return pricesApi.update(price.id, body);
      return pricesApi.create(body);
    },
    onSuccess: (saved) => {
      toast.success(price ? "Service mis à jour" : "Service créé");
      if (!price?.id && saved?.id) onCreated?.(saved.id);
      queryClient.invalidateQueries({ queryKey: queryKeys.prices });
      if (price?.id) {
        queryClient.invalidateQueries({ queryKey: ["price-history", price.id] });
      }
      setOpen(false);
    },
    onError: (e: Error) => toast.error(e.message),
  });

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      {trigger ? <DialogTrigger asChild>{trigger}</DialogTrigger> : null}
      <DialogContent className="flex max-h-[90vh] flex-col gap-0 overflow-hidden p-0 sm:max-w-lg">
        <DialogHeader className="shrink-0 border-b px-6 py-4 pr-12">
          <DialogTitle>
            {price ? "Modifier le service" : "Nouveau service"}
          </DialogTitle>
        </DialogHeader>
        <form
          className="flex min-h-0 flex-1 flex-col"
          onSubmit={form.handleSubmit((v) => save.mutate(v))}
        >
          <div className="min-h-0 flex-1 space-y-3 overflow-y-auto px-6 py-4">
          <div className="space-y-2">
            <Label>Nom</Label>
            <Input {...form.register("name")} />
          </div>
          <div className="space-y-2">
            <Label>Catégories</Label>
            <p className="text-xs text-muted-foreground">
              Plusieurs catégories = visible pour les espaces qui en partagent
              au moins une. Abonnement est exclusif.
            </p>
            <div className="flex flex-wrap gap-1.5">
              {VISIT_PRICE_CATS.map((c) => {
                const on = categories.includes(c);
                return (
                  <Button
                    key={c}
                    type="button"
                    size="sm"
                    variant={on ? "default" : "outline"}
                    className="h-8"
                    onClick={() => {
                      const next = togglePriceCategory(categories, c);
                      form.setValue("categories", next);
                      form.setValue("category", next[0]);
                      const occupy = defaultOccupyForCategory(next[0]);
                      form.setValue("occupySeat", occupy.occupySeat);
                      form.setValue("occupyWhole", occupy.occupyWhole);
                    }}
                  >
                    {PRICE_CATEGORY_LABEL[c]}
                  </Button>
                );
              })}
              <Button
                type="button"
                size="sm"
                variant={isAbo ? "default" : "outline"}
                className="h-8"
                onClick={() => {
                  form.setValue("categories", [PriceCategory.ABONNEMENT]);
                  form.setValue("category", PriceCategory.ABONNEMENT);
                }}
              >
                {PRICE_CATEGORY_LABEL.ABONNEMENT}
              </Button>
            </div>
          </div>
          <div className="space-y-2">
            <Label>Facturation</Label>
            <Select
              value={billingUnit}
              onValueChange={(v) =>
                form.setValue("billingUnit", v as BillingUnit)
              }
            >
              <SelectTrigger>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {Object.values(BillingUnit).map((c) => (
                  <SelectItem key={c} value={c}>
                    {BILLING_UNIT_LABEL[c] || c}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          {billingUnit === BillingUnit.PERIOD ? (
            <div className="space-y-2">
              <Label>Jours (validité)</Label>
              <Input type="number" {...form.register("periodDays")} />
              <p className="text-xs text-muted-foreground">
                Ex. 30 = 1 mois. Pour une journée complète tous les jours du
                mois : catégorie Abonnement, facturation Période, 30 jours,
                durée 12 h.
              </p>
            </div>
          ) : null}
          {isAbo ? (
            <div className="space-y-2">
              <Label>
                {billingUnit === BillingUnit.HOURLY
                  ? "Quota d'heures (total)"
                  : "Crédit heures / jour (6 = demi-journée, 12 = journée)"}
              </Label>
              <Input
                type="number"
                step="0.5"
                placeholder="6 ou 12"
                {...form.register("durationHours")}
              />
            </div>
          ) : billingUnit === BillingUnit.HOURLY ? (
            <div className="space-y-2">
              <Label>Limite (heures) — optionnel</Label>
              <Input
                type="number"
                step="0.5"
                placeholder="Vide = compteur ouvert"
                {...form.register("durationHours")}
              />
            </div>
          ) : billingUnit !== BillingUnit.PERIOD ? (
            <div className="space-y-2">
              <Label>Durée (heures)</Label>
              <Input
                type="number"
                step="0.5"
                {...form.register("durationHours")}
              />
            </div>
          ) : null}
          <div className="space-y-2">
            <Label>
              {billingUnit === BillingUnit.HOURLY && !isAbo
                ? "Prix / heure (DT)"
                : "Prix (DT)"}
            </Label>
            <Input type="number" step="0.1" {...form.register("price")} />
          </div>
          {!isAbo ? (
            <div className="space-y-3 rounded-lg border px-3 py-3">
              <div>
                <Label>Comment ce forfait occupe l’espace</Label>
                <p className="mt-0.5 text-xs text-muted-foreground">
                  Salle de réunion = souvent l’espace entier. Open space = une
                  place, ou tout l’espace.
                </p>
              </div>
              <label className="flex items-center justify-between gap-3 text-sm">
                <span>Par place</span>
                <Switch
                  checked={occupySeat !== false}
                  onCheckedChange={(on) => {
                    form.setValue("occupySeat", on);
                    if (!on && !form.getValues("occupyWhole")) {
                      form.setValue("occupyWhole", true);
                    }
                  }}
                />
              </label>
              <label className="flex items-center justify-between gap-3 text-sm">
                <span>Espace entier</span>
                <Switch
                  checked={!!occupyWhole}
                  onCheckedChange={(on) => {
                    form.setValue("occupyWhole", on);
                    if (!on && form.getValues("occupySeat") === false) {
                      form.setValue("occupySeat", true);
                    }
                  }}
                />
              </label>
            </div>
          ) : null}
          <div className="space-y-2">
            <Label>Visible dans ces espaces</Label>
            <p className="text-xs text-muted-foreground">
              Cochez les espaces où ce forfait peut être choisi. Aucun = tous
              les espaces qui partagent une catégorie. Un espace peut avoir
              plusieurs forfaits.
            </p>
            <div className="max-h-40 space-y-1 overflow-y-auto rounded-md border p-2">
              {matchingSpaces.map((s) => {
                  const checked = spaceIds.includes(s.id);
                  return (
                    <label
                      key={s.id}
                      className="flex cursor-pointer items-center gap-2 rounded-md px-1 py-1 text-sm hover:bg-muted/60"
                    >
                      <input
                        type="checkbox"
                        className="h-4 w-4"
                        checked={checked}
                        onChange={() => {
                          const next = checked
                            ? spaceIds.filter((id) => id !== s.id)
                            : [...spaceIds, s.id];
                          form.setValue("spaceIds", next);
                          form.setValue("spaceId", next[0] || "");
                        }}
                      />
                      <span>{s.name}</span>
                    </label>
                  );
                })}
              {!matchingSpaces.length ? (
                <p className="text-xs text-muted-foreground">
                  Aucun espace de cette catégorie. Créez-en dans Facility.
                </p>
              ) : null}
            </div>
          </div>
          {isAbo ? (
            <div className="space-y-3 rounded-lg border px-3 py-3">
              <div className="flex items-start justify-between gap-3">
                <div>
                  <Label>Privilège place dédiée</Label>
                  <p className="mt-0.5 text-xs text-muted-foreground">
                    Si activé : place réservée (à assigner à la création
                    d&apos;abonnement). Sinon : place assignée à chaque scan
                    comme un visiteur.
                  </p>
                </div>
                <Switch
                  checked={!!reserveSeat}
                  onCheckedChange={(v) => form.setValue("reserveSeat", v)}
                />
              </div>
              {reserveSeat ? (
                <div className="grid gap-2 sm:grid-cols-2">
                  <div className="space-y-1">
                    <Label className="text-xs">Réservée de (heure)</Label>
                    <Input
                      type="number"
                      min={0}
                      max={23}
                      placeholder="Vide = toute la journée"
                      {...form.register("reserveSeatFromHour")}
                    />
                  </div>
                  <div className="space-y-1">
                    <Label className="text-xs">Jusqu&apos;à (heure)</Label>
                    <Input
                      type="number"
                      min={0}
                      max={23}
                      placeholder="Ex. 9 pour 4h→9h"
                      {...form.register("reserveSeatToHour")}
                    />
                  </div>
                  <p className="text-xs text-muted-foreground sm:col-span-2">
                    Ex. 4 et 9 = place bloquée de 4h à 9h. Laissez vide pour
                    toute la journée pendant l&apos;abonnement.
                  </p>
                </div>
              ) : null}
            </div>
          ) : null}
          {!isAbo ? (
            <div className="space-y-3 rounded-lg border px-3 py-3">
              <div className="flex items-start justify-between gap-3">
                <div>
                  <Label>Créneau (happy hour)</Label>
                  <p className="mt-0.5 text-xs text-muted-foreground">
                    Vendu seulement à ces heures, pour remplir les heures creuses
                    (ex. « Matin 4h » moins cher de 8h à 12h). Masqué en dehors.
                  </p>
                </div>
                <Switch
                  checked={!!creneau}
                  onCheckedChange={(v) => form.setValue("creneau", v)}
                />
              </div>
              {creneau ? (
                <>
                  <div className="grid grid-cols-2 gap-2">
                    <div className="space-y-1">
                      <Label className="text-xs">De (heure)</Label>
                      <Input type="number" min={0} max={23} {...form.register("availableFromHour")} />
                    </div>
                    <div className="space-y-1">
                      <Label className="text-xs">À (heure, 25 = 1h du matin)</Label>
                      <Input type="number" min={1} max={30} {...form.register("availableToHour")} />
                    </div>
                  </div>
                  <div className="space-y-1">
                    <Label className="text-xs">Jours (aucun = tous les jours)</Label>
                    <div className="flex flex-wrap gap-1">
                      {[1, 2, 3, 4, 5, 6, 0].map((d) => {
                        const on = creneauDays.includes(d);
                        return (
                          <button
                            key={d}
                            type="button"
                            className={cn(
                              "rounded-full border px-2.5 py-1 text-xs capitalize",
                              on ? "border-primary bg-primary text-primary-foreground" : "hover:bg-muted",
                            )}
                            onClick={() =>
                              form.setValue(
                                "availableDays",
                                on ? creneauDays.filter((x) => x !== d) : [...creneauDays, d],
                              )
                            }
                          >
                            {DAY_SHORT[d]}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                </>
              ) : null}
            </div>
          ) : null}
          <div className="flex items-start justify-between gap-3 rounded-lg border px-3 py-3">
            <div>
              <Label>Service actif</Label>
              <p className="mt-0.5 text-xs text-muted-foreground">
                Inactif = masqué du check-in, mobile et sélecteurs (reste
                éditable ici).
              </p>
            </div>
            <Switch
              checked={isActive !== false}
              onCheckedChange={(v) => form.setValue("isActive", v)}
            />
          </div>
          {price?.id ? (
            <div className="space-y-2 rounded-lg border px-3 py-3">
              <Label>Historique des prix</Label>
              {history.length ? (
                <ul className="max-h-36 space-y-2 overflow-y-auto text-sm">
                  {history.map((h) => (
                    <li
                      key={h.id}
                      className="flex items-baseline justify-between gap-2 border-b border-border/60 pb-1 last:border-0"
                    >
                      <span className="text-muted-foreground">
                        {format(new Date(h.changedAt), "dd MMM yyyy HH:mm", {
                          locale: fr,
                        })}
                      </span>
                      <span className="font-medium">
                        {h.price.toFixed(1)} DT
                        {h.name !== price.name ? (
                          <span className="ml-1 text-xs font-normal text-muted-foreground">
                            ({h.name})
                          </span>
                        ) : null}
                      </span>
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="text-xs text-muted-foreground">
                  Aucun changement enregistré pour l&apos;instant. Les prochaines
                  modifications de prix seront historisées.
                </p>
              )}
            </div>
          ) : null}
          </div>
          <DialogFooter className="shrink-0 border-t bg-background px-6 py-4">
            <Button type="button" variant="outline" onClick={() => setOpen(false)}>
              Annuler
            </Button>
            <Button type="submit" disabled={save.isPending}>
              Enregistrer
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

export default function TarifsPage() {
  const queryClient = useQueryClient();
  const [edit, setEdit] = useState<Price | null>(null);
  // Opened from a Directeur draft: the brain's tarif, ready to check and save
  const conseil = useConseilDraft("PRICE");
  const conseilPrice = conseil.draft as { name?: string; price?: number; fromHour?: number; toHour?: number } | null;
  const [globalDraft, setGlobalDraft] = useState<{
    active: boolean;
    valueKind: PromoValueKind;
    value: string;
    /** Empty = every tarif */
    scopes: PriceCategory[];
  }>({
    active: false,
    valueKind: PromoValueKind.FIXED_DT,
    value: "",
    scopes: [],
  });
  const [promoDraft, setPromoDraft] = useState<{
    priceId: string;
    valueKind: PromoValueKind;
    value: string;
  }>({
    priceId: "",
    valueKind: PromoValueKind.FIXED_DT,
    value: "",
  });
  const { data: prices = [] } = useQuery({
    queryKey: queryKeys.prices,
    queryFn: () => pricesApi.list(),
  });
  const { data: layout } = useQuery({
    queryKey: ["facility-layout"],
    queryFn: () => facilityApi.layout(),
  });
  const facility = layout?.facility;

  useEffect(() => {
    if (!facility) return;
    setGlobalDraft({
      active: !!facility.appInstallGlobalPromoActive,
      valueKind:
        facility.appInstallGlobalPromoKind || PromoValueKind.FIXED_DT,
      value:
        facility.appInstallGlobalPromoValue != null &&
        facility.appInstallGlobalPromoValue > 0
          ? String(facility.appInstallGlobalPromoValue)
          : "",
      scopes: facility.appInstallGlobalPromoScopes ?? [],
    });
  }, [
    facility?.id,
    facility?.appInstallGlobalPromoActive,
    facility?.appInstallGlobalPromoKind,
    facility?.appInstallGlobalPromoValue,
    facility?.appInstallGlobalPromoScopes?.join(","),
  ]);

  const { data: promos = [] } = useQuery({
    queryKey: ["facility-promos", facility?.id],
    queryFn: () => facilityApi.listPromos(facility!.id),
    enabled: !!facility?.id,
  });

  /** Any active tarif can carry a promo, grouped by its main category. */
  const promoPriceGroups = useMemo(() => {
    const groups = new Map<PriceCategory, Price[]>();
    for (const p of prices) {
      if (p.isActive === false) continue;
      const cat = promoCategoriesOf(p)[0];
      groups.set(cat, [...(groups.get(cat) ?? []), p]);
    }
    return PROMO_SCOPE_ORDER.filter((c) => groups.get(c)?.length).map((c) => ({
      category: c,
      prices: groups.get(c)!,
    }));
  }, [prices]);
  /** Active tarifs the global install promo reaches with the draft scopes. */
  const scopedPromoPrices = useMemo(
    () =>
      prices.filter(
        (p) =>
          p.isActive !== false &&
          (!globalDraft.scopes.length ||
            promoCategoriesOf(p).some((c) => globalDraft.scopes.includes(c)))
      ),
    [prices, globalDraft.scopes]
  );
  const promoPriceCount = promoPriceGroups.reduce(
    (n, g) => n + g.prices.length,
    0
  );

  const saveGlobalPromo = useMutation({
    mutationFn: async () => {
      if (!facility?.id) throw new Error("Facility introuvable");
      const raw = globalDraft.value.trim();
      const value = raw === "" ? null : Number(raw);
      if (globalDraft.active) {
        if (value == null || !Number.isFinite(value) || value < 0) {
          throw new Error("Indiquez une valeur promo valide");
        }
        if (
          globalDraft.valueKind === PromoValueKind.PERCENT &&
          value > 100
        ) {
          throw new Error("Le pourcentage ne peut pas dépasser 100");
        }
      }
      return facilityApi.update(facility.id, {
        appInstallGlobalPromoActive: globalDraft.active,
        appInstallGlobalPromoKind: globalDraft.active
          ? globalDraft.valueKind
          : null,
        appInstallGlobalPromoValue: globalDraft.active ? value : null,
        appInstallGlobalPromoScopes: globalDraft.scopes,
      });
    },
    onSuccess: () => {
      toast.success("Promo globale enregistrée");
      queryClient.invalidateQueries({ queryKey: ["facility-layout"] });
    },
    onError: (e: Error) => toast.error(e.message),
  });

  const createPromo = useMutation({
    mutationFn: async () => {
      if (!facility?.id) throw new Error("Facility introuvable");
      if (!promoDraft.priceId) throw new Error("Choisissez un tarif");
      const value = Number(promoDraft.value);
      if (!Number.isFinite(value) || value < 0) {
        throw new Error("Valeur invalide");
      }
      if (
        promoDraft.valueKind === PromoValueKind.PERCENT &&
        value > 100
      ) {
        throw new Error("Le pourcentage ne peut pas dépasser 100");
      }
      return facilityApi.createPromo(facility.id, {
        priceId: promoDraft.priceId,
        valueKind: promoDraft.valueKind,
        value,
      });
    },
    onSuccess: () => {
      toast.success("Promo créée");
      setPromoDraft((d) => ({ ...d, value: "" }));
      queryClient.invalidateQueries({
        queryKey: ["facility-promos", facility?.id],
      });
    },
    onError: (e: Error) => toast.error(e.message),
  });

  const togglePromo = useMutation({
    mutationFn: (p: AppInstallPromo) =>
      facilityApi.updatePromo(p.id, { isActive: !p.isActive }),
    onSuccess: () => {
      queryClient.invalidateQueries({
        queryKey: ["facility-promos", facility?.id],
      });
    },
    onError: (e: Error) => toast.error(e.message),
  });

  const removePromo = useMutation({
    mutationFn: (id: string) => facilityApi.deletePromo(id),
    onSuccess: () => {
      toast.success("Promo supprimée");
      queryClient.invalidateQueries({
        queryKey: ["facility-promos", facility?.id],
      });
    },
    onError: (e: Error) => toast.error(e.message),
  });

  const byCat = useMemo(() => {
    const map: Record<string, Price[]> = {
      JOURNEE: [],
      SALLE: [],
      OPEN_SPACE: [],
      ABONNEMENT: [],
      OTHER: [],
    };
    for (const p of prices) {
      const cats = priceCategoriesOf(p);
      if (!cats.length) {
        map.OTHER.push(p);
        continue;
      }
      let placed = false;
      for (const c of cats) {
        if (map[c]) {
          map[c].push(p);
          placed = true;
        }
      }
      if (!placed) map.OTHER.push(p);
    }
    return map;
  }, [prices]);

  const remove = useMutation({
    mutationFn: (id: string) => pricesApi.remove(id),
    onSuccess: () => {
      toast.success("Service supprimé");
      queryClient.invalidateQueries({ queryKey: queryKeys.prices });
    },
    onError: (e: Error) => toast.error(e.message),
  });

  const formatPromoValue = (p: AppInstallPromo) =>
    p.valueKind === PromoValueKind.PERCENT
      ? `${p.value} %`
      : `${p.value} DT`;

  const renderGrid = (list: Price[]) => (
    <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
      {list.map((p) => (
        <Card
          key={p.id}
          className={p.isActive === false ? "opacity-60" : undefined}
        >
          <CardHeader className="flex flex-row items-start justify-between space-y-0 pb-2">
            <CardTitle className="text-base">{p.name}</CardTitle>
            <div className="flex gap-1">
              <Button size="icon" variant="ghost" onClick={() => setEdit(p)}>
                <Pencil className="h-4 w-4" />
              </Button>
              <AlertDialog>
                <AlertDialogTrigger asChild>
                  <Button size="icon" variant="ghost">
                    <Trash2 className="h-4 w-4 text-destructive" />
                  </Button>
                </AlertDialogTrigger>
                <AlertDialogContent>
                  <AlertDialogHeader>
                    <AlertDialogTitle>Supprimer ce service ?</AlertDialogTitle>
                  </AlertDialogHeader>
                  <AlertDialogFooter>
                    <AlertDialogCancel>Annuler</AlertDialogCancel>
                    <AlertDialogAction onClick={() => remove.mutate(p.id)}>
                      Supprimer
                    </AlertDialogAction>
                  </AlertDialogFooter>
                </AlertDialogContent>
              </AlertDialog>
            </div>
          </CardHeader>
          <CardContent>
            <div className="text-2xl font-bold text-primary">
              {formatTarifPrice(p)}
            </div>
            <div className="mt-2 flex flex-wrap gap-1">
              {priceCategoriesOf(p).map((c) => (
                <Badge key={c} variant="outline">
                  {PRICE_CATEGORY_LABEL[c] || c}
                </Badge>
              ))}
              <Badge variant={p.isActive === false ? "secondary" : "default"}>
                {p.isActive === false ? "Inactif" : "Actif"}
              </Badge>
              {hasCreneau(p) ? (
                <Badge className="bg-amber-500 hover:bg-amber-500">
                  Créneau {creneauLabel(p)}
                </Badge>
              ) : null}
              {p.billingUnit ? (
                <Badge variant="secondary">
                  {BILLING_UNIT_LABEL[p.billingUnit] || p.billingUnit}
                </Badge>
              ) : null}
              {tarifSubtitle(p) ? (
                <Badge variant="outline">{tarifSubtitle(p)}</Badge>
              ) : null}
              {p.spaceNames?.length
                ? p.spaceNames.map((n) => (
                    <Badge key={n} variant="outline">
                      {n}
                    </Badge>
                  ))
                : p.spaceName ? (
                    <Badge variant="outline">{p.spaceName}</Badge>
                  ) : null}
              {p.occupyWhole ? (
                <Badge variant="outline">Espace entier</Badge>
              ) : null}
              {p.occupySeat !== false &&
              !priceCategoriesOf(p).includes(PriceCategory.ABONNEMENT) ? (
                <Badge variant="outline">Par place</Badge>
              ) : null}
              {p.reserveSeat ? (
                <Badge variant="outline">Place dédiée</Badge>
              ) : null}
            </div>
          </CardContent>
        </Card>
      ))}
      {!list.length ? (
        <p className="text-sm text-muted-foreground">Aucun service</p>
      ) : null}
    </div>
  );

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold tracking-tight">Services</h1>
          <p className="text-muted-foreground">
            Offres / tarifs du catalogue — historique des prix pour l&apos;analyse
          </p>
        </div>
        <div className="flex gap-2">
          <PriceFormDialog trigger={<Button>+ Ajouter</Button>} />
        </div>
      </div>

      <Tabs defaultValue="JOURNEE">
        <TabsList className="inline-flex h-auto w-fit max-w-full flex-wrap justify-start gap-1">
          <TabsTrigger value="JOURNEE">
            Bureau / journée
            {byCat.JOURNEE.length ? ` (${byCat.JOURNEE.length})` : ""}
          </TabsTrigger>
          <TabsTrigger value="SALLE">
            Salle de réunion
            {byCat.SALLE.length ? ` (${byCat.SALLE.length})` : ""}
          </TabsTrigger>
          <TabsTrigger value="OPEN_SPACE">
            Open space
            {byCat.OPEN_SPACE.length ? ` (${byCat.OPEN_SPACE.length})` : ""}
          </TabsTrigger>
          <TabsTrigger value="ABONNEMENT">
            Abonnement
            {byCat.ABONNEMENT.length ? ` (${byCat.ABONNEMENT.length})` : ""}
          </TabsTrigger>
          <TabsTrigger value="PROMO">
            Promo app
            {promos.length || facility?.appInstallGlobalPromoActive
              ? ` (${promos.length + (facility?.appInstallGlobalPromoActive ? 1 : 0)})`
              : ""}
          </TabsTrigger>
          {byCat.OTHER.length ? (
            <TabsTrigger value="OTHER">
              Autres ({byCat.OTHER.length})
            </TabsTrigger>
          ) : null}
        </TabsList>
        <TabsContent value="JOURNEE" className="mt-4">
          {renderGrid(byCat.JOURNEE)}
        </TabsContent>
        <TabsContent value="SALLE" className="mt-4">
          {renderGrid(byCat.SALLE)}
        </TabsContent>
        <TabsContent value="OPEN_SPACE" className="mt-4">
          {renderGrid(byCat.OPEN_SPACE)}
        </TabsContent>
        <TabsContent value="ABONNEMENT" className="mt-4">
          {renderGrid(byCat.ABONNEMENT)}
        </TabsContent>
        <TabsContent value="PROMO" className="mt-4">
          <div className="mx-0 max-w-3xl space-y-8">
            {/* 1 — Global one-time */}
            <section className="space-y-4 rounded-xl border bg-card p-5 shadow-sm">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="space-y-1">
                  <h2 className="flex items-center gap-2 text-base font-semibold">
                    <Sparkles className="h-4 w-4 text-primary" />
                    Promo globale — téléchargement app
                  </h2>
                  <p className="max-w-xl text-sm text-muted-foreground">
                    Offre unique affichée sur le web pour inciter à installer
                    l&apos;app. Chaque membre ne peut en profiter qu&apos;une
                    seule fois.
                  </p>
                </div>
                <div className="flex items-center gap-2">
                  <Label htmlFor="global-promo-active" className="text-sm">
                    Activer
                  </Label>
                  <Switch
                    id="global-promo-active"
                    checked={globalDraft.active}
                    onCheckedChange={(v) =>
                      setGlobalDraft((d) => ({ ...d, active: v }))
                    }
                  />
                </div>
              </div>

              {/* Save stays clickable when off: turning the promo off must be saveable. */}
              <div className="grid gap-4 sm:grid-cols-[140px_120px_1fr] sm:items-end">
                <div
                  className={`space-y-1.5 transition-opacity duration-200 motion-reduce:transition-none ${
                    globalDraft.active ? "" : "opacity-50"
                  }`}
                >
                  <Label>Type</Label>
                  <Select
                    value={globalDraft.valueKind}
                    onValueChange={(v) =>
                      setGlobalDraft((d) => ({
                        ...d,
                        valueKind: v as PromoValueKind,
                      }))
                    }
                    disabled={!globalDraft.active}
                  >
                    <SelectTrigger>
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value={PromoValueKind.FIXED_DT}>
                        Montant (DT)
                      </SelectItem>
                      <SelectItem value={PromoValueKind.PERCENT}>
                        Pourcentage (%)
                      </SelectItem>
                    </SelectContent>
                  </Select>
                </div>
                <div
                  className={`space-y-1.5 transition-opacity duration-200 motion-reduce:transition-none ${
                    globalDraft.active ? "" : "opacity-50"
                  }`}
                >
                  <Label htmlFor="global-promo-value">
                    {globalDraft.valueKind === PromoValueKind.PERCENT
                      ? "Valeur %"
                      : "Valeur DT"}
                  </Label>
                  <Input
                    id="global-promo-value"
                    type="number"
                    min={0}
                    max={
                      globalDraft.valueKind === PromoValueKind.PERCENT
                        ? 100
                        : undefined
                    }
                    step={1}
                    placeholder={
                      globalDraft.valueKind === PromoValueKind.PERCENT
                        ? "15"
                        : "10"
                    }
                    value={globalDraft.value}
                    disabled={!globalDraft.active}
                    onChange={(e) =>
                      setGlobalDraft((d) => ({ ...d, value: e.target.value }))
                    }
                  />
                </div>
                <div className="flex flex-wrap items-center gap-2 sm:justify-end">
                  <Badge variant="secondary">Une seule fois</Badge>
                  <Button
                    type="button"
                    disabled={saveGlobalPromo.isPending || !facility?.id}
                    onClick={() => saveGlobalPromo.mutate()}
                  >
                    Enregistrer
                  </Button>
                </div>
              </div>

              <div
                className={
                  globalDraft.active
                    ? "space-y-2"
                    : "pointer-events-none space-y-2 opacity-50"
                }
              >
                <Label>S&apos;applique à</Label>
                <div className="flex flex-wrap gap-2">
                  <button
                    type="button"
                    onClick={() =>
                      setGlobalDraft((d) => ({ ...d, scopes: [] }))
                    }
                    className={cn(
                      "rounded-full border px-3 py-1.5 text-sm",
                      globalDraft.scopes.length === 0
                        ? "border-primary bg-primary/10 font-medium text-primary"
                        : "hover:bg-muted"
                    )}
                  >
                    Tous les tarifs
                  </button>
                  {PROMO_SCOPE_ORDER.map((c) => {
                    const on = globalDraft.scopes.includes(c);
                    return (
                      <button
                        key={c}
                        type="button"
                        onClick={() =>
                          setGlobalDraft((d) => ({
                            ...d,
                            scopes: on
                              ? d.scopes.filter((s) => s !== c)
                              : [...d.scopes, c],
                          }))
                        }
                        className={cn(
                          "rounded-full border px-3 py-1.5 text-sm",
                          on
                            ? "border-primary bg-primary/10 font-medium text-primary"
                            : "hover:bg-muted"
                        )}
                      >
                        {PROMO_SCOPE_LABEL[c]}
                      </button>
                    );
                  })}
                </div>
                <p className="text-xs text-muted-foreground">
                  {globalDraft.scopes.length
                    ? `Promo valable uniquement sur : ${globalDraft.scopes
                        .map((s) => PROMO_SCOPE_LABEL[s])
                        .join(", ")}.`
                    : "Promo valable sur tous les tarifs (journal, salles, abonnements…)."}{" "}
                  Pensez à enregistrer.
                </p>
                {globalDraft.active ? (
                  scopedPromoPrices.length ? (
                    <p className="text-xs text-muted-foreground">
                      Touche {scopedPromoPrices.length} tarif
                      {scopedPromoPrices.length > 1 ? "s" : ""} actif
                      {scopedPromoPrices.length > 1 ? "s" : ""} :{" "}
                      {scopedPromoPrices.slice(0, 6).map((p) => p.name).join(", ")}
                      {scopedPromoPrices.length > 6 ? "…" : ""}
                    </p>
                  ) : (
                    <p className="animate-in fade-in-0 motion-reduce:animate-none rounded-md border border-destructive/40 bg-destructive/10 px-3 py-2 text-sm font-medium text-destructive duration-300">
                      Cette promo ne touche aucun tarif actif : personne ne la reçoit.
                      Ajoutez une catégorie ou choisissez « Tous les tarifs ».
                    </p>
                  )
                ) : null}
              </div>
            </section>

            {/* 2 — Tarifs abonnement */}
            <section className="space-y-4">
              <div className="space-y-1">
                <h2 className="text-base font-semibold">
                  Promos liées à un tarif
                </h2>
                <p className="text-sm text-muted-foreground">
                  Jusqu&apos;à 3 offres supplémentaires, chacune liée à un tarif
                  précis — journée, salle, open space ou abonnement (% ou DT).
                  Prioritaires sur la promo globale pour ce tarif. Chaque promo
                  est utilisable une seule fois par membre : avec 2 promos, le
                  membre en profite 2 fois, puis elles disparaissent de
                  l&apos;app.
                </p>
              </div>

              <div className="rounded-xl border bg-muted/30 p-4">
                <div className="grid gap-3 sm:grid-cols-[1fr_140px_100px_auto] sm:items-end">
                  <div className="space-y-1.5">
                    <Label>Tarif</Label>
                    <Select
                      value={promoDraft.priceId || undefined}
                      onValueChange={(v) =>
                        setPromoDraft((d) => ({ ...d, priceId: v }))
                      }
                    >
                      <SelectTrigger>
                        <SelectValue placeholder="Choisir un tarif…" />
                      </SelectTrigger>
                      <SelectContent>
                        {promoPriceGroups.map((g) => (
                          <SelectGroup key={g.category}>
                            <SelectLabel>
                              {PROMO_SCOPE_LABEL[g.category]}
                            </SelectLabel>
                            {g.prices.map((p) => (
                              <SelectItem key={p.id} value={p.id}>
                                {p.name} — {formatTarifPrice(p)}
                              </SelectItem>
                            ))}
                          </SelectGroup>
                        ))}
                      </SelectContent>
                    </Select>
                  </div>
                  <div className="space-y-1.5">
                    <Label>Type</Label>
                    <Select
                      value={promoDraft.valueKind}
                      onValueChange={(v) =>
                        setPromoDraft((d) => ({
                          ...d,
                          valueKind: v as PromoValueKind,
                        }))
                      }
                    >
                      <SelectTrigger>
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value={PromoValueKind.FIXED_DT}>
                          DT
                        </SelectItem>
                        <SelectItem value={PromoValueKind.PERCENT}>
                          %
                        </SelectItem>
                      </SelectContent>
                    </Select>
                  </div>
                  <div className="space-y-1.5">
                    <Label htmlFor="abo-promo-value">Valeur</Label>
                    <Input
                      id="abo-promo-value"
                      type="number"
                      min={0}
                      max={
                        promoDraft.valueKind === PromoValueKind.PERCENT
                          ? 100
                          : undefined
                      }
                      step={1}
                      value={promoDraft.value}
                      onChange={(e) =>
                        setPromoDraft((d) => ({ ...d, value: e.target.value }))
                      }
                    />
                  </div>
                  <Button
                    type="button"
                    disabled={
                      createPromo.isPending ||
                      !facility?.id ||
                      promos.length >= 3 ||
                      !promoPriceCount
                    }
                    onClick={() => createPromo.mutate()}
                  >
                    Ajouter
                  </Button>
                </div>
                {!promoPriceCount ? (
                  <p className="mt-2 text-xs text-amber-600">
                    Créez d&apos;abord un tarif actif.
                  </p>
                ) : null}
                {promos.length >= 3 ? (
                  <p className="mt-2 text-xs text-muted-foreground">
                    Maximum 3 promos par tarif atteint.
                  </p>
                ) : null}
              </div>

              {promos.length ? (
                <div className="overflow-hidden rounded-xl border">
                  <table className="w-full text-sm">
                    <thead className="bg-muted/50 text-left text-xs uppercase tracking-wide text-muted-foreground">
                      <tr>
                        <th className="px-4 py-2.5 font-medium">Tarif</th>
                        <th className="px-4 py-2.5 font-medium">Promo</th>
                        <th className="px-4 py-2.5 font-medium">Statut</th>
                        <th className="px-4 py-2.5 font-medium text-right">
                          Actions
                        </th>
                      </tr>
                    </thead>
                    <tbody className="divide-y">
                      {promos.map((p) => (
                        <tr
                          key={p.id}
                          className={
                            p.isActive === false ? "opacity-60" : undefined
                          }
                        >
                          <td className="px-4 py-3">
                            <div className="font-medium">
                              {p.priceName || "Tarif"}
                            </div>
                            {p.priceAmount != null ? (
                              <div className="text-xs text-muted-foreground">
                                Tarif {p.priceAmount} DT
                              </div>
                            ) : null}
                          </td>
                          <td className="px-4 py-3">
                            <span className="font-semibold text-primary">
                              {formatPromoValue(p)}
                            </span>
                            <span className="ml-2 text-xs text-muted-foreground">
                              {p.valueKind === PromoValueKind.PERCENT
                                ? "pourcentage"
                                : "montant"}
                            </span>
                          </td>
                          <td className="px-4 py-3">
                            <div className="flex items-center gap-2">
                              <Switch
                                checked={p.isActive !== false}
                                onCheckedChange={() => togglePromo.mutate(p)}
                              />
                              <span className="text-xs text-muted-foreground">
                                {p.isActive === false ? "Off" : "On"}
                              </span>
                            </div>
                          </td>
                          <td className="px-4 py-3 text-right">
                            <AlertDialog>
                              <AlertDialogTrigger asChild>
                                <Button size="icon" variant="ghost">
                                  <Trash2 className="h-4 w-4 text-destructive" />
                                </Button>
                              </AlertDialogTrigger>
                              <AlertDialogContent>
                                <AlertDialogHeader>
                                  <AlertDialogTitle>
                                    Supprimer cette promo ?
                                  </AlertDialogTitle>
                                </AlertDialogHeader>
                                <AlertDialogFooter>
                                  <AlertDialogCancel>Annuler</AlertDialogCancel>
                                  <AlertDialogAction
                                    onClick={() => removePromo.mutate(p.id)}
                                  >
                                    Supprimer
                                  </AlertDialogAction>
                                </AlertDialogFooter>
                              </AlertDialogContent>
                            </AlertDialog>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              ) : (
                <p className="text-sm text-muted-foreground">
                  Aucune promo liée à un tarif pour l&apos;instant.
                </p>
              )}
            </section>
          </div>
        </TabsContent>
        {byCat.OTHER.length ? (
          <TabsContent value="OTHER" className="mt-4">
            {renderGrid(byCat.OTHER)}
          </TabsContent>
        ) : null}
      </Tabs>

      <PriceFormDialog
        price={edit}
        open={!!edit}
        onOpenChange={(o) => {
          if (!o) setEdit(null);
        }}
      />
      <PriceFormDialog
        open={!!conseilPrice}
        initial={conseilPrice}
        onCreated={(id) => void conseil.linked(id)}
        onOpenChange={(o) => {
          if (!o && conseil.active) conseil.dismiss();
        }}
      />
    </div>
  );
}

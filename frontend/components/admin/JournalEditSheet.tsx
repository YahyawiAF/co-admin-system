"use client";

import { useEffect, useMemo, useState } from "react";
import { useForm } from "react-hook-form";
import { z } from "zod";
import { zodResolver } from "@hookform/resolvers/zod";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { addHours, format, parseISO } from "date-fns";
import { toast } from "sonner";
import Link from "next/link";
import { CreditCard } from "lucide-react";
import { VisitorAvatar } from "@/components/visitor/MobileHeader";
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { Badge } from "@/components/ui/badge";
import { cn } from "@/lib/utils";
import { journalApi, membersApi, mobileApi, pricesApi } from "@/lib/api/resources";
import { queryKeys } from "@/lib/query-client";
import type { Journal } from "@/lib/types";
import {
  isActiveVisit,
  isJournalPack,
  memberOf,
  peopleOf,
  visitAmountDue,
  visitPaidAmount,
} from "@/lib/journal-utils";
import { memberDiscountPercent } from "@/lib/member-discount";
import { JournalPricingTimeline } from "@/components/admin/JournalPricingCells";

const schema = z.object({
  priceId: z.string().min(1),
  registredTime: z.string().min(1),
  leaveTime: z.string().nullable().optional(),
  isPayed: z.boolean(),
  /** Amount owed for the visit (the tarif) */
  payedAmount: z.coerce.number().min(0),
  /** Amount actually collected */
  paidAmount: z.coerce.number().min(0),
  isReservation: z.boolean(),
});

type FormValues = z.infer<typeof schema>;

function toLocalInput(value?: string | null) {
  if (!value) return "";
  const d = typeof value === "string" ? parseISO(value) : new Date(value);
  if (Number.isNaN(d.getTime())) return "";
  return format(d, "yyyy-MM-dd'T'HH:mm");
}

type Props = {
  journal: Journal | null;
  open: boolean;
  onOpenChange: (open: boolean) => void;
};

export function JournalEditSheet({ journal, open, onOpenChange }: Props) {
  const queryClient = useQueryClient();
  const { data: prices = [] } = useQuery({
    queryKey: queryKeys.prices,
    queryFn: () => pricesApi.list(),
  });
  const memberId = journal?.memberID || journal?.members?.id || journal?.member?.id;
  const { data: day } = useQuery({
    queryKey: ["visitor-day", memberId],
    queryFn: () => mobileApi.visitorDay(memberId!),
    enabled: open && !!memberId,
  });

  /** Paid less than the tarif: the rest is a debt, or a gift from staff ("Offert"). */
  const [restMode, setRestMode] = useState<"debt" | "gift">("debt");
  const [restModeDirty, setRestModeDirty] = useState(false);
  /** Staff picked a pass or typed the amount: pin it (also after an unpaid leave). */
  const [fixTariff, setFixTariff] = useState(false);
  /** Typed hours valid? Blocks saving a half-typed "9:" time. */
  const [hourOk, setHourOk] = useState({ in: true, out: true });
  const badHour = !hourOk.in || !hourOk.out;

  const form = useForm<FormValues>({
    resolver: zodResolver(schema),
    defaultValues: {
      priceId: "",
      registredTime: "",
      leaveTime: null,
      isPayed: false,
      payedAmount: 0,
      paidAmount: 0,
      isReservation: false,
    },
  });

  useEffect(() => {
    if (!journal) return;
    // Show the live amount owed (auto / pass pricing), not a stale stored one
    const gift = journal.isPayed ? journal.offeredAmount || 0 : 0;
    // A past gift is shown as: full tarif, paid less, rest "Offert"
    const due = Math.round((visitAmountDue(journal) + gift) * 1000) / 1000;
    setRestMode(gift > 0 || !memberId ? "gift" : "debt");
    setRestModeDirty(false);
    setFixTariff(false);
    form.reset({
      priceId: journal.priceId || journal.prices?.id || journal.price?.id || "",
      registredTime: toLocalInput(journal.registredTime),
      leaveTime: journal.leaveTime ? toLocalInput(journal.leaveTime) : null,
      isPayed: journal.isPayed,
      payedAmount: due,
      paidAmount: journal.isPayed ? visitPaidAmount(journal) || due : due,
      isReservation: journal.isReservation,
    });
  }, [journal, form]); // eslint-disable-line react-hooks/exhaustive-deps

  const leaveTime = form.watch("leaveTime");
  const priceId = form.watch("priceId");
  const registredTime = form.watch("registredTime");
  const isPayed = form.watch("isPayed");
  const isReservation = form.watch("isReservation");

  const tariffDirty =
    fixTariff || !!form.formState.dirtyFields.priceId || !!form.formState.dirtyFields.payedAmount;
  const payDiff =
    (Number(form.watch("paidAmount")) || 0) - (Number(form.watch("payedAmount")) || 0);

  const selectedPrice = useMemo(
    () => prices.find((p) => p.id === priceId) || null,
    [prices, priceId]
  );

  /** Expected end from arrival + forfait duration (live). */
  const expectedLeaveLocal = useMemo(() => {
    if (!registredTime || !selectedPrice?.durationHours) return null;
    const start = new Date(registredTime);
    if (Number.isNaN(start.getTime())) return null;
    return toLocalInput(
      addHours(start, selectedPrice.durationHours).toISOString()
    );
  }, [registredTime, selectedPrice?.durationHours]);

  const update = useMutation({
    mutationFn: async (values: FormValues) => {
      const dirty = form.formState.dirtyFields;
      const mid =
        journal?.memberID || journal?.members?.id || journal?.member?.id;
      // Only send the tarif when staff changed it: the backend then pins it
      // as the visit's fixed price, so the list stops recomputing it.
      const tariffEdited = fixTariff || !!dirty.priceId || !!dirty.payedAmount;
      const due = Number(values.payedAmount) || 0;
      const paid = Number(values.paidAmount) || 0;
      const short = Math.round((due - paid) * 1000) / 1000;
      const gift = values.isPayed && restMode === "gift" && short > 0.009 ? short : 0;
      const hadGift = (journal!.offeredAmount || 0) > 0;
      const giftChanged = gift > 0 || hadGift;

      await journalApi.update(journal!.id, {
        registredTime: new Date(values.registredTime).toISOString(),
        leaveTime: values.leaveTime
          ? new Date(values.leaveTime).toISOString()
          : null,
        isPayed: values.isPayed,
        isReservation: values.isReservation,
        ...(tariffEdited ? { priceId: values.priceId, pricingMode: "FIXED" as const } : {}),
        // With a gift, payedAmount is sent after it (the server keeps the full tarif)
        ...(giftChanged
          ? { payedAmount: due - gift, offeredAmount: gift }
          : tariffEdited
            ? { payedAmount: due }
            : {}),
        ...(values.isPayed ? { paidAmount: paid } : {}),
      });

      const paymentEdited =
        tariffEdited || !!dirty.isPayed || !!dirty.paidAmount || restModeDirty;
      if (values.isPayed && paymentEdited && mid && due > 0 && !gift) {
        const diff = Math.round((paid - due) * 100) / 100;
        if (diff > 0.009) {
          await membersApi.addLedger(mid, {
            kind: "ECHEANCE",
            amount: diff,
            note: `Trop-perçu visite (${paid} vs ${due} DT)`,
            source: "journal-edit",
            journalId: journal!.id,
          });
        } else if (diff < -0.009) {
          await membersApi.addLedger(mid, {
            kind: "CREDIT",
            amount: Math.abs(diff),
            note: `Reste après paiement partiel (${paid} / ${due} DT)`,
            source: "journal-edit",
            journalId: journal!.id,
          });
        }
      }
    },
    onSuccess: () => {
      toast.success("Journal mis à jour");
      queryClient.invalidateQueries({ queryKey: ["journal"] });
      queryClient.invalidateQueries({ queryKey: ["visitor-day"] });
      queryClient.invalidateQueries({ queryKey: queryKeys.debtors });
      queryClient.invalidateQueries({ queryKey: ["member-ledger"] });
      onOpenChange(false);
    },
    onError: (e: Error) => toast.error(e.message),
  });

  /** New tarif typed or picked: the collected amount follows until staff edits it. */
  const setDue = (amount: number) => {
    setFixTariff(true);
    form.setValue("payedAmount", amount, { shouldDirty: true });
    if (!form.formState.dirtyFields.paidAmount) {
      form.setValue("paidAmount", amount);
    }
  };

  const applyExpectedLeave = () => {
    if (!expectedLeaveLocal) {
      toast.message("Choisissez un pass avec durée");
      return;
    }
    form.setValue("leaveTime", expectedLeaveLocal, { shouldDirty: true });
    toast.message("Départ = fin du pass");
  };

  const payCoffee = useMutation({
    mutationFn: (isPayed: boolean) =>
      mobileApi.payMemberDayOrders(memberId!, isPayed),
    onSuccess: () => {
      toast.success("Café / boutique mis à jour");
      queryClient.invalidateQueries({ queryKey: ["visitor-day"] });
    },
    onError: (e: Error) => toast.error(e.message),
  });

  const payOne = useMutation({
    mutationFn: (vars: { id: string; isPayed: boolean }) =>
      mobileApi.payOrder(vars.id, vars.isPayed),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["visitor-day"] });
    },
    onError: (e: Error) => toast.error(e.message),
  });

  const journalPacks = prices.filter(
    (p) => (p.isActive !== false && isJournalPack(p)) || p.id === priceId
  );

  const name =
    journal?.members?.firstName ||
    journal?.member?.firstName ||
    journal?.guestName ||
    "Visiteur";
  const number = journal?.members?.visitorNumber || journal?.member?.visitorNumber;
  const leftUnpaid = !!journal && !journal.isPayed && !!journal.leaveTime && !journal.isReservation;
  const dt = (n: number) => `${n.toFixed(3)} DT`;

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[92vh] gap-0 overflow-y-auto p-0 sm:max-w-3xl sm:rounded-[28px] [&>button:last-child]:text-white">
        <DialogHeader className="relative overflow-hidden bg-gradient-to-br from-indigo-600 to-violet-600 px-5 py-4 text-left text-white">
          <p className="text-[11px] font-extrabold uppercase tracking-wider opacity-80">
            Modifier la visite
          </p>
          {journal ? (
            <div className="flex items-center gap-3 pt-1">
              <span className="rounded-full bg-gradient-to-br from-amber-300 to-amber-500 p-[3px]">
                <VisitorAvatar
                  name={name}
                  src={journal.members?.avatarUrl || journal.member?.avatarUrl}
                  className="h-12 w-12"
                />
              </span>
              <div className="min-w-0">
                <DialogTitle className="text-xl font-extrabold">
                  {name}
                  {number ? ` #${number}` : ""}
                </DialogTitle>
                <div className="flex flex-wrap gap-1.5 pt-1 text-xs font-bold">
                  <span className="rounded-full bg-white/20 px-2.5 py-0.5">
                    {journal.members?.phone || journal.member?.phone || "—"}
                  </span>
                  <span
                    className={cn(
                      "rounded-full px-2.5 py-0.5",
                      journal.isPayed
                        ? "bg-emerald-400/90 text-emerald-950"
                        : leftUnpaid
                          ? "bg-white text-rose-600"
                          : "bg-white/20"
                    )}
                  >
                    {journal.isPayed ? "Payé" : leftUnpaid ? "Parti sans payer" : "Impayé"}
                  </span>
                  {memberId ? (
                    <Link
                      href={`/abonnements?memberId=${memberId}`}
                      className="inline-flex items-center gap-1 rounded-full bg-white/20 px-2.5 py-0.5 transition-colors hover:bg-white/30"
                    >
                      <CreditCard className="h-3 w-3" />
                      Abonnement
                    </Link>
                  ) : null}
                </div>
              </div>
            </div>
          ) : (
            <DialogTitle className="sr-only">Modifier la visite</DialogTitle>
          )}
        </DialogHeader>
        {!journal ? null : (
          <form
            className="space-y-3 p-4 sm:p-5"
            onSubmit={form.handleSubmit((v) => {
              if (badHour) {
                toast.error("Heure invalide (HH:MM)");
                return;
              }
              update.mutate(v);
            })}
          >
            <div className="grid grid-cols-3 gap-2">
              {[
                {
                  label: "Place",
                  value: day?.seat
                    ? [day.seat.spaceName, day.seat.tableName, day.seat.seatLabel]
                        .filter(Boolean)
                        .join(" · ")
                    : "—",
                },
                { label: "Pass", value: dt(day?.totals.pack ?? journal.payedAmount) },
                { label: "Total jour", value: dt(day?.totals.grand ?? journal.payedAmount) },
              ].map((s) => (
                <div key={s.label} className="rounded-2xl border px-3 py-2">
                  <p className={sectionLabel}>{s.label}</p>
                  <p className="truncate font-bold tabular-nums">{s.value}</p>
                </div>
              ))}
            </div>

            <JournalPricingTimeline row={journal} />

            {day?.subscription ? (
              <div className="rounded-2xl border bg-indigo-50/60 px-3 py-2 text-sm dark:bg-indigo-950/30">
                <p className="font-bold">{day.subscription.price?.name || "Abonnement"}</p>
                <p className="text-muted-foreground">
                  {day.subscription.daysRemaining != null
                    ? `${day.subscription.daysRemaining} j. restants`
                    : ""}
                  {day.subscription.hoursRemaining != null
                    ? ` · ${day.subscription.hoursRemaining}h restantes`
                    : ""}
                </p>
              </div>
            ) : null}

            <div className="rounded-3xl border p-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className={sectionLabel}>Café</p>
                {memberId && (day?.orders.length || 0) > 0 ? (
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    className="rounded-full border-2 border-indigo-600 font-bold text-indigo-700 dark:text-indigo-300"
                    disabled={payCoffee.isPending}
                    onClick={() => payCoffee.mutate((day?.totals.productsUnpaid || 0) > 0)}
                  >
                    {(day?.totals.productsUnpaid || 0) > 0 ? "Café payé" : "Café impayé"}
                  </Button>
                ) : null}
              </div>
              {!day?.orders.length ? (
                <p className="pt-1 text-xs text-muted-foreground">Aucun achat</p>
              ) : (
                <div className="space-y-1.5 pt-2">
                  {day.orders.map((o) => (
                    <div key={o.id} className="flex items-center justify-between gap-2 text-sm">
                      <span>
                        {o.quantity}× {o.productName}
                      </span>
                      <div className="flex items-center gap-2">
                        <Badge variant="outline" className="text-[10px]">
                          {o.status === "PENDING"
                            ? "En attente"
                            : o.status === "CONFIRMED"
                              ? "Confirmé"
                              : o.status}
                        </Badge>
                        <span className="tabular-nums">{dt(o.amount)}</span>
                        <Switch
                          checked={o.isPayed}
                          onCheckedChange={(v) => payOne.mutate({ id: o.id, isPayed: v })}
                        />
                      </div>
                    </div>
                  ))}
                  <p className="pt-1 text-xs text-muted-foreground">
                    {dt(day.totals.products)}
                    {day.totals.productsUnpaid > 0
                      ? ` · impayé ${dt(day.totals.productsUnpaid)}`
                      : " · payé"}
                  </p>
                </div>
              )}
            </div>

            <div className="rounded-3xl border p-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className={sectionLabel}>Tarif</p>
                {selectedPrice ? (
                  <span className="text-[11px] text-muted-foreground">
                    Catalogue {selectedPrice.name} : {dt(selectedPrice.price || 0)}
                  </span>
                ) : null}
              </div>
              <div className="grid max-h-56 gap-2 overflow-y-auto pt-2 sm:grid-cols-3">
                {journalPacks.slice(0, 12).map((p) => {
                  const pct = memberDiscountPercent(memberOf(journal), p);
                  // Group visit: the amount owed is for everyone
                  const amount =
                    Math.round((p.price || 0) * (1 - pct / 100) * peopleOf(journal ?? {}) * 1000) / 1000;
                  const on = priceId === p.id && fixTariff;
                  return (
                    <button
                      key={p.id}
                      type="button"
                      aria-pressed={priceId === p.id}
                      onClick={() => {
                        form.setValue("priceId", p.id, { shouldDirty: true });
                        setDue(amount);
                      }}
                      className={cn(
                        "min-h-16 rounded-2xl border-2 px-3 py-2 text-left transition-[border-color,background-color,box-shadow,transform] duration-200 hover:-translate-y-0.5 motion-reduce:transition-none motion-reduce:hover:translate-y-0",
                        priceId === p.id
                          ? "border-indigo-600 bg-indigo-50 shadow-[0_8px_20px_-10px_rgb(79_70_229/0.6)] dark:bg-indigo-950/40"
                          : "bg-background hover:bg-muted/60",
                        on && "ring-2 ring-indigo-300"
                      )}
                    >
                      <span className="block font-bold">
                        {p.name}
                        {p.durationHours ? (
                          <span className="ml-1 text-xs font-normal text-muted-foreground">
                            {p.durationHours}h
                          </span>
                        ) : null}
                      </span>
                      <span className="block text-lg font-black tabular-nums text-indigo-700 dark:text-indigo-300">
                        {pct > 0 ? (
                          <span className="mr-1 text-xs font-normal text-muted-foreground line-through">
                            {p.price}
                          </span>
                        ) : null}
                        {dt(amount)}
                      </span>
                    </button>
                  );
                })}
              </div>
              <div
                className={cn(
                  "grid transition-[grid-template-rows,opacity] duration-200 motion-reduce:transition-none",
                  tariffDirty ? "grid-rows-[1fr] opacity-100" : "grid-rows-[0fr] opacity-0"
                )}
                aria-hidden={!tariffDirty}
              >
                <div className="overflow-hidden">
                  <span className="mt-2 inline-flex rounded-full bg-emerald-50 px-3 py-1 text-xs font-bold text-emerald-700 dark:bg-emerald-950/40 dark:text-emerald-300">
                    ✓ Tarif fixé · plus de recalcul
                  </span>
                </div>
              </div>
              <Label htmlFor="payedAmount" className={cn(sectionLabel, "block pt-3")}>
                Montant dû (DT)
              </Label>
              <Input
                id="payedAmount"
                type="number"
                step="0.1"
                min={0}
                className="mt-1 h-12 rounded-2xl border-2 text-xl font-black tabular-nums md:text-xl"
                value={form.watch("payedAmount")}
                onChange={(e) => setDue(Number(e.target.value) || 0)}
              />
              {!tariffDirty && isActiveVisit(journal) ? (
                <p className="pt-1 text-[11px] text-muted-foreground">Suit le temps</p>
              ) : null}
            </div>

            <div className="grid gap-3 sm:grid-cols-2">
              <div className="rounded-3xl border p-3">
                <p className={sectionLabel}>Arrivée</p>
                <DateHourField
                  id="registredTime"
                  value={registredTime}
                  onChange={(v) => form.setValue("registredTime", v, { shouldDirty: true })}
                  onValidChange={(ok) => setHourOk((s) => ({ ...s, in: ok }))}
                />
              </div>
              <div className="rounded-3xl border p-3">
                <div className="flex items-center justify-between gap-2">
                  <p className={sectionLabel}>Départ</p>
                  {leaveTime ? (
                    <button
                      type="button"
                      className="text-xs font-bold text-indigo-700 dark:text-indigo-300"
                      onClick={() => form.setValue("leaveTime", null, { shouldDirty: true })}
                    >
                      Encore présent
                    </button>
                  ) : null}
                </div>
                <DateHourField
                  id="leaveTime"
                  value={leaveTime || ""}
                  fallbackDate={registredTime}
                  onChange={(v) => form.setValue("leaveTime", v || null, { shouldDirty: true })}
                  onValidChange={(ok) => setHourOk((s) => ({ ...s, out: ok }))}
                />
                <div className="mt-2 flex items-center justify-between gap-2 rounded-2xl bg-indigo-50 px-3 py-1.5 text-sm dark:bg-indigo-950/40">
                  <span>
                    Fin du pass{" "}
                    <b className="tabular-nums">
                      {expectedLeaveLocal ? format(new Date(expectedLeaveLocal), "HH:mm") : "—"}
                    </b>
                  </span>
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    className="h-8 rounded-full border-2 border-indigo-600 font-bold text-indigo-700 dark:text-indigo-300"
                    disabled={!expectedLeaveLocal}
                    onClick={applyExpectedLeave}
                  >
                    Mettre
                  </Button>
                </div>
              </div>
            </div>

            <div className="rounded-3xl border p-3">
              <div className="flex items-center justify-between gap-2">
                <Label htmlFor="paidAmount" className={sectionLabel}>
                  Payé
                </Label>
                <Switch
                  checked={isPayed}
                  onCheckedChange={(v) => form.setValue("isPayed", v, { shouldDirty: true })}
                />
              </div>
              <div
                className={cn(
                  "grid transition-[grid-template-rows,opacity] duration-200 motion-reduce:transition-none",
                  isPayed ? "grid-rows-[1fr] opacity-100" : "grid-rows-[0fr] opacity-0"
                )}
              >
                <div className="overflow-hidden">
                  <Input
                    id="paidAmount"
                    type="number"
                    step="0.1"
                    min={0}
                    aria-label="Montant encaissé"
                    className="mt-2 h-12 rounded-2xl border-2 text-xl font-black tabular-nums md:text-xl"
                    {...form.register("paidAmount")}
                  />
                  <p className="pt-1 text-[11px] text-muted-foreground">
                    Encaissé
                    {payDiff > 0.009 ? ` · +${dt(payDiff)} d’avoir` : ""}
                  </p>
                  <div
                    className={cn(
                      "grid transition-[grid-template-rows,opacity] duration-200 motion-reduce:transition-none",
                      payDiff < -0.009 ? "grid-rows-[1fr] opacity-100" : "grid-rows-[0fr] opacity-0"
                    )}
                    aria-hidden={!(payDiff < -0.009)}
                  >
                    <div className="overflow-hidden">
                      <p className="pt-2 text-xs font-bold">Reste {dt(Math.abs(payDiff))}</p>
                      <div className="mt-1 grid grid-cols-2 gap-2">
                        {(
                          [
                            { id: "gift", label: "Offert", hint: "pas de dette" },
                            { id: "debt", label: "Dette", hint: "à payer plus tard" },
                          ] as const
                        ).map((o) => {
                          const disabled = o.id === "debt" && !memberId;
                          return (
                            <button
                              key={o.id}
                              type="button"
                              disabled={disabled}
                              aria-pressed={restMode === o.id}
                              onClick={() => {
                                setRestMode(o.id);
                                setRestModeDirty(true);
                              }}
                              className={cn(
                                "min-h-11 rounded-2xl border-2 px-3 py-1.5 text-left text-sm transition-[background-color,border-color] duration-150 motion-reduce:transition-none disabled:cursor-not-allowed disabled:opacity-40",
                                restMode === o.id
                                  ? o.id === "gift"
                                    ? "border-emerald-500 bg-emerald-50 dark:bg-emerald-950/40"
                                    : "border-rose-400 bg-rose-50 dark:bg-rose-950/40"
                                  : "bg-background hover:bg-muted/70"
                              )}
                            >
                              <span className="block font-bold">{o.label}</span>
                              <span className="block text-[11px] opacity-75">
                                {disabled ? "visiteur anonyme" : o.hint}
                              </span>
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  </div>
                </div>
              </div>
            </div>

            <div className="flex items-center justify-between rounded-3xl border px-3 py-2.5">
              <Label className={sectionLabel}>Réservation</Label>
              <Switch
                checked={isReservation}
                onCheckedChange={(v) => form.setValue("isReservation", v, { shouldDirty: true })}
              />
            </div>

            <DialogFooter className="sticky bottom-0 -mx-4 -mb-4 gap-2 border-t bg-background px-4 py-3 sm:-mx-5 sm:-mb-5 sm:px-5">
              <Button
                type="button"
                variant="outline"
                className="h-12 rounded-full px-5 font-bold"
                onClick={() => onOpenChange(false)}
              >
                Annuler
              </Button>
              <Button
                type="submit"
                disabled={update.isPending}
                className="v-glow relative h-12 overflow-hidden rounded-full bg-gradient-to-br from-indigo-600 to-violet-600 px-7 text-base font-extrabold text-white hover:opacity-95"
              >
                <span
                  aria-hidden
                  className="v-shine pointer-events-none absolute inset-y-0 left-0 w-2/5 bg-gradient-to-r from-transparent via-white/35 to-transparent"
                />
                {update.isPending ? "Enregistrement…" : "Enregistrer"}
              </Button>
            </DialogFooter>
          </form>
        )}
      </DialogContent>
    </Dialog>
  );
}

const sectionLabel = "text-[11px] font-bold uppercase tracking-wide text-muted-foreground";

/** "0930" / "9:30" → "09:30"; null when not a valid 24h time. */
function parseHour(text: string): string | null {
  const m = text.trim().match(/^(\d{1,2}):?(\d{2})$/);
  if (!m) return null;
  const h = Number(m[1]);
  const min = Number(m[2]);
  if (h > 23 || min > 59) return null;
  return `${String(h).padStart(2, "0")}:${m[2]}`;
}

/** Date picker + typed HH:MM (replaces the hour scroll wheel). Value: "yyyy-MM-ddTHH:mm" or "". */
function DateHourField({
  id,
  value,
  fallbackDate,
  onChange,
  onValidChange,
}: {
  id: string;
  value: string;
  fallbackDate?: string;
  onChange: (v: string) => void;
  onValidChange: (ok: boolean) => void;
}) {
  const [date, hour] = value ? value.split("T") : ["", ""];
  const [text, setText] = useState(hour);
  useEffect(() => setText(hour), [hour]);
  // Emptied while a time is set: invalid until a time is typed or « Encore présent » is tapped
  const ok = text === "" ? !value : parseHour(text) != null;
  useEffect(() => onValidChange(ok), [ok]); // eslint-disable-line react-hooks/exhaustive-deps
  const baseDate = date || (fallbackDate || "").split("T")[0] || format(new Date(), "yyyy-MM-dd");

  return (
    <div className="pt-1.5">
      <div className="flex gap-2">
        <Input
          type="date"
          aria-label="Date"
          className="h-12 min-w-0 flex-1 rounded-2xl border-2"
          value={date}
          onChange={(e) =>
            e.target.value && onChange(`${e.target.value}T${parseHour(text) || "00:00"}`)
          }
        />
        <Input
          id={id}
          inputMode="numeric"
          placeholder="HH:MM"
          maxLength={5}
          aria-label="Heure"
          aria-invalid={!ok}
          className={cn(
            "h-12 w-24 rounded-2xl border-2 text-center text-xl font-extrabold tabular-nums md:text-xl transition-colors duration-150",
            !ok && "border-rose-500 bg-rose-50 dark:bg-rose-950/40"
          )}
          value={text}
          onChange={(e) => {
            const digits = e.target.value.replace(/\D/g, "").slice(0, 4);
            const next = digits.length > 2 ? `${digits.slice(0, 2)}:${digits.slice(2)}` : digits;
            setText(next);
            const parsed = parseHour(next);
            if (parsed) onChange(`${baseDate}T${parsed}`);
          }}
        />
      </div>
      <p className="min-h-4 pt-1 text-xs font-bold text-rose-600">{ok ? "" : "Heure invalide"}</p>
    </div>
  );
}

"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { differenceInCalendarDays, format } from "date-fns";
import { fr } from "date-fns/locale";
import { toast } from "sonner";
import { Gift, Trash2, Wallet } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  abonnementsApi,
  journalApi,
  membersApi,
  mobileApi,
} from "@/lib/api/resources";
import { queryKeys } from "@/lib/query-client";
import { cn } from "@/lib/utils";
import { useStaffAccess } from "@/lib/staff-access";
import type { DebtorItem, DebtorSource } from "@/lib/types";
import { RefChip } from "@/components/admin/MemberTag";
import { personName } from "@/lib/member-label";

type Filter = "OPEN" | "VISIT" | "ABONNEMENT" | "RELANCE" | "LEDGER" | "HISTORY";

function remindDaysLeft(item: DebtorItem) {
  if (!item.paymentRemindAt) return null;
  return differenceInCalendarDays(new Date(item.paymentRemindAt), new Date());
}

export default function ImpayesPage() {
  const { can } = useStaffAccess();
  const mayDelete = can("impayes", "delete");
  const queryClient = useQueryClient();
  const [filter, setFilter] = useState<Filter>("OPEN");
  const [toDelete, setToDelete] = useState<DebtorItem | null>(null);
  const [toOffer, setToOffer] = useState<DebtorItem | null>(null);
  const [received, setReceived] = useState("");

  const { data: openData } = useQuery({
    queryKey: [...queryKeys.debtors, "open"],
    queryFn: () => membersApi.debtors(false),
  });
  const { data: histData } = useQuery({
    queryKey: [...queryKeys.debtors, "history"],
    queryFn: () => membersApi.debtors(true),
    enabled: filter === "HISTORY",
  });

  const members = openData?.members || [];
  const histMembers = histData?.members || [];

  const openItems = useMemo(
    () => members.flatMap((m) => m.items.filter((i) => !i.settled)),
    [members],
  );
  const historyItems = useMemo(
    () =>
      histMembers
        .flatMap((m) => m.items)
        .filter((i) => i.settled)
        .sort(
          (a, b) => new Date(b.date).getTime() - new Date(a.date).getTime(),
        ),
    [histMembers],
  );

  const relanceItems = useMemo(
    () =>
      openItems.filter((i) => {
        if (i.source !== "ABONNEMENT" || !i.paymentRemindAt) return false;
        const left = remindDaysLeft(i);
        return left != null && left <= 1;
      }),
    [openItems],
  );

  const rows = useMemo(() => {
    if (filter === "HISTORY") return historyItems;
    if (filter === "VISIT")
      return openItems.filter((i) => i.source === "VISIT");
    if (filter === "ABONNEMENT")
      return openItems.filter((i) => i.source === "ABONNEMENT");
    if (filter === "RELANCE") return relanceItems;
    if (filter === "LEDGER")
      return openItems.filter((i) => i.source === "LEDGER");
    return openItems.sort(
      (a, b) => new Date(b.date).getTime() - new Date(a.date).getTime(),
    );
  }, [filter, openItems, historyItems, relanceItems]);

  const totalOpen = members.reduce((s, m) => s + m.net, 0);

  const invalidate = () => {
    queryClient.invalidateQueries({ queryKey: ["journal"] });
    queryClient.invalidateQueries({ queryKey: queryKeys.abonnements });
    queryClient.invalidateQueries({ queryKey: queryKeys.debtors });
    queryClient.invalidateQueries({ queryKey: ["caisse-summary"] });
    queryClient.invalidateQueries({ queryKey: ["caisse-month"] });
    queryClient.invalidateQueries({ queryKey: queryKeys.members });
  };

  const settle = useMutation({
    mutationFn: async (item: DebtorItem) => {
      if (item.source === "VISIT" && item.journalId) {
        await mobileApi.setPayment(item.journalId, true);
        return;
      }
      if (item.source === "ABONNEMENT" && item.abonnementId) {
        await abonnementsApi.update(item.abonnementId, {
          isPayed: true,
          paymentRemindAt: null,
        });
        return;
      }
      if (item.source === "LEDGER" && item.ledgerId) {
        await membersApi.settleLedger(item.ledgerId, true);
      }
    },
    onSuccess: () => {
      toast.success("Marqué payé");
      invalidate();
    },
    onError: (e: Error) => toast.error(e.message),
  });

  // "Offert": what is left is a gift from the space, not money still owed
  const offer = useMutation({
    mutationFn: async ({
      item,
      got,
    }: {
      item: DebtorItem;
      got: number;
    }): Promise<number> => {
      const gift = Math.round((item.amount - got) * 100) / 100;
      if (item.source === "VISIT" && item.journalId) {
        // The server knows the real price (open session, late billing):
        // send what was received, the rest becomes the gift
        const res = await mobileApi.setPayment(
          item.journalId,
          true,
          "checkout",
          undefined,
          got,
        );
        return res.offeredAmount ?? 0;
      }
      if (item.source === "ABONNEMENT" && item.abonnementId) {
        const paid = item.paid ?? 0;
        await abonnementsApi.update(item.abonnementId, {
          isPayed: true,
          payedAmount: Math.round((paid + got) * 100) / 100,
          offeredAmount: Math.round(((item.offered ?? 0) + gift) * 100) / 100,
          paymentRemindAt: null,
        });
        return gift;
      }
      if (item.source === "LEDGER" && item.ledgerId) {
        await membersApi.offerLedger(item.ledgerId, got);
        return gift;
      }
      throw new Error("Impossible d’offrir cette écriture");
    },
    onSuccess: (gift) => {
      toast.success(
        gift > 0.009
          ? `${gift.toFixed(1)} DT offert — plus rien à payer`
          : "Marqué payé",
      );
      setToOffer(null);
      invalidate();
    },
    onError: (e: Error) => toast.error(e.message),
  });

  const openOffer = (item: DebtorItem) => {
    setReceived("");
    setToOffer(item);
  };
  const offerGot = toOffer
    ? Math.min(Math.max(Number(received.replace(",", ".")) || 0, 0), toOffer.amount)
    : 0;
  const offerGift = toOffer ? Math.max(0, toOffer.amount - offerGot) : 0;

  const setRemind = useMutation({
    mutationFn: async ({
      item,
      date,
    }: {
      item: DebtorItem;
      date: string;
    }) => {
      if (!item.abonnementId) throw new Error("Abonnement introuvable");
      await abonnementsApi.update(item.abonnementId, {
        paymentRemindAt: date ? new Date(date).toISOString() : null,
      });
    },
    onSuccess: () => {
      toast.success("Date de relance enregistrée");
      invalidate();
    },
    onError: (e: Error) => toast.error(e.message),
  });

  const remove = useMutation({
    mutationFn: async (item: DebtorItem) => {
      if (item.source === "VISIT" && item.journalId) {
        await journalApi.remove(item.journalId);
        return;
      }
      if (item.source === "ABONNEMENT" && item.abonnementId) {
        await abonnementsApi.remove(item.abonnementId);
        return;
      }
      if (item.source === "LEDGER" && item.ledgerId) {
        await membersApi.removeLedger(item.ledgerId);
        return;
      }
      throw new Error("Impossible de supprimer cette écriture");
    },
    onSuccess: () => {
      toast.success("Impayé supprimé — hors revenu");
      setToDelete(null);
      invalidate();
    },
    onError: (e: Error) => toast.error(e.message),
  });

  const chips: { id: Filter; label: string; count: number }[] = [
    { id: "OPEN", label: "Ouvert", count: openItems.length },
    {
      id: "VISIT",
      label: "Visites",
      count: openItems.filter((i) => i.source === "VISIT").length,
    },
    {
      id: "ABONNEMENT",
      label: "Abonnements",
      count: openItems.filter((i) => i.source === "ABONNEMENT").length,
    },
    { id: "RELANCE", label: "À relancer", count: relanceItems.length },
    {
      id: "LEDGER",
      label: "Crédit ledger",
      count: openItems.filter((i) => i.source === "LEDGER").length,
    },
    { id: "HISTORY", label: "Historique", count: historyItems.length },
  ];

  const canDelete = (item: DebtorItem) =>
    mayDelete &&
    ((item.source === "VISIT" && !!item.journalId) ||
    (item.source === "ABONNEMENT" && !!item.abonnementId) ||
    (item.source === "LEDGER" && !!item.ledgerId));

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold tracking-tight">Impayés</h1>
        <p className="text-sm text-muted-foreground">
          Visites, abonnements et crédits encore dus — historique des
          règlements. Sur les abonnements, fixez une date de relance pour
          rappeler le client.
        </p>
      </div>

      <div className="grid gap-3 sm:grid-cols-3">
        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="text-sm font-medium text-muted-foreground">
              Solde ouvert
            </CardTitle>
          </CardHeader>
          <CardContent>
            <div className="text-2xl font-bold">{totalOpen.toFixed(1)} DT</div>
          </CardContent>
        </Card>
        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="text-sm font-medium text-muted-foreground">
              Visiteurs
            </CardTitle>
          </CardHeader>
          <CardContent>
            <div className="text-2xl font-bold">{members.length}</div>
          </CardContent>
        </Card>
        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="text-sm font-medium text-muted-foreground">
              Écritures ouvertes
            </CardTitle>
          </CardHeader>
          <CardContent>
            <div className="text-2xl font-bold">{openItems.length}</div>
          </CardContent>
        </Card>
      </div>

      <div className="flex flex-wrap gap-2">
        {chips.map((chip) => (
          <button
            key={chip.id}
            type="button"
            onClick={() => setFilter(chip.id)}
            className={cn(
              "inline-flex items-center gap-1.5 rounded-full border px-3 py-1.5 text-xs font-medium",
              filter === chip.id
                ? "border-rose-500 bg-rose-600 text-white"
                : "border-rose-200 bg-rose-50 text-rose-900",
            )}
          >
            {chip.label}
            <span
              className={cn(
                "rounded-full px-1.5 py-0.5 text-[10px] font-bold",
                filter === chip.id ? "bg-white/25" : "bg-black/5",
              )}
            >
              {chip.count}
            </span>
          </button>
        ))}
      </div>

      <Card>
        <CardContent className="p-0">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>#</TableHead>
                <TableHead>Visiteur</TableHead>
                <TableHead>Source</TableHead>
                <TableHead>Détail</TableHead>
                <TableHead>Date</TableHead>
                <TableHead>Relance</TableHead>
                <TableHead>Montant</TableHead>
                <TableHead className="text-right">Actions</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {rows.map((item) => {
                const left = remindDaysLeft(item);
                return (
                  <TableRow
                    key={`${item.source}-${item.id}`}
                    className={cn(
                      !item.settled && "bg-rose-50/70",
                      item.source === "ABONNEMENT" &&
                        left != null &&
                        left <= 0 &&
                        "bg-orange-50/80",
                    )}
                  >
                    <TableCell>
                      <RefChip value={item.ref} />
                    </TableCell>
                    <TableCell className="font-medium">
                      {personName(item) || "Sans nom"}
                    </TableCell>
                    <TableCell>
                      <SourceBadge
                        source={item.source}
                        settled={item.settled}
                      />
                    </TableCell>
                    <TableCell>{item.label}</TableCell>
                    <TableCell>
                      {format(new Date(item.date), "dd MMM yyyy", {
                        locale: fr,
                      })}
                    </TableCell>
                    <TableCell>
                      {item.source === "ABONNEMENT" &&
                      !item.settled &&
                      item.abonnementId ? (
                        <div className="flex flex-col gap-1">
                          <Input
                            type="date"
                            className="h-8 w-[140px]"
                            defaultValue={
                              item.paymentRemindAt
                                ? format(
                                    new Date(item.paymentRemindAt),
                                    "yyyy-MM-dd",
                                  )
                                : ""
                            }
                            onBlur={(e) => {
                              const next = e.target.value;
                              const prev = item.paymentRemindAt
                                ? format(
                                    new Date(item.paymentRemindAt),
                                    "yyyy-MM-dd",
                                  )
                                : "";
                              if (next === prev) return;
                              setRemind.mutate({ item, date: next });
                            }}
                          />
                          {left != null ? (
                            <span
                              className={cn(
                                "text-[10px]",
                                left < 0 && "text-rose-700",
                                left === 0 && "text-orange-700",
                                left > 0 && "text-muted-foreground",
                              )}
                            >
                              {left < 0
                                ? `En retard ${Math.abs(left)} j`
                                : left === 0
                                  ? "Aujourd’hui"
                                  : left === 1
                                    ? "Demain"
                                    : `Dans ${left} j`}
                            </span>
                          ) : null}
                        </div>
                      ) : (
                        "—"
                      )}
                    </TableCell>
                    <TableCell>{item.amount.toFixed(1)} DT</TableCell>
                    <TableCell className="text-right">
                      <div className="flex justify-end gap-2">
                        {!item.settled ? (
                          <Button
                            size="sm"
                            variant="outline"
                            disabled={settle.isPending}
                            onClick={() => settle.mutate(item)}
                          >
                            Marquer payé
                          </Button>
                        ) : null}
                        {!item.settled ? (
                          <Button
                            size="sm"
                            variant="outline"
                            className="border-emerald-200 text-emerald-700 hover:bg-emerald-50 hover:text-emerald-800"
                            disabled={offer.isPending}
                            onClick={() => openOffer(item)}
                          >
                            <Gift className="mr-1 h-3.5 w-3.5" />
                            Offrir
                          </Button>
                        ) : (
                          <Badge variant="secondary">Réglé</Badge>
                        )}
                        {canDelete(item) ? (
                          <Button
                            size="sm"
                            variant="ghost"
                            className="text-destructive"
                            disabled={remove.isPending}
                            onClick={() => setToDelete(item)}
                          >
                            <Trash2 className="mr-1 h-3.5 w-3.5" />
                            Supprimer
                          </Button>
                        ) : null}
                        <Button size="sm" variant="ghost" asChild>
                          <Link href={`/members?memberId=${item.memberId}`}>
                            Fiche
                          </Link>
                        </Button>
                      </div>
                    </TableCell>
                  </TableRow>
                );
              })}
              {!rows.length ? (
                <TableRow>
                  <TableCell
                    colSpan={8}
                    className="py-10 text-center text-sm text-muted-foreground"
                  >
                    <Wallet className="mx-auto mb-2 h-6 w-6 opacity-40" />
                    Rien à afficher.
                  </TableCell>
                </TableRow>
              ) : null}
            </TableBody>
          </Table>
        </CardContent>
      </Card>

      <Dialog
        open={!!toOffer}
        onOpenChange={(o) => {
          if (!o) setToOffer(null);
        }}
      >
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <Gift className="h-5 w-5 text-emerald-600" />
              Offrir le reste
            </DialogTitle>
            <DialogDescription>
              {toOffer?.memberName} — {toOffer?.label}. Reste dû{" "}
              <b>{toOffer?.amount.toFixed(1)} DT</b>. La partie offerte n’est
              plus une dette et ne compte pas dans le revenu.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-3">
            <label className="block space-y-1.5">
              <span className="text-sm font-medium">Montant reçu (DT)</span>
              <Input
                inputMode="decimal"
                placeholder="0"
                value={received}
                autoFocus
                onChange={(e) => setReceived(e.target.value)}
              />
            </label>
            <div className="rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-sm">
              <div className="flex justify-between">
                <span className="text-muted-foreground">Encaissé</span>
                <span className="font-medium tabular-nums">
                  {offerGot.toFixed(1)} DT
                </span>
              </div>
              <div className="flex justify-between text-emerald-800">
                <span>Offert par vous</span>
                <span className="font-semibold tabular-nums transition-all duration-200 motion-reduce:transition-none">
                  {offerGift.toFixed(1)} DT
                </span>
              </div>
              <div className="mt-1 border-t border-emerald-200 pt-1 text-xs text-emerald-700">
                Reste à payer : 0 DT
              </div>
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setToOffer(null)}>
              Annuler
            </Button>
            <Button
              className="bg-emerald-600 text-white hover:bg-emerald-700"
              disabled={offer.isPending || !toOffer}
              onClick={() =>
                toOffer && offer.mutate({ item: toOffer, got: offerGot })
              }
            >
              {offerGift > 0.009
                ? `Offrir ${offerGift.toFixed(1)} DT`
                : "Marquer payé"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <AlertDialog
        open={!!toDelete}
        onOpenChange={(o) => {
          if (!o) setToDelete(null);
        }}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Supprimer cet impayé ?</AlertDialogTitle>
            <AlertDialogDescription>
              {toDelete?.memberName || "Cette écriture"} — {toDelete?.label} (
              {toDelete?.amount.toFixed(1)} DT).
              {toDelete?.source === "ABONNEMENT"
                ? " L’abonnement est effacé et sort du chiffre d’affaires."
                : toDelete?.source === "VISIT"
                  ? " La visite journal est effacée."
                  : " L’écriture ledger est effacée."}{" "}
              Action irréversible.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Annuler</AlertDialogCancel>
            <AlertDialogAction
              className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
              onClick={() => toDelete && remove.mutate(toDelete)}
            >
              Supprimer
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}

function SourceBadge({
  source,
  settled,
}: {
  source: DebtorSource;
  settled: boolean;
}) {
  const label =
    source === "VISIT"
      ? "Visite"
      : source === "ABONNEMENT"
        ? "Abonnement"
        : "Ledger";
  return (
    <Badge variant={settled ? "secondary" : "outline"}>
      {label}
      {settled ? " · réglé" : ""}
    </Badge>
  );
}

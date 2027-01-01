"use client";

import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { facilityApi, mobileApi, pricesApi } from "@/lib/api/resources";
import { isJournalPack } from "@/lib/journal-utils";
import { queryKeys } from "@/lib/query-client";

/** Free every seat of a space (not the fixed abonnement ones), with or without a day pass. */
export function ClearSpaceDialog({
  open,
  onOpenChange,
  spaceId,
  spaceName,
  count,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  spaceId: string;
  spaceName?: string | null;
  count: number;
}) {
  const qc = useQueryClient();
  const [toPass, setToPass] = useState(true);
  const [priceId, setPriceId] = useState("");
  const { data: prices = [] } = useQuery({ queryKey: queryKeys.prices, queryFn: () => pricesApi.list(), enabled: open });
  const passes = prices.filter((p) => isJournalPack(p));
  const chosen = priceId || passes[0]?.id || "";

  const clear = useMutation({
    mutationFn: async () => {
      if (!toPass) return facilityApi.clearSpaceSeats(spaceId);
      if (!chosen) throw new Error("Choisis un pass");
      return mobileApi.clearSpaceToForfait({ spaceId, priceId: chosen, convert: true });
    },
    onSuccess: (res) => {
      const passed = "converted" in res && Array.isArray(res.converted) ? res.converted.filter((c) => c.ok).length : 0;
      toast.success(`${res.cleared} place(s) libérée(s)${passed ? ` · ${passed} pass` : ""}`);
      onOpenChange(false);
      for (const key of ["bookings", "facility-occupancy", "journal"]) void qc.invalidateQueries({ queryKey: [key] });
    },
    onError: (e: Error) => toast.error(e.message),
  });

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent phoneSheet aria-describedby={undefined} className="max-w-md">
        <DialogHeader>
          <DialogTitle>Libérer {spaceName || "cet espace"} ?</DialogTitle>
        </DialogHeader>
        <p className="text-sm text-muted-foreground">
          {count} place{count > 1 ? "s" : ""}. Les places d&apos;abonnés restent.
        </p>
        <label className="flex min-h-[44px] items-center gap-3 text-sm font-semibold">
          <input type="checkbox" className="h-5 w-5" checked={toPass} onChange={(e) => setToPass(e.target.checked)} />
          Passer tout le monde en pass jour
        </label>
        {toPass ? (
          <select
            aria-label="Pass"
            className="h-12 w-full rounded-xl border bg-background px-3 text-base"
            value={chosen}
            onChange={(e) => setPriceId(e.target.value)}
          >
            {passes.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name} · {p.price} DT
              </option>
            ))}
          </select>
        ) : null}
        <DialogFooter className="gap-2 max-sm:[&>button]:h-12 max-sm:[&>button]:rounded-2xl">
          <Button variant="outline" onClick={() => onOpenChange(false)}>
            Annuler
          </Button>
          <Button variant="destructive" disabled={clear.isPending} onClick={() => clear.mutate()}>
            Libérer
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

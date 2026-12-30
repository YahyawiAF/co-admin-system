"use client";

import { useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Clock3, Play } from "lucide-react";
import { toast } from "sonner";
import { QuestSheet } from "@/components/visitor/quest/QuestSheet";
import { QuestOption } from "@/components/visitor/quest/QuestOption";
import { bookingRequestsApi } from "@/lib/api/resources";
import { isEarly, slotTime } from "@/lib/booking-arrival";

type Target = {
  journalId: string;
  name: string;
  /** Slot of an app reservation; none when reception typed it (starts at once) */
  startAt?: string | null;
  waiting?: boolean;
};

/** « Est arrivé » on a reservation: starts the visit, or asks « maintenant ou plus tard ? » when early. */
export function useArriveReservation() {
  const queryClient = useQueryClient();
  const [target, setTarget] = useState<Target | null>(null);
  const [open, setOpen] = useState(false);

  const refresh = () => {
    for (const key of ["journal", "bookings", "booking-requests", "facility-occupancy", "seat-history", "member-ledger"]) {
      queryClient.invalidateQueries({ queryKey: [key] });
    }
  };
  const start = useMutation({
    mutationFn: (id: string) => bookingRequestsApi.arrive(id),
    onSuccess: () => {
      setOpen(false);
      toast.success("Client enregistré — session en cours");
      refresh();
    },
    onError: (e: Error) => {
      toast.error(e.message);
      refresh();
    },
  });
  const wait = useMutation({
    mutationFn: (id: string) => bookingRequestsApi.waitOnSite(id),
    onSuccess: () => {
      setOpen(false);
      toast.success("Place gardée — en attente");
      refresh();
    },
    onError: (e: Error) => toast.error(e.message),
  });
  const busy = start.isPending || wait.isPending;

  const arrive = (t: Target) => {
    if (busy) return;
    if (t.startAt && !t.waiting && isEarly(t.startAt)) {
      setTarget(t);
      setOpen(true);
    } else start.mutate(t.journalId);
  };

  const dialog = (
    <QuestSheet
      open={open}
      onOpenChange={setOpen}
      ignoreGate
      tone="violet"
      eyebrow={target?.startAt ? `Réservation ${slotTime(target.startAt)}` : "Réservation"}
      title={`${target?.name ?? "Client"} est en avance`}
    >
      <div className="space-y-2 pb-1">
        <QuestOption
          selected
          tone="violet"
          disabled={busy}
          onClick={() => target && start.mutate(target.journalId)}
          icon={<Play className="h-4 w-4" />}
          title="Commencer maintenant"
          hint="Le temps compte dès maintenant"
        />
        <QuestOption
          selected={false}
          tone="violet"
          disabled={busy}
          onClick={() => target && wait.mutate(target.journalId)}
          icon={<Clock3 className="h-4 w-4" />}
          title={target?.startAt ? `Garder pour ${slotTime(target.startAt)}` : "Garder"}
          hint="Rien ne compte avant"
        />
      </div>
    </QuestSheet>
  );
  return { arrive, busy, dialog };
}

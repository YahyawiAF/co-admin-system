"use client";

import { useEffect, useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { fireAdminAlert } from "@/lib/admin-alerts";
import { staffShiftsApi } from "@/lib/api/resources";

const KEY = ["staff-shifts-to-review"];
const ANSWER = ["staff-shift-review"];

/** Owner, any admin page: a worker started without waiting → accept, or close the day. */
export function StaffStartReview() {
  const qc = useQueryClient();
  const { data } = useQuery({
    queryKey: KEY,
    queryFn: () => staffShiftsApi.toReview(),
    refetchInterval: 60_000,
    refetchIntervalInBackground: true,
    // The push notification brings this tab back to the front
    refetchOnWindowFocus: "always",
    retry: false,
  });
  const s = data?.[0];
  const [closing, setClosing] = useState<string | null>(null);

  const alerted = useRef(new Set<string>());
  useEffect(() => {
    if (!s || alerted.current.has(s.id)) return;
    alerted.current.add(s.id);
    fireAdminAlert({
      title: `👋 ${s.fullname || "Employé"} a commencé`,
      body: "Accepter ou fermer",
      tag: `staff-start-${s.id}`,
      url: "/equipe",
    });
  }, [s]);

  const answer = useMutation({
    mutationKey: ANSWER,
    mutationFn: ({ id, accept }: { id: string; accept: boolean }) => staffShiftsApi.review(id, accept),
    onSuccess: (_, { accept }) => toast.success(accept ? "Accepté" : "Fermé pour aujourd’hui"),
    onError: (e: Error) => toast.error(e.message),
    onSettled: () => {
      setClosing(null);
      void qc.invalidateQueries({ queryKey: ["staff-shifts-board"] });
      return qc.invalidateQueries({ queryKey: KEY });
    },
  });

  if (!s) return null;
  const send = (accept: boolean) => {
    // A double tap lands before the button is disabled
    if (!qc.isMutating({ mutationKey: ANSWER })) answer.mutate({ id: s.id, accept });
  };
  const sure = closing === s.id;
  return (
    <div
      key={s.id}
      role="status"
      className="staff-row-in fixed inset-x-3 bottom-[calc(118px+env(safe-area-inset-bottom))] z-40 rounded-3xl border bg-card p-4 shadow-xl sm:inset-x-auto sm:bottom-4 sm:right-4 sm:w-80"
    >
      <p className="font-bold">👋 {s.fullname || "Employé"} a commencé</p>
      <p className="text-sm text-muted-foreground">
        {sure
          ? "Son shift s’arrête et son accès ferme aujourd’hui."
          : `Depuis ${new Date(s.startedAt).toLocaleTimeString("fr-FR", { hour: "2-digit", minute: "2-digit" })}`}
      </p>
      <div className="mt-3 grid grid-cols-2 gap-2">
        {/* « Oui, fermer » is not where « Fermer » was: a double tap must not close */}
        <Button
          size="lg"
          variant="outline"
          disabled={answer.isPending}
          onClick={() => setClosing(sure ? null : s.id)}
        >
          {sure ? "Retour" : "Fermer"}
        </Button>
        <Button
          size="lg"
          variant={sure ? "destructive" : "default"}
          disabled={answer.isPending}
          onClick={() => send(!sure)}
        >
          {sure ? "Oui, fermer" : "Accepter"}
        </Button>
      </div>
    </div>
  );
}

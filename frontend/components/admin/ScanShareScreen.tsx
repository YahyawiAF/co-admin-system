"use client";

import { useEffect, useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import QRCode from "qrcode";
import { Check, Loader2, MapPin, TriangleAlert, WifiOff } from "lucide-react";
import { toast } from "sonner";
import { AbonnementSeatMap } from "@/components/admin/AbonnementSeatMap";
import { AssignSeatDialog } from "@/components/admin/AssignSeatDialog";
import { AddNameButton, BigName } from "@/components/admin/MemberTag";
import { ResponsiveScreen } from "@/components/admin/ResponsiveScreen";
import { SeatField, SeatPickerScreen } from "@/components/admin/seats/SeatPickerScreen";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { useAdminOrg } from "@/lib/admin-org-context";
import { scanApi, type ScanCodeView, type ScanPerson } from "@/lib/api/resources";
import { memberLabel, personName, shortLabel } from "@/lib/member-label";
import { scanEntryUrl } from "@/lib/scan-code";
import { sameSeat, type SeatRef } from "@/lib/seat-plan";
import type { Journal } from "@/lib/types";
import { useHoldArrivalPopups } from "@/lib/arrival-screen";
import { useIsNarrow } from "@/lib/use-is-phone";

const KEY = ["scan-codes"];
/** A QR lives 10 min: change it before, so the person in front of us has time to sign up */
const RENEW_MS = 7 * 60_000;

/** The seat dialog works on a visit: the person is all it needs. */
export const asVisit = (p: ScanPerson | null) => (p ? ({ memberID: p.id, members: p } as unknown as Journal) : null);

const seatOf = (c: ScanCodeView | null): SeatRef | null =>
  c?.seatLabel && c.seatSpaceId ? { label: c.seatLabel, spaceId: c.seatSpaceId } : null;

/** « Faire scanner »: one big QR for one person. The screen follows the scan by itself. */
export function ScanShareScreen({ open, onOpenChange }: { open: boolean; onOpenChange: (open: boolean) => void }) {
  const qc = useQueryClient();
  const narrow = useIsNarrow();
  useHoldArrivalPopups(open);
  const { organization } = useAdminOrg();
  const [id, setId] = useState<string | null>(null);
  const [picking, setPicking] = useState(false);
  const [seating, setSeating] = useState<ScanPerson | null>(null);
  const [png, setPng] = useState<string | null>(null);

  const list = useQuery({
    queryKey: KEY,
    queryFn: () => scanApi.recent(),
    enabled: open,
    // The live socket answers at once; this covers a phone that lost it
    refetchInterval: open ? 3_000 : false,
    retry: false,
  });
  const codes = list.data ?? [];
  const code = codes.find((c) => c.id === id) ?? null;
  const done = code?.state === "USED" ? code : null;

  const create = useMutation({
    mutationFn: (seat: SeatRef | null) => scanApi.create(seat),
    onSuccess: (fresh) => {
      // A refetch already on its way does not know this code
      void qc.cancelQueries({ queryKey: KEY });
      qc.setQueryData<ScanCodeView[]>(KEY, (old) => [fresh, ...(old ?? [])]);
      setId(fresh.id);
    },
    onError: (e: Error, seat) => {
      if (seat) {
        // The place went to someone else: a QR without place is better than none
        toast.error(e.message);
        create.mutate(null);
      }
    },
  });
  const next = (seat: SeatRef | null = null) => {
    if (!create.isPending) create.mutate(seat);
  };

  const opened = useRef(false);
  useEffect(() => {
    if (!open) {
      opened.current = false;
      setId(null);
      setPicking(false);
      setSeating(null);
      create.reset();
      return;
    }
    if (opened.current) return;
    opened.current = true;
    next();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- one QR per opening
  }, [open]);

  // Same place, new QR, before the old one expires. Someone signing up with the old one still links.
  const waiting = code?.state === "WAITING";
  const createdAt = code?.createdAt;
  useEffect(() => {
    if (!open || !createdAt || done) return;
    const t = setTimeout(
      () => next(seatOf(code)),
      waiting ? Math.max(1_000, new Date(createdAt).getTime() + RENEW_MS - Date.now()) : 0,
    );
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, createdAt, waiting, !!done]);

  const url = code && organization?.slug ? scanEntryUrl(organization.slug, code.code) : null;
  useEffect(() => {
    let alive = true;
    setPng(null);
    if (url) void QRCode.toDataURL(url, { width: 900, margin: 1, errorCorrectionLevel: "M" }).then((d) => alive && setPng(d));
    return () => {
      alive = false;
    };
  }, [url]);

  const setSeat = useMutation({
    mutationFn: (seat: SeatRef | null) => scanApi.setSeat(code!.id, seat),
    onSuccess: (view) => {
      qc.setQueryData<ScanCodeView[]>(KEY, (old) => old?.map((c) => (c.id === view.id ? view : c)));
      setPicking(false);
      if (!view.seatSaved && view.member) setSeating(view.member);
    },
    onError: (e: Error) => {
      toast.error(e.message);
      void qc.invalidateQueries({ queryKey: ["bookings"] });
    },
  });

  const earlier = codes.filter((c) => c.id !== id && c.state === "USED" && c.member).slice(0, 4);
  const offline = (list.isError || create.isError) && !list.isFetching;
  const chosen = seatOf(code);

  const main =
    "flex h-14 w-full items-center justify-center rounded-2xl px-4 text-base font-extrabold transition-[transform,opacity] duration-150 active:scale-[0.98] disabled:opacity-50 motion-reduce:transition-none";
  const violet = "bg-gradient-to-r from-indigo-600 to-violet-600 text-white shadow-lg shadow-indigo-600/25";
  const plain = "border-2 border-indigo-200 text-indigo-700 dark:border-indigo-900 dark:text-indigo-200";

  return (
    <>
      {/* One screen at a time: two open together fight for the focus */}
      <ResponsiveScreen
        open={open && !picking && !seating}
        onOpenChange={onOpenChange}
        title="Faire scanner"
        footer={
          done ? (
            <div className="space-y-2">
              {!done.seat ? (
                <button type="button" className={`${main} ${violet}`} onClick={() => setSeating(done.member)}>
                  <MapPin className="mr-2 h-5 w-5" />
                  Choisir sa place
                </button>
              ) : null}
              <button type="button" disabled={create.isPending} className={`${main} ${done.seat ? violet : plain}`} onClick={() => next()}>
                Suivant
              </button>
            </div>
          ) : undefined
        }
      >
        <div className="space-y-4 text-center">
          {offline ? (
            <button
              type="button"
              onClick={() => {
                void list.refetch();
                if (!code) next();
              }}
              className="flex min-h-[52px] w-full items-center justify-center gap-2 rounded-2xl bg-rose-50 px-4 text-base font-bold text-rose-800 dark:bg-rose-950 dark:text-rose-100"
            >
              <WifiOff className="h-5 w-5" />
              Pas de réseau. Réessayer
            </button>
          ) : null}

          {done ? (
            <div key={done.id} className="animate-in fade-in-0 zoom-in-95 space-y-3 py-6 duration-300 motion-reduce:animate-none">
              <span className="mx-auto grid h-24 w-24 place-items-center rounded-full bg-emerald-600 text-white">
                <Check className="h-12 w-12" strokeWidth={3} />
              </span>
              <p role="status" className="text-balance text-3xl font-black leading-tight">
                <BigName person={done.member} />
                {done.seat ? <span className="block text-emerald-700 dark:text-emerald-300">Place {done.seat.label}</span> : null}
              </p>
              {!done.seat ? (
                <p className="text-base font-semibold text-muted-foreground">
                  {done.seatProblem === "TAKEN" ? `Place ${done.seatLabel} déjà prise. Choisis-en une autre.` : "Sans place"}
                </p>
              ) : null}
              {done.member && !personName(done.member) ? <AddNameButton memberId={done.member.id} refLabel={done.member.ref} /> : null}
              {done.extraScans ? (
                <p className="mx-auto flex max-w-xs items-start gap-2 rounded-2xl bg-amber-50 px-3 py-2 text-left text-sm font-bold text-amber-950 dark:bg-amber-950 dark:text-amber-100">
                  <TriangleAlert className="mt-0.5 h-4 w-4 shrink-0" />
                  Une autre personne a scanné ce QR. Elle est entrée sans place.
                </p>
              ) : null}
            </div>
          ) : (
            <>
              {/* Always black on white, even in dark mode: cameras need it */}
              <div className="mx-auto grid aspect-square w-[min(100%,54vh)] place-items-center rounded-[28px] bg-white p-3 shadow-[0_0_0_1px_rgba(15,23,42,0.08),0_16px_40px_-20px_rgba(79,70,229,0.5)]">
                {png ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img src={png} alt="QR à faire scanner" data-url={url ?? undefined} className="h-full w-full [image-rendering:pixelated]" />
                ) : (
                  <Loader2 className="h-9 w-9 animate-spin text-indigo-600" />
                )}
              </div>
              <p role="status" className="flex items-center justify-center gap-2 text-xl font-black">
                <span className="h-3 w-3 animate-pulse rounded-full bg-amber-500 motion-reduce:animate-none" />
                En attente
              </p>
              <div className="text-left">
                <SeatField labels={chosen ? [chosen.label] : []} onOpen={() => code && setPicking(true)} />
                {chosen ? (
                  <button
                    type="button"
                    disabled={setSeat.isPending}
                    onClick={() => setSeat.mutate(null)}
                    className="h-11 w-full text-sm font-bold text-muted-foreground"
                  >
                    Sans place
                  </button>
                ) : null}
              </div>
            </>
          )}

          {earlier.length ? (
            <ul className="space-y-2 text-left">
              {earlier.map((c) => (
                <li key={c.id}>
                  <button
                    type="button"
                    onClick={() => setSeating(c.member)}
                    className="flex min-h-[52px] w-full min-w-0 items-center gap-3 rounded-2xl bg-muted px-4 text-left"
                  >
                    <Check className="h-5 w-5 shrink-0 text-emerald-700" />
                    <span className="min-w-0 flex-1 truncate text-[15px] font-extrabold">{memberLabel(c.member)}</span>
                    <span className={`shrink-0 text-sm font-bold ${c.seat ? "" : "text-amber-800 dark:text-amber-200"}`}>
                      {c.seat ? `Place ${c.seat.label}` : "Choisir la place"}
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          ) : null}
        </div>
      </ResponsiveScreen>

      {narrow ? (
        <SeatPickerScreen
          open={open && picking}
          onOpenChange={setPicking}
          title="Place du QR"
          value={chosen ? [chosen] : undefined}
          action={(label) => `Choisir la place ${label}`}
          pending={setSeat.isPending}
          onConfirm={([seat]) => (sameSeat(seat, chosen) ? setPicking(false) : setSeat.mutate(seat))}
        />
      ) : (
        <Dialog open={open && picking} onOpenChange={setPicking}>
          <DialogContent aria-describedby={undefined} className="max-h-[92vh] overflow-y-auto sm:max-w-5xl">
            <DialogHeader>
              <DialogTitle>Place du QR</DialogTitle>
            </DialogHeader>
            <AbonnementSeatMap
              selectedLabel={chosen?.label}
              selectedSpaceId={chosen?.spaceId}
              onSelect={(label, spaceId) => label && spaceId && setSeat.mutate({ label, spaceId })}
            />
            <Button variant="outline" onClick={() => setPicking(false)}>
              Annuler
            </Button>
          </DialogContent>
        </Dialog>
      )}
      <AssignSeatDialog
        journal={asVisit(seating)}
        open={open && !!seating}
        onOpenChange={(o) => {
          if (o) return;
          setSeating(null);
          void list.refetch();
        }}
      />
      <span className="sr-only" aria-live="polite">
        {done ? `${shortLabel(done.member)} est là` : ""}
      </span>
    </>
  );
}

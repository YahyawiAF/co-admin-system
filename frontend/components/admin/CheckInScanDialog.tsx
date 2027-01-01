"use client";

import { useEffect, useRef, useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Loader2 } from "lucide-react";
import { toast } from "sonner";
import { AssignSeatDialog } from "@/components/admin/AssignSeatDialog";
import { AddNameButton, BigName } from "@/components/admin/MemberTag";
import { ResponsiveScreen } from "@/components/admin/ResponsiveScreen";
import { asVisit } from "@/components/admin/ScanShareScreen";
import { useHoldArrivalPopups } from "@/lib/arrival-screen";
import { scanApi, type ScanFound } from "@/lib/api/resources";
import { parseScan } from "@/lib/check-in-code";
import { useQrCamera } from "@/lib/hooks/use-qr-camera";
import { personName, shortLabel } from "@/lib/member-label";

type Props = { open: boolean; onOpenChange: (open: boolean) => void };

const MAIN =
  "flex h-14 w-full items-center justify-center rounded-2xl bg-gradient-to-r from-indigo-600 to-violet-600 px-4 text-base font-extrabold text-white shadow-lg shadow-indigo-600/25 transition-[transform,opacity] duration-150 active:scale-[0.98] disabled:opacity-40 motion-reduce:transition-none";

/**
 * « Scanner »: « Mon QR », the session QR, or a typed reference (4) / session code (6).
 * Then the person, the check-in when they are not in yet, and their place.
 */
export function CheckInScanDialog({ open, onOpenChange }: Props) {
  const qc = useQueryClient();
  useHoldArrivalPopups(open);
  const [typed, setTyped] = useState("");
  const [problem, setProblem] = useState<string | null>(null);
  const [found, setFound] = useState<ScanFound | null>(null);
  const [seating, setSeating] = useState(false);
  /** The camera keeps seeing the same QR: ask once */
  const last = useRef<string | null>(null);

  const lookup = useMutation({
    mutationFn: (code: string) => scanApi.lookup(code),
    onSuccess: (res) => {
      setFound(res);
      // Already in: straight to the place
      if (res.journal) setSeating(true);
    },
    onError: (e: Error) => setProblem(e.message),
  });
  const checkIn = useMutation({
    mutationFn: (memberId: string) => scanApi.checkIn(memberId),
    onSuccess: (res) => {
      toast.success(`${shortLabel(res.member)} est là`);
      for (const key of ["journal", "bookings", "facility-occupancy"]) void qc.invalidateQueries({ queryKey: [key] });
      setFound(res);
      setSeating(true);
    },
    onError: (e: Error) => setProblem(e.message),
  });

  const submit = (raw: string) => {
    const code = parseScan(raw);
    if (!code) return setProblem("4 caractères (référence) ou 6 (session)");
    if (lookup.isPending || last.current === code) return;
    last.current = code;
    setProblem(null);
    lookup.mutate(code);
  };

  const { videoRef, canvasRef, camError } = useQrCamera({
    active: open && !found,
    fallbackError: "Pas de caméra. Tape le code.",
    onValue: (value) => {
      if (parseScan(value)) submit(value);
      return false;
    },
  });

  const reset = () => {
    setTyped("");
    setProblem(null);
    setFound(null);
    setSeating(false);
    last.current = null;
    lookup.reset();
    checkIn.reset();
  };
  useEffect(() => {
    if (open) reset();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  const error = problem ? (
    <p role="alert" className="rounded-2xl bg-rose-50 px-4 py-3 text-base font-bold text-rose-800 dark:bg-rose-950 dark:text-rose-100">
      {problem}
    </p>
  ) : null;

  return (
    <>
      {/* One screen at a time: two open together fight for the focus */}
      <ResponsiveScreen
        open={open && !seating}
        onOpenChange={onOpenChange}
        title="Scanner"
        footer={
          found ? (
            <div className="space-y-2">
              {found.journal ? (
                <button type="button" className={MAIN} onClick={() => setSeating(true)}>
                  {found.seat ? "Changer la place" : "Choisir sa place"}
                </button>
              ) : (
                <button type="button" disabled={checkIn.isPending} className={MAIN} onClick={() => checkIn.mutate(found.member.id)}>
                  {checkIn.isPending ? <Loader2 className="h-5 w-5 animate-spin" /> : `Faire entrer ${shortLabel(found.member)}`}
                </button>
              )}
              <button
                type="button"
                onClick={reset}
                className="h-12 w-full rounded-2xl border-2 border-indigo-200 text-[15px] font-bold text-indigo-700 dark:border-indigo-900 dark:text-indigo-200"
              >
                Scanner un autre
              </button>
            </div>
          ) : undefined
        }
      >
        {found ? (
          <div className="animate-in fade-in-0 zoom-in-95 space-y-3 py-10 text-center duration-300 motion-reduce:animate-none">
            <p className="text-balance text-3xl font-black leading-tight"><BigName person={found.member} /></p>
            <p className="text-lg font-bold text-muted-foreground">
              {!found.journal ? "Pas encore là" : found.seat ? `Place ${found.seat.label}` : "Déjà là, sans place"}
            </p>
            {!found.journal ? <p className="text-base font-semibold text-muted-foreground">Tarif auto</p> : null}
            {!personName(found.member) ? <AddNameButton memberId={found.member.id} refLabel={found.member.ref} /> : null}
            {error}
          </div>
        ) : (
          <div className="space-y-4">
            <form
              className="flex gap-2"
              onSubmit={(e) => {
                e.preventDefault();
                last.current = null;
                submit(typed);
              }}
            >
              <input
                value={typed}
                onChange={(e) => {
                  setTyped(e.target.value.toUpperCase());
                  setProblem(null);
                }}
                placeholder="12AF"
                aria-label="Référence ou code"
                autoCapitalize="characters"
                autoComplete="off"
                autoCorrect="off"
                spellCheck={false}
                enterKeyHint="search"
                maxLength={9}
                className="h-16 min-w-0 flex-1 rounded-2xl border-2 border-indigo-200 bg-card px-4 text-center font-mono text-3xl font-black uppercase tracking-[0.2em] outline-none placeholder:text-muted-foreground/40 focus:border-indigo-600 dark:border-indigo-900"
              />
              <button type="submit" disabled={lookup.isPending || !typed.trim()} className={`${MAIN} !h-16 !w-20 shrink-0`}>
                {lookup.isPending ? <Loader2 className="h-5 w-5 animate-spin" /> : "OK"}
              </button>
            </form>
            {error}
            <div className="relative aspect-square max-h-[60vh] w-full overflow-hidden rounded-[28px] bg-slate-950">
              <video ref={videoRef} className="h-full w-full object-cover" playsInline muted autoPlay />
              <canvas ref={canvasRef} className="pointer-events-none absolute h-px w-px opacity-0" aria-hidden />
              {camError ? (
                <p className="absolute inset-0 grid place-items-center px-8 text-center text-base font-bold text-white">{camError}</p>
              ) : (
                <div aria-hidden className="pointer-events-none absolute inset-[18%] rounded-3xl border-4 border-white/90" />
              )}
              {lookup.isPending ? (
                <div className="absolute inset-0 grid place-items-center bg-black/50 text-white">
                  <Loader2 className="h-8 w-8 animate-spin" />
                </div>
              ) : null}
            </div>
          </div>
        )}
      </ResponsiveScreen>
      <AssignSeatDialog
        journal={asVisit(found?.member ?? null)}
        open={open && seating && !!found}
        onDone={() => onOpenChange(false)}
        onOpenChange={setSeating}
      />
    </>
  );
}

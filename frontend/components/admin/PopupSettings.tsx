"use client";

import { useLayoutEffect, useRef, type ReactNode } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { ArrowDown, ArrowUp, Lock, Minus, Plus } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Switch } from "@/components/ui/switch";
import { analyticsApi } from "@/lib/api/resources";
import {
  MAX_POPUPS_PER_VISIT,
  movePopup,
  popupLabels,
  type PopupId,
  type PopupSettings as Settings,
} from "@/lib/popups";
import { cn } from "@/lib/utils";

const POPUPS: Record<PopupId, { icon: string; title: string; hint: string }> = {
  tarif: { icon: "🎟️", title: "Choix du tarif", hint: "Sinon, tarif auto" },
  reward: { icon: "🏆", title: "Récompense d'arrivée", hint: "Série, niveau, bienvenue" },
  source: { icon: "📣", title: "Comment tu nous as connus", hint: "Une seule fois" },
  install: { icon: "📲", title: "Installer l'app", hint: "Première visite, sans l'app" },
  profile: { icon: "🎓", title: "Tu es… étudiant, élève, pro", hint: "Dès la deuxième visite" },
};

const ALWAYS = [
  { icon: "📜", title: "Règlement" },
  { icon: "💬", title: "Message de l'équipe" },
];

const FADE = "transition-[background-color,color,opacity,border-color] duration-200 motion-reduce:transition-none";
/** 24 px switch with a 40 px touch area */
const BIG_TOUCH = "relative after:absolute after:-inset-x-1 after:-inset-y-2.5 after:content-['']";

/** Rows glide to their new place after a move (off with reduced motion). */
function useGlide(order: string) {
  const list = useRef<HTMLUListElement>(null);
  const tops = useRef(new Map<string, number>());
  useLayoutEffect(() => {
    const calm = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    for (const row of Array.from(list.current?.children ?? []) as HTMLElement[]) {
      const id = row.dataset.id!;
      const before = tops.current.get(id);
      const top = row.offsetTop;
      tops.current.set(id, top);
      if (calm || before === undefined || before === top) continue;
      row.animate([{ transform: `translateY(${before - top}px)` }, { transform: "none" }], {
        duration: 250,
        easing: "cubic-bezier(0.2, 0.8, 0.2, 1)",
      });
    }
  }, [order]);
  return list;
}

function Icon({ children }: { children: ReactNode }) {
  return (
    <span
      aria-hidden
      className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-indigo-50 text-lg"
    >
      {children}
    </span>
  );
}

/** Espace › Pop-ups: what the member app opens by itself, saved for the space at each tap. */
export function PopupSettings({ facilityId }: { facilityId?: string }) {
  const qc = useQueryClient();
  const queryKey = ["popup-settings", "admin", facilityId];
  const { data, isError, refetch } = useQuery({
    queryKey,
    queryFn: () => analyticsApi.popupSettings(facilityId),
    enabled: !!facilityId,
  });
  const save = useMutation({
    mutationKey: ["popup-settings-save"],
    // One after the other: a quick second tap is never overtaken by the first
    scope: { id: "popup-settings-save" },
    mutationFn: (next: Settings) => analyticsApi.updatePopupSettings(facilityId, next),
    onMutate: async (next) => {
      await qc.cancelQueries({ queryKey });
      qc.setQueryData(queryKey, next);
    },
    onError: (e: Error) => {
      toast.error(e.message || "Non enregistré");
      void qc.invalidateQueries({ queryKey });
    },
  });
  const list = useGlide(data?.items.map((i) => i.id).join() ?? "");

  if (!data) {
    return isError ? (
      <div className="flex items-center gap-3 text-sm text-muted-foreground">
        Impossible de charger les pop-ups.
        <Button variant="outline" className="h-10" onClick={() => refetch()}>
          Réessayer
        </Button>
      </div>
    ) : (
      <p className="text-sm text-muted-foreground">Chargement…</p>
    );
  }

  const change = (part: Partial<Settings>) => {
    // The latest state, also when two taps land in the same moment
    const now = qc.getQueryData<Settings>(queryKey) ?? data;
    const next = { ...now, ...part };
    qc.setQueryData(queryKey, next);
    save.mutate(next);
  };
  const labels = popupLabels(data);
  const max = data.maxPerVisit;

  return (
    <div className="space-y-4 animate-in fade-in-0 duration-200 motion-reduce:animate-none">
      <Card className={cn(FADE, data.arrival && "border-indigo-200 bg-indigo-50/50")}>
        <CardContent className="flex items-center gap-3 p-4">
          <Icon>👋</Icon>
          <div className="min-w-0 flex-1">
            <p className="font-semibold">Tu es arrivé ?</p>
            <p className="text-sm text-muted-foreground">À l&apos;ouverture de l&apos;app</p>
          </div>
          <Switch
            className={BIG_TOUCH}
            aria-label="Tu es arrivé ?"
            checked={data.arrival}
            onCheckedChange={(arrival) => change({ arrival })}
          />
        </CardContent>
      </Card>

      <Card>
        <CardHeader className="flex flex-col gap-3 space-y-0 p-4 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex items-baseline gap-2">
            <CardTitle className="text-base">Après le pointage</CardTitle>
            <span
              role="status"
              className={cn(
                FADE,
                "text-xs font-medium",
                save.isPending ? "text-muted-foreground" : "text-emerald-700",
                !save.isPending && !save.isSuccess && "opacity-0"
              )}
            >
              {save.isPending ? "Enregistrement…" : "Enregistré ✓"}
            </span>
          </div>
          <div className="flex items-center justify-between gap-2 sm:justify-end">
            <span className="text-sm font-medium">Max par visite</span>
            <div className="flex items-center gap-1">
              <Button
                variant="outline"
                size="icon"
                className="h-10 w-10 rounded-full"
                aria-label="Moins de pop-ups"
                disabled={max <= 0}
                onClick={() => change({ maxPerVisit: max - 1 })}
              >
                <Minus className="h-4 w-4" />
              </Button>
              <span
                key={max}
                aria-live="polite"
                className="w-8 text-center text-lg font-bold tabular-nums animate-in fade-in-0 zoom-in-75 duration-200 motion-reduce:animate-none"
              >
                {max}
              </span>
              <Button
                variant="outline"
                size="icon"
                className="h-10 w-10 rounded-full"
                aria-label="Plus de pop-ups"
                disabled={max >= MAX_POPUPS_PER_VISIT}
                onClick={() => change({ maxPerVisit: max + 1 })}
              >
                <Plus className="h-4 w-4" />
              </Button>
            </div>
          </div>
        </CardHeader>
        <CardContent className="p-4 pt-0">
          <ul ref={list} className="relative space-y-2">
            {data.items.map(({ id, on }, i) => {
              const p = POPUPS[id];
              const shows = labels[id].startsWith("Pop-up");
              return (
                <li
                  key={id}
                  data-id={id}
                  className={cn(
                    FADE,
                    "flex flex-col gap-2 rounded-xl border bg-background p-3 sm:flex-row sm:items-center sm:gap-4",
                    shows && "border-indigo-200"
                  )}
                >
                  <div className="flex min-w-0 flex-1 items-center gap-3">
                    <Icon>{p.icon}</Icon>
                    <div className={cn(FADE, "min-w-0", !on && "opacity-60")}>
                      <p className="font-semibold leading-snug">{p.title}</p>
                      <p className="text-xs text-muted-foreground">{p.hint}</p>
                    </div>
                  </div>
                  <div className="flex items-center gap-2 sm:gap-3">
                    <span
                      className={cn(
                        FADE,
                        "mr-auto rounded-full px-2.5 py-1 text-xs font-semibold sm:mr-0 sm:w-32 sm:text-center",
                        shows
                          ? "bg-indigo-600 text-white"
                          : on
                            ? "bg-indigo-50 text-indigo-700"
                            : "bg-muted text-muted-foreground"
                      )}
                    >
                      {labels[id]}
                    </span>
                    {([-1, 1] as const).map((dir) => (
                      <Button
                        key={dir}
                        variant="ghost"
                        size="icon"
                        className="h-10 w-10"
                        aria-label={`${dir < 0 ? "Monter" : "Descendre"} : ${p.title}`}
                        disabled={dir < 0 ? i === 0 : i === data.items.length - 1}
                        onClick={() => change({ items: movePopup(data.items, i, dir) })}
                      >
                        {dir < 0 ? <ArrowUp className="h-4 w-4" /> : <ArrowDown className="h-4 w-4" />}
                      </Button>
                    ))}
                    <Switch
                      className={cn(BIG_TOUCH, "ml-1")}
                      aria-label={p.title}
                      checked={on}
                      onCheckedChange={(v) =>
                        change({ items: data.items.map((x) => (x.id === id ? { ...x, on: v } : x)) })
                      }
                    />
                  </div>
                </li>
              );
            })}
          </ul>
        </CardContent>
      </Card>

      <Card>
        <CardHeader className="p-4 pb-3">
          <CardTitle className="text-base">Toujours affichés</CardTitle>
        </CardHeader>
        <CardContent className="grid gap-2 p-4 pt-0 sm:grid-cols-2">
          {ALWAYS.map((a) => (
            <div key={a.title} className="flex items-center gap-3 rounded-xl border p-3">
              <Icon>{a.icon}</Icon>
              <p className="flex-1 font-semibold">{a.title}</p>
              <Lock className="h-4 w-4 text-muted-foreground" aria-hidden />
            </div>
          ))}
        </CardContent>
      </Card>
    </div>
  );
}

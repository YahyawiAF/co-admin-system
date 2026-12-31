"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { format } from "date-fns";
import { fr } from "date-fns/locale";
import { CheckCircle2, HelpCircle, Lightbulb, Plus } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { cn } from "@/lib/utils";
import { analyticsApi } from "@/lib/api/resources";
import { CATEGORY_CORNER, DIRECTOR_KEY, directorApi, metricWatch, type DirectorPriorityInput } from "@/lib/api/director";
import { FixedForecastCard } from "./FixedForecastCard";
import type {
  AdviceMetric,
  AdvisorCategory,
  InitiativeChannel,
  InitiativeObjective,
  LeverStatus,
  MissingIdea,
  PerformanceChange,
} from "@/lib/types";

const fmt = (n: number) => Math.round(n).toLocaleString("fr-FR");
const signed = (n: number) => `${n > 0 ? "+" : n < 0 ? "−" : ""}${fmt(Math.abs(n))}`;
const dayLabel = (key: string) => format(new Date(`${key}T12:00:00`), "d MMM", { locale: fr });

// ---------------------------------------------------------------------------
// Forecast block
// ---------------------------------------------------------------------------

export function ForecastBlock({ year, month }: { year: number; month: number }) {
  const { data: f, isError, error, refetch } = useQuery({
    queryKey: ["performance", "forecast", year, month],
    queryFn: () => analyticsApi.performanceForecast(year, month),
  });
  if (isError && !f) {
    return (
      <Card className="shadow-none">
        <CardContent className="space-y-3 p-6 text-center">
          <p className="text-destructive">Impossible de charger la prévision : {(error as Error).message}</p>
          <Button variant="outline" onClick={() => void refetch()}>Réessayer</Button>
        </CardContent>
      </Card>
    );
  }
  if (!f) return <Skeleton className="h-[640px] rounded-xl" />;
  // The 1st of a month to come has made nothing yet: not a réel of 0 DT
  const shown = f.period.isFuture ? { ...f, days: f.days.map((d) => ({ ...d, actual: null, visits: null })) } : f;
  return <FixedForecastCard key={`${year}-${month}`} f={shown} year={year} month={month} />;
}

// ---------------------------------------------------------------------------
// « Qu'est-ce qui a changé ? »
// ---------------------------------------------------------------------------

export function ChangeQuestions() {
  const queryClient = useQueryClient();
  const { data } = useQuery({
    queryKey: ["performance", "changes"],
    queryFn: () => analyticsApi.performanceChanges(),
    refetchInterval: 30 * 60_000,
  });
  const [done, setDone] = useState<Record<string, string>>({});
  const answer = useMutation({
    mutationFn: (v: { c: PerformanceChange; cause: string }) =>
      analyticsApi.answerPerformanceChange({ metric: v.c.metric, direction: v.c.direction, from: v.c.from, to: v.c.to, cause: v.cause }),
    onSuccess: (res, v) => {
      const label = v.c.causes.find((x) => x.code === v.cause)?.label ?? "";
      setDone((d) => ({
        ...d,
        [v.c.key]: res.noteId
          ? `Noté dans la mémoire du Directeur (${dayLabel(v.c.from)}) : « ${label} ». Il te proposera de le refaire si l'effet tient.`
          : v.cause === "UNKNOWN"
            ? "Noté. Le directeur regardera les réponses « Comment tu nous as connus ? » de ces jours-là."
            : `Noté : « ${label} ». Le directeur en tient compte dans ses prochaines priorités.`,
      }));
      void queryClient.invalidateQueries({ queryKey: ["performance", "levers"] });
    },
    onError: (e: Error) => toast.error(e.message || "Erreur"),
  });

  const open = (data?.changes ?? []).filter((c) => !c.explainedBy || done[c.key]);
  if (!open.length) return null;

  return (
    <div className="grid gap-3">
      {open.map((c) => (
        <section
          key={c.key}
          className="grid gap-3 rounded-xl border border-dashed border-violet-400 bg-violet-50/70 p-4 motion-safe:animate-in motion-safe:fade-in motion-safe:slide-in-from-top-1 motion-safe:duration-300 dark:bg-violet-950/30"
        >
          <div className="flex flex-wrap items-start justify-between gap-2">
            <div>
              <h3 className="font-semibold">
                {c.direction === "up" ? "Hausse" : "Baisse"} inexpliquée : {c.label.toLowerCase()} {signed(c.changePct)} %
              </h3>
              <p className="text-sm text-muted-foreground">
                Du {dayLabel(c.from)} au {dayLabel(c.to)} : {fmt(c.actual)} au lieu de {fmt(c.expected)} d&apos;habitude, et aucune action
                n&apos;est notée. Qu&apos;est-ce qui a changé ?
              </p>
            </div>
            <span className="inline-flex items-center gap-1 rounded-full bg-violet-100 px-2.5 py-0.5 text-xs font-semibold text-violet-700 dark:bg-violet-900/60 dark:text-violet-200">
              <HelpCircle className="h-3.5 w-3.5" /> Le directeur demande
            </span>
          </div>
          {done[c.key] ? (
            <p className="rounded-lg bg-background/80 px-3 py-2 text-sm motion-safe:animate-in motion-safe:fade-in motion-safe:duration-300">
              <CheckCircle2 className="mr-1.5 inline h-4 w-4 text-emerald-600" />
              {done[c.key]}
            </p>
          ) : (
            <div className="flex flex-wrap gap-2">
              {c.causes.map((x) => (
                <button
                  key={x.code}
                  type="button"
                  disabled={answer.isPending}
                  onClick={() => answer.mutate({ c, cause: x.code })}
                  className="rounded-full border bg-background px-3 py-1 text-sm font-medium transition-colors hover:border-violet-500 hover:bg-violet-600 hover:text-white focus-visible:outline focus-visible:outline-2 focus-visible:outline-violet-500 disabled:opacity-50"
                >
                  {x.label}
                </button>
              ))}
            </div>
          )}
        </section>
      ))}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Lever map + missing ideas
// ---------------------------------------------------------------------------

const STATUS_UI: Record<LeverStatus, { label: string; className: string }> = {
  MISSING: { label: "Manque", className: "bg-violet-100 text-violet-700 dark:bg-violet-900/60 dark:text-violet-200" },
  NO_DATA: { label: "Donnée manquante", className: "bg-amber-100 text-amber-700 dark:bg-amber-900/50 dark:text-amber-200" },
  IN_PROGRESS: { label: "En cours", className: "bg-sky-100 text-sky-700 dark:bg-sky-900/50 dark:text-sky-200" },
  WORKING: { label: "Ça marche", className: "bg-emerald-100 text-emerald-700 dark:bg-emerald-900/50 dark:text-emerald-200" },
  OK: { label: "Pas prioritaire", className: "bg-muted text-muted-foreground" },
};

/** A missing lever becomes a Directeur priority: its steps, and the number the app watches. */
function ideaPayload(idea: MissingIdea): DirectorPriorityInput {
  const p = idea.plan as { title?: string; category?: string; metric?: string };
  return {
    title: p.title ?? idea.title,
    corner: CATEGORY_CORNER[p.category ?? ""] ?? "revenus",
    why: idea.why.slice(0, 300),
    steps: idea.steps,
    watch: metricWatch(p.metric) ?? null,
  };
}

export function LeverMapCard() {
  const queryClient = useQueryClient();
  const [onlyMissing, setOnlyMissing] = useState(false);
  const { data, isLoading } = useQuery({
    queryKey: ["performance", "levers"],
    queryFn: () => analyticsApi.performanceLevers(),
    refetchInterval: 30 * 60_000,
  });
  const [added, setAdded] = useState<Set<string>>(new Set());
  const add = useMutation({
    mutationFn: (idea: MissingIdea) => directorApi.createPriority(ideaPayload(idea)),
    onSuccess: (_r, idea) => {
      setAdded((s) => new Set(s).add(idea.leverId));
      toast.success("Ajoutée aux priorités du Directeur", {
        action: { label: "Ouvrir", onClick: () => window.location.assign("/directeur") },
      });
      void queryClient.invalidateQueries({ queryKey: DIRECTOR_KEY });
    },
    onError: (e: Error) => toast.error(e.message || "Erreur"),
  });

  const groups = useMemo(
    () =>
      (data?.groups ?? []).map((g) => ({
        ...g,
        levers: onlyMissing ? g.levers.filter((l) => l.status === "MISSING" || l.status === "NO_DATA") : g.levers,
      })),
    [data, onlyMissing],
  );

  if (isLoading || !data) return <Skeleton className="h-72" />;

  return (
    <div className="grid gap-4">
      <Card className="shadow-none">
        <CardHeader className="flex flex-row flex-wrap items-end justify-between gap-3 pb-2">
          <div>
            <CardTitle className="text-base">Ce que le directeur vérifie</CardTitle>
            <p className="text-sm text-muted-foreground">
              Les 4 façons de faire grandir l&apos;espace. Pour chacune : ce que disent vos chiffres, et s&apos;il y a une action en cours.
            </p>
          </div>
          <div className="inline-flex rounded-lg bg-muted p-1 text-sm" role="group" aria-label="Filtre des leviers">
            {[false, true].map((v) => (
              <button
                key={String(v)}
                type="button"
                aria-pressed={onlyMissing === v}
                onClick={() => setOnlyMissing(v)}
                className={cn(
                  "rounded-md px-3 py-1 font-medium transition-all duration-200",
                  onlyMissing === v ? "bg-background text-foreground shadow-sm" : "text-muted-foreground hover:text-foreground",
                )}
              >
                {v ? `Ce qui manque (${data.counts.MISSING + data.counts.NO_DATA})` : "Tout"}
              </button>
            ))}
          </div>
        </CardHeader>
        <CardContent className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
          {groups.map((g) => (
            <div key={g.group} className="grid content-start gap-2 rounded-xl bg-muted/50 p-3">
              <h3 className="text-sm font-semibold">{g.label}</h3>
              {g.levers.length ? (
                g.levers.map((l, i) => (
                  <div
                    key={l.id}
                    style={{ animationDelay: `${i * 40}ms` }}
                    className={cn(
                      "grid gap-1 rounded-lg border bg-background px-3 py-2 transition-[border-color,transform] duration-200 hover:-translate-y-px motion-safe:animate-in motion-safe:fade-in motion-safe:slide-in-from-bottom-1 motion-safe:duration-300 motion-safe:fill-mode-both",
                      l.status === "MISSING" && "border-violet-400",
                    )}
                  >
                    <div className="flex items-start justify-between gap-2 text-sm font-medium">
                      <span>{l.title}</span>
                      <span className={cn("shrink-0 rounded-full px-2 py-0.5 text-xs font-semibold", STATUS_UI[l.status].className)}>
                        {STATUS_UI[l.status].label}
                      </span>
                    </div>
                    <p className="text-xs text-muted-foreground">{l.signal}</p>
                    {l.note && l.status !== "OK" ? (
                      <p className="text-xs">
                        {l.status === "NO_DATA" ? "⚠ " : "→ "}
                        {l.note}
                      </p>
                    ) : null}
                  </div>
                ))
              ) : (
                <p className="text-xs text-muted-foreground">Rien ne manque ici.</p>
              )}
            </div>
          ))}
        </CardContent>
      </Card>

      <Card className="shadow-none">
        <CardHeader className="pb-2">
          <CardTitle className="flex items-center gap-2 text-base">
            <Lightbulb className="h-4 w-4 text-violet-600" /> Idées manquantes
          </CardTitle>
          <p className="text-sm text-muted-foreground">
            Ce que vos chiffres conseillent et que personne ne fait encore. Le plus gros gain estimé d&apos;abord.
          </p>
        </CardHeader>
        <CardContent>
          {data.missing.length ? (
            <div className="grid gap-3 lg:grid-cols-3">
              {data.missing.map((idea, i) => {
                const isAdded = added.has(idea.leverId);
                return (
                  <article
                    key={idea.leverId}
                    style={{ animationDelay: `${i * 50}ms` }}
                    className="grid content-start gap-2.5 rounded-xl border p-4 motion-safe:animate-in motion-safe:fade-in motion-safe:slide-in-from-bottom-1 motion-safe:duration-300 motion-safe:fill-mode-both"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="rounded-full bg-violet-100 px-2 py-0.5 text-xs font-semibold text-violet-700 dark:bg-violet-900/60 dark:text-violet-200">
                        {data.groups.find((g) => g.group === idea.group)?.label}
                      </span>
                      {idea.gain > 0 ? <span className="text-sm font-bold text-emerald-600">≈ +{fmt(idea.gain)} DT/mois</span> : null}
                    </div>
                    <b className="leading-snug">{idea.title}</b>
                    <p className="rounded-lg bg-muted/60 px-3 py-2 text-xs">{idea.why}</p>
                    <ol className="list-decimal space-y-0.5 pl-5 text-sm">
                      {idea.steps.map((s) => (
                        <li key={s}>{s}</li>
                      ))}
                    </ol>
                    <div>
                      <Button
                        size="sm"
                        variant={isAdded ? "outline" : "default"}
                        disabled={isAdded || add.isPending}
                        onClick={() => add.mutate(idea)}
                        className={cn("gap-1.5 transition-colors", isAdded && "border-emerald-500 text-emerald-700")}
                      >
                        {isAdded ? <CheckCircle2 className="h-4 w-4" /> : <Plus className="h-4 w-4" />}
                        {isAdded ? "Ajoutée au plan" : "Ajouter au plan"}
                      </Button>
                    </div>
                  </article>
                );
              })}
            </div>
          ) : (
            <p className="flex items-center gap-2 text-sm text-emerald-700">
              <CheckCircle2 className="h-4 w-4" /> Chaque levier fort a une action en cours.
            </p>
          )}
          <details className="group mt-4 text-sm">
            <summary className="cursor-pointer font-medium text-indigo-600">Comment le directeur trouve une idée manquante</summary>
            <ol className="mt-2 grid gap-2 text-muted-foreground motion-safe:group-open:animate-in motion-safe:group-open:fade-in sm:grid-cols-2 xl:grid-cols-4">
              <li><b className="text-foreground">1. Découper le chiffre d&apos;affaires</b> : nouveaux, habitués, ticket moyen, abonnements, café. Chaque moteur a son prévu.</li>
              <li><b className="text-foreground">2. Trouver le moteur qui bouge</b> : l&apos;écart en DT contre le prévu. Le plus gros passe en premier.</li>
              <li><b className="text-foreground">3. Vérifier les leviers</b> : un levier fort sans action en cours = idée manquante.</li>
              <li><b className="text-foreground">4. Expliquer les hausses</b> : une hausse sans action → il te demande ce que tu as fait, puis le mesure.</li>
            </ol>
            <p className="mt-2 text-xs text-muted-foreground">
              Les mêmes chiffres partent au <Link href="/directeur" className="-my-3 inline-block py-3 underline">Directeur</Link> à chaque « Exporter pour Claude ».
              Une idée ajoutée ici devient une de ses priorités, avec son chiffre suivi.
            </p>
          </details>
        </CardContent>
      </Card>
    </div>
  );
}

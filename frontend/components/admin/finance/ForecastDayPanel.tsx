"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { format } from "date-fns";
import { fr } from "date-fns/locale";
import { ArrowRight, Loader2, Pencil, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";
import { analyticsApi } from "@/lib/api/resources";
import { invalidateCalendar } from "@/lib/finance-queries";
import type { DayLabel, ForecastDay, MonthForecast } from "@/lib/types";
import { DAY_LABELS, effectText, labelText, labelUi, labelsOf } from "./day-labels";
import { dayResult } from "./forecast-words";
import { Pill, money, n0 } from "./finance-ui";

const at = (key: string) => new Date(`${key}T12:00:00`);
const say = (key: string, f = "EEEE d MMMM") => format(at(key), f, { locale: fr });

/** Everything about one day of the forecast, and its labels. */
export function ForecastDayPanel({ f, dayKey, toExplain, onClose }: { f: MonthForecast; dayKey: string | null; toExplain: boolean; onClose: () => void }) {
  // The day stays drawn while the panel closes
  const [shown, setShown] = useState(dayKey);
  useEffect(() => {
    if (dayKey) setShown(dayKey);
  }, [dayKey]);
  const d = f.days.find((x) => x.key === shown);
  return (
    <Dialog open={dayKey != null && !!d} onOpenChange={(o) => !o && onClose()}>
      <DialogContent phoneSheet className="fin max-h-[92vh] overflow-y-auto sm:max-w-2xl">{d ? <Day key={d.key} f={f} d={d} toExplain={toExplain} /> : null}</DialogContent>
    </Dialog>
  );
}

function Day({ f, d, toExplain }: { f: MonthForecast; d: ForecastDay; toExplain: boolean }) {
  const today = format(new Date(), "yyyy-MM-dd");
  const isToday = d.key === today;
  const isFuture = d.key > today;
  const labels = labelsOf(f.labels, d.key);
  const r = dayResult(d);
  return (
    <>
      <DialogHeader className="pr-8 text-left">
        <DialogTitle className="text-xl first-letter:uppercase">{say(d.key)}</DialogTitle>
        <DialogDescription>{isToday ? "Aujourd’hui, la journée n’est pas finie." : isFuture ? "Un jour à venir." : "Journée finie."} Passes et café seulement.</DialogDescription>
      </DialogHeader>

      <div className="grid grid-cols-2 gap-2.5">
        <div className="rounded-xl bg-violet-50 p-3.5 dark:bg-violet-950/40">
          <div className="text-sm text-muted-foreground">Prévu</div>
          <div className="text-2xl font-bold tabular-nums text-violet-700 dark:text-violet-300">{money(d.expected)}</div>
          <div className="text-sm text-muted-foreground">{n0(d.visitsExpected)} personnes</div>
        </div>
        <div className="rounded-xl bg-muted/60 p-3.5">
          <div className="text-sm text-muted-foreground">{isToday ? "Réel pour l’instant" : "Réel"}</div>
          <div className="text-2xl font-bold tabular-nums">{d.actual != null ? money(d.actual) : "—"}</div>
          <div className="text-sm text-muted-foreground">{d.visits != null ? `${n0(d.visits)} personnes` : "pas encore"}</div>
        </div>
        {r ? (
          <div className="col-span-2">
            <Pill tone={r.tone}>
              <span aria-hidden>{r.sign}</span> {r.text}
            </Pill>
          </div>
        ) : null}
      </div>

      <section className="space-y-1">
        <h3 className="font-semibold">Pourquoi ce prévu ?</h3>
        <p className="text-[15px]">{whyExpected(d)}</p>
        {d.withLabel != null ? (
          <p className="rounded-lg bg-amber-50 px-3 py-2 text-[15px] text-amber-950 dark:bg-amber-950/40 dark:text-amber-200">
            Avec ce jour spécial, plutôt <b>{money(d.withLabel)}</b>. Le prévu fixé le 1er ne bouge pas.
          </p>
        ) : null}
      </section>

      <WhatCameIn f={f} dayKey={d.key} />

      <Labels f={f} dayKey={d.key} labels={labels} toExplain={toExplain && !labels.length} />

      {!isFuture ? (
        <Button asChild variant="outline" className="min-h-11 w-full">
          <Link href={`/finance?tab=jour&date=${d.key}`}>
            Voir ce jour heure par heure <ArrowRight className="ml-1.5 h-4 w-4" />
          </Link>
        </Button>
      ) : null}
    </>
  );
}

function whyExpected(d: ForecastDay) {
  const wd = say(d.key, "EEEE");
  const normal = `Un ${wd} normal fait ${money(d.usual)}.`;
  if (!d.period) return normal;
  if (d.period.type === "closed") return `${normal} Ce jour était marqué « Fermé » : on n’attend rien.`;
  if (!d.period.known) return `${normal} « ${d.period.label} » n’a pas encore été mesuré : le jour compte comme un jour normal.`;
  const diff = d.expected - d.usual;
  if (Math.abs(diff) < 1) return `${normal} « ${d.period.label} » ne change presque rien.`;
  return `${normal} « ${d.period.label} » ${diff > 0 ? "ajoute" : "enlève"} ${money(Math.abs(diff))} : la moitié de l’effet déjà vu, par prudence.`;
}

function WhatCameIn({ f, dayKey }: { f: MonthForecast; dayKey: string }) {
  const s = f.sources.days.find((x) => x.key === dayKey);
  if (!s?.actual) return null;
  const actual = s.actual;
  const passes = f.sources.list.filter((x) => x.kind === "tarif" && (actual[x.key] ?? 0) > 0);
  const rows = [
    { label: "Passes", value: passes.reduce((a, x) => a + actual[x.key], 0), hint: passes.map((x) => `${x.label} ${n0(actual[x.key])}`).join(" · ") },
    { label: "Café et produits", value: actual.cafe ?? 0 },
    { label: "Abonnements payés ce jour", value: actual.abos ?? 0, hint: actual.abos ? "jugés sur le mois, pas dans le réel du jour" : "" },
    { label: "Événements", value: actual.events ?? 0 },
  ].filter((r) => r.value > 0);
  return (
    <section>
      <h3 className="font-semibold">Ce qui est rentré</h3>
      {rows.length ? (
        <ul className="divide-y text-[15px]">
          {rows.map((r) => (
            <li key={r.label} className="flex items-baseline justify-between gap-3 py-1.5">
              <span className="min-w-0">
                {r.label}
                {r.hint ? <span className="block text-[13px] text-muted-foreground">{r.hint}</span> : null}
              </span>
              <b className="whitespace-nowrap tabular-nums">{money(r.value)}</b>
            </li>
          ))}
        </ul>
      ) : (
        <p className="text-[15px] text-muted-foreground">Rien ce jour-là.</p>
      )}
    </section>
  );
}

function Labels({ f, dayKey, labels, toExplain }: { f: MonthForecast; dayKey: string; labels: DayLabel[]; toExplain: boolean }) {
  const qc = useQueryClient();
  const [editing, setEditing] = useState<DayLabel | null>(null);
  const [removing, setRemoving] = useState<string | null>(null);
  const [until, setUntil] = useState("");
  const [text, setText] = useState("");
  const [needText, setNeedText] = useState(false);

  const edit = (l: DayLabel | null) => {
    setEditing(l);
    setRemoving(null);
    setNeedText(false);
    setUntil(l && l.end > dayKey ? l.end : "");
    setText(l && l.title.toLowerCase() !== l.label.toLowerCase() ? l.title : "");
  };
  const done = (message: string) => {
    toast.success(message);
    invalidateCalendar(qc);
    edit(null);
  };
  const save = useMutation({
    mutationFn: (code: string) =>
      analyticsApi.saveDayLabel({
        day: dayKey,
        code,
        // Emptying the end date of a period ends it on this day
        until: until || (editing && editing.end > dayKey ? dayKey : null),
        text: text.trim() || null,
        id: editing?.id ?? null,
      }),
    onSuccess: () => done("Étiquette enregistrée"),
    onError: (e: Error) => toast.error(e.message || "Pas enregistré, réessayez"),
  });
  const remove = useMutation({
    mutationFn: (id: string) => analyticsApi.removeDayLabel(id),
    onSuccess: () => done("Étiquette supprimée"),
    onError: (e: Error) => toast.error(e.message || "Pas supprimé, réessayez"),
  });
  const busy = save.isPending || remove.isPending;
  const pick = (code: string) => {
    if (code === "OTHER" && !text.trim()) {
      setNeedText(true);
      document.getElementById("label-text")?.focus();
      return;
    }
    save.mutate(code);
  };
  const span = (l: DayLabel) => `du ${say(l.start, "d MMM")} au ${say(l.end, "d MMM")} (${l.days} jours)`;

  return (
    <section className="space-y-3 rounded-xl border p-3.5">
      <div>
        <h3 className="font-semibold">{toExplain ? "Ce jour sort de l’ordinaire. Pourquoi ?" : "Étiquette du jour"}</h3>
        <p className="text-sm text-muted-foreground">
          {f.period.isFuture
            ? `Le prévu de ${f.period.label} n’est pas encore fixé : il tient compte de l’étiquette.`
            : "Elle explique le jour et sert aux prochains mois. Le prévu fixé le 1er ne change pas."}
        </p>
      </div>

      {labels.map((l) => {
        const Icon = labelUi(l).icon;
        return (
          <div key={l.id} className={cn("space-y-2 rounded-lg bg-muted/60 p-3 transition-shadow duration-200 animate-in fade-in-0", editing?.id === l.id && "ring-2 ring-indigo-600")}>
            <div className="flex flex-wrap items-center gap-2">
              <Icon className="h-5 w-5 shrink-0 text-indigo-600 dark:text-indigo-300" aria-hidden />
              <div className="min-w-0 flex-[1_1_160px]">
                <div className="font-semibold">{labelText(l)}</div>
                <div className="text-[13px] text-muted-foreground">
                  {l.days > 1 ? `${span(l)} · ` : ""}
                  {l.code === "TO_CHECK" ? "choisissez Révisions ou Vacances" : effectText(l)}
                </div>
              </div>
              <Button size="sm" variant="outline" className="min-h-10" disabled={busy} onClick={() => edit(editing?.id === l.id ? null : l)}>
                <Pencil className="mr-1 h-4 w-4" /> {editing?.id === l.id ? "Annuler" : "Modifier"}
              </Button>
              <Button
                size="sm"
                variant="outline"
                aria-label={`Supprimer ${labelText(l)}`}
                className="min-h-10 text-rose-700 dark:text-rose-400"
                disabled={busy}
                onClick={() => {
                  if (l.days > 1) {
                    edit(null);
                    setRemoving(l.id);
                  } else remove.mutate(l.id);
                }}
              >
                <Trash2 className="h-4 w-4" />
              </Button>
            </div>
            {removing === l.id ? (
              <div className="flex flex-wrap items-center gap-2 text-sm animate-in fade-in-0 slide-in-from-top-1">
                <span className="flex-[1_1_200px]">Cette étiquette couvre plusieurs jours, {span(l)}. La supprimer l’enlève de tous ces jours.</span>
                <Button size="sm" variant="destructive" className="min-h-10" disabled={busy} onClick={() => remove.mutate(l.id)}>
                  Supprimer les {l.days} jours
                </Button>
                <Button size="sm" variant="ghost" className="min-h-10" onClick={() => setRemoving(null)}>
                  Garder
                </Button>
              </div>
            ) : null}
            {editing?.id === l.id && l.days > 1 ? <p className="text-sm">Le changement vaut pour toute la période.</p> : null}
          </div>
        );
      })}

      <div className="space-y-2.5">
        <div className="text-sm font-medium">{editing ? "Changer en" : labels.length ? "Ajouter une autre étiquette" : "Touchez pour enregistrer"}</div>
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
          {DAY_LABELS.map((x) => {
            const on = editing ? editing.code === x.code : labels.some((l) => l.code === x.code);
            return (
              <button
                key={x.code}
                type="button"
                aria-pressed={on}
                disabled={busy}
                onClick={() => pick(x.code)}
                className={cn(
                  "fin-free flex min-h-14 min-w-0 items-center gap-2.5 rounded-xl border px-3 text-[15px] font-medium leading-tight sm:min-h-[72px] sm:flex-col sm:justify-center sm:gap-1 sm:px-1 sm:text-sm transition-colors duration-200 disabled:opacity-50",
                  on ? "border-indigo-600 bg-indigo-50 text-indigo-800 dark:border-indigo-400 dark:bg-indigo-950/60 dark:text-indigo-200" : "bg-card hover:border-indigo-400 hover:bg-indigo-50/60 dark:hover:bg-indigo-950/40",
                )}
              >
                {save.isPending && save.variables === x.code ? <Loader2 className="h-5 w-5 shrink-0 animate-spin" /> : <x.icon className="h-5 w-5 shrink-0" aria-hidden />}
                {x.label}
              </button>
            );
          })}
        </div>
        <div className="grid grid-cols-2 gap-2">
          <label className="min-w-0 space-y-1 text-sm">
            <span className="text-muted-foreground">Jusqu’au (facultatif)</span>
            <Input type="date" min={dayKey} value={until} onChange={(e) => setUntil(e.target.value)} />
          </label>
          <label className="min-w-0 space-y-1 text-sm">
            <span className={cn("text-muted-foreground transition-colors duration-200", needText && !text && "font-semibold text-rose-700 dark:text-rose-400")}>
              {needText && !text ? "Écrivez un mot, puis « Autre »" : "Nom (facultatif)"}
            </span>
            <Input id="label-text" maxLength={60} value={text} placeholder="ex. coupure d’eau" onChange={(e) => setText(e.target.value)} />
          </label>
        </div>
        <p className="text-[13px] text-muted-foreground">
          {editing ? "Changez la date ou le nom, puis touchez l’étiquette voulue." : "Pour plusieurs jours ou un nom : remplissez d’abord, puis touchez l’étiquette."}
        </p>
      </div>
    </section>
  );
}

"use client";

import { useState } from "react";
import Link from "next/link";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { cn } from "@/lib/utils";
import { moneyCheckApi } from "@/lib/api/resources";
import { CATEGORY_CORNER, DIRECTOR_KEY, directorApi, metricWatch } from "@/lib/api/director";
import { managerApi, type MoneyIdea } from "@/lib/api/manager";
import { MoneyTab } from "./MoneyTab";
import { QUESTIONS_KEY, QuestionsTab } from "./MoneyQuestions";
import { MONEY_CHECK_KEY, MoneyCheckTab } from "./MoneyCheckTab";

/**
 * Finance › Argent: how much to keep, how much can be invested (caisse + coffre + banque
 * − charges − réserve), and the few answers that make the calculation right.
 */
export function FinanceMoneyTab({ onGoTab }: { onGoTab?: (tab: string) => void } = {}) {
  const qc = useQueryClient();
  const [view, setView] = useState<"calcul" | "controle" | "questions">("calcul");
  const questions = useQuery({ queryKey: QUESTIONS_KEY, queryFn: managerApi.questions });
  const toAsk = questions.data?.toAsk ?? 0;
  // Finished months where money left without a record
  const check = useQuery({ queryKey: MONEY_CHECK_KEY, queryFn: () => moneyCheckApi.months(6) });
  const toCheck = (check.data?.months ?? []).filter((m) => m.checkable && !m.running && m.gap > 0.5).length;

  // An investment idea becomes a Directeur priority: the app watches its number (goal: pay back its cost)
  const start = useMutation({
    mutationFn: (idea: MoneyIdea) =>
      directorApi.createPriority({
        title: idea.title,
        corner: CATEGORY_CORNER[idea.draft?.category ?? ""] ?? "revenus",
        why: `${idea.why} · Coût ${Math.round(idea.cost)} DT à récupérer`.slice(0, 300),
        steps: [idea.test],
        watch: metricWatch(idea.draft?.metric ?? "revenuePerDay", idea.draft) ?? { eye: "money.day", params: { part: "total" } },
      }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: DIRECTOR_KEY });
      toast.success("Test lancé : suivez-le dans le Directeur", {
        action: { label: "Ouvrir", onClick: () => window.location.assign("/directeur") },
      });
    },
    onError: (e: Error) => toast.error(e.message),
  });

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex rounded-xl bg-muted p-1 text-sm max-sm:w-full" role="tablist" aria-label="Argent disponible">
          {(
            [
              ["calcul", "Garder ou investir"],
              ["controle", "Vérifier le mois"],
              ["questions", "À répondre"],
            ] as const
          ).map(([k, label]) => (
            <button
              key={k}
              type="button"
              role="tab"
              aria-selected={view === k}
              onClick={() => setView(k)}
              className={cn(
                "inline-flex min-h-10 items-center justify-center gap-1.5 rounded-lg px-2 font-semibold leading-tight max-sm:flex-1 sm:px-3.5 transition-[background-color,color,box-shadow] duration-200",
                view === k ? "bg-background text-foreground shadow-sm" : "text-muted-foreground hover:text-foreground",
              )}
            >
              {label}
              {k === "questions" && toAsk ? (
                <span className="grid h-5 min-w-5 place-items-center rounded-full bg-primary px-1.5 text-xs text-primary-foreground">{toAsk}</span>
              ) : null}
              {k === "controle" && toCheck ? (
                <span className="grid h-5 min-w-5 place-items-center rounded-full bg-orange-500 px-1.5 text-xs text-white">{toCheck}</span>
              ) : null}
            </button>
          ))}
        </div>
        <Link href="/directeur" className="inline-flex min-h-11 items-center text-sm font-medium text-indigo-700 hover:underline dark:text-indigo-300">
          Que faire de cet argent ? Directeur →
        </Link>
      </div>
      <div key={view} className="animate-in fade-in-0 slide-in-from-bottom-1 duration-300 motion-reduce:animate-none">
        {view === "calcul" ? (
          <MoneyTab onAnswer={() => setView("questions")} onStartTest={(idea) => start.mutate(idea)} onGoTab={onGoTab} />
        ) : view === "controle" ? (
          <MoneyCheckTab onGoTab={onGoTab} />
        ) : (
          <QuestionsTab onShowMoney={() => setView("calcul")} />
        )}
      </div>
    </div>
  );
}

"use client";

import { useState } from "react";
import Link from "next/link";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowLeft } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { moneyCheckApi } from "@/lib/api/resources";
import { CATEGORY_CORNER, DIRECTOR_KEY, directorApi, metricWatch } from "@/lib/api/director";
import { managerApi, type MoneyIdea } from "@/lib/api/manager";
import { Fold, plural } from "./finance-ui";
import { MoneyTab } from "./MoneyTab";
import { QUESTIONS_KEY, QuestionsTab } from "./MoneyQuestions";
import { MONEY_CHECK_KEY, MoneyCheckTab } from "./MoneyCheckTab";

/**
 * Finance › Disponible: how much can be used (caisse + coffre + banque − charges − réserve).
 * The questions open one by one; checking a month and the ideas are folded below.
 */
export function FinanceMoneyTab({ onGoTab }: { onGoTab?: (tab: string) => void } = {}) {
  const qc = useQueryClient();
  const [view, setView] = useState<"calcul" | "questions">("calcul");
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

  if (view === "questions") {
    return (
      <div className="space-y-4 duration-300 animate-in fade-in-0">
        <Button variant="ghost" className="-ml-2 gap-1.5" onClick={() => setView("calcul")}>
          <ArrowLeft className="h-4 w-4" />
          Argent disponible
        </Button>
        <QuestionsTab onShowMoney={() => setView("calcul")} />
      </div>
    );
  }

  return (
    <div className="space-y-4 duration-300 animate-in fade-in-0">
      <MoneyTab toAsk={toAsk} onAnswer={() => setView("questions")} onStartTest={(idea) => start.mutate(idea)} onGoTab={onGoTab}>
        <Fold title="Vérifier le mois" hint={toCheck ? `${plural(toCheck, "mois", "mois")} avec de l’argent sorti sans trace` : "où est passé l’argent, mois par mois"}>
          <MoneyCheckTab onGoTab={onGoTab} />
        </Fold>
      </MoneyTab>
      <div className="flex flex-wrap gap-x-6">
        <button type="button" onClick={() => setView("questions")} className="inline-flex min-h-11 items-center text-sm font-medium text-primary hover:underline">
          Voir ou changer mes réponses
        </button>
        <Link href="/directeur" className="inline-flex min-h-11 items-center text-sm font-medium text-primary hover:underline">
          Que faire de cet argent ? Directeur →
        </Link>
      </div>
    </div>
  );
}

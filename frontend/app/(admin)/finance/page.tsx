"use client";

import { Suspense, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { format } from "date-fns";
import { cn } from "@/lib/utils";
import { FinanceNav, MONTH_TABS, MonthPicker, isFinanceTab, type FinanceTab } from "@/components/admin/finance/FinanceNav";
import { FinanceOverview } from "@/components/admin/finance/FinanceOverview";
import { ForecastBlock } from "@/components/admin/finance/FinanceForecast";
import { FinanceYearTab } from "@/components/admin/finance/FinanceYearTab";
import { FinanceCaisseTab } from "@/components/admin/finance/FinanceCaisseTab";
import { FinanceExpensesTab } from "@/components/admin/finance/FinanceExpensesTab";
import { FinanceCoffreTab } from "@/components/admin/finance/FinanceCoffreTab";
import { FinanceMoneyTab } from "@/components/admin/finance/FinanceMoneyTab";
import { FinanceDayAnalysis } from "@/components/admin/finance/FinanceDayAnalysis";
import { FinanceMonthReview } from "@/components/admin/finance/FinanceMonthReview";
import { FinanceTraffic } from "@/components/admin/finance/FinanceTraffic";
import { FinanceCafeTab } from "@/components/admin/finance/FinanceCafeTab";
import { FinanceClients } from "@/components/admin/finance/FinanceClients";

export default function FinancePage() {
  return (
    <Suspense fallback={<div className="text-muted-foreground">Chargement…</div>}>
      <FinanceInner />
    </Suspense>
  );
}

function FinanceInner() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const tabParam = searchParams.get("tab");
  const tab: FinanceTab = isFinanceTab(tabParam) ? tabParam : "apercu";
  const setTab = (next: string, query = "") => {
    router.replace(next === "apercu" && !query ? "/finance" : `/finance?tab=${next}${query}`, { scroll: false });
  };
  const [monthKey, setMonthKey] = useState(format(new Date(), "yyyy-MM"));
  const year = Number(monthKey.slice(0, 4));
  const month = Number(monthKey.slice(5, 7));

  return (
    <div className="fin space-y-4 sm:space-y-5">
      <div className={cn("flex min-h-12 flex-wrap items-center justify-between gap-3", MONTH_TABS.includes(tab) ? "max-sm:min-h-11" : "max-sm:hidden")}>
        <h1 className="text-2xl font-bold tracking-tight">Finance</h1>
        {MONTH_TABS.includes(tab) ? (
          <div className="duration-300 animate-in fade-in-0">
            <MonthPicker value={monthKey} onChange={setMonthKey} />
          </div>
        ) : null}
      </div>

      <FinanceNav tab={tab} onTab={(t) => setTab(t)} />

      <div key={tab} className="duration-300 animate-in fade-in-0">
        {tab === "apercu" ? <FinanceOverview monthKey={monthKey} onGoTab={(t) => setTab(t)} /> : null}
        {tab === "prevision" ? <ForecastBlock year={year} month={month} /> : null}
        {tab === "annee" ? <FinanceYearTab onMonth={(key, future) => { setMonthKey(key); setTab(future ? "prevision" : "mois"); }} /> : null}
        {tab === "caisse" ? <FinanceCaisseTab initialDate={searchParams.get("date")} /> : null}
        {tab === "depenses" ? <FinanceExpensesTab monthKey={monthKey} /> : null}
        {tab === "coffre" ? <FinanceCoffreTab /> : null}
        {tab === "argent" ? <FinanceMoneyTab onGoTab={(t) => setTab(t)} /> : null}
        {tab === "jour" ? <FinanceDayAnalysis /> : null}
        {tab === "mois" ? <FinanceMonthReview year={year} month={month} onOpenDay={(date) => setTab("caisse", `&date=${date}`)} onGoTab={(t) => setTab(t)} /> : null}
        {tab === "frequentation" ? <FinanceTraffic onDay={() => setTab("jour")} /> : null}
        {tab === "cafe" ? <FinanceCafeTab monthKey={monthKey} /> : null}
        {tab === "nouveaux" ? <FinanceClients /> : null}
      </div>
    </div>
  );
}

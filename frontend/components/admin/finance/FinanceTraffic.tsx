"use client";

import { Button } from "@/components/ui/button";
import { FinanceRegulars } from "./FinanceRegulars";
import { FinanceTopPoints } from "./FinanceTopPoints";
import { FinanceWeeklyTraffic } from "./FinanceWeeklyTraffic";
import { Fold } from "./finance-ui";

/** Finance › Analyse › Affluence: when the space is full, when it is empty. */
export function FinanceTraffic({ onDay }: { onDay: () => void }) {
  return (
    <div className="space-y-4">
      <FinanceWeeklyTraffic action={<Button variant="outline" className="min-h-10 max-sm:w-full" onClick={onDay}>Analyser un jour précis</Button>} />
      <Fold title="Les membres les plus réguliers" hint="qui vient le plus, et quand">
        <FinanceRegulars />
      </Fold>
      <Fold title="Points fidélité" hint="les 10 premiers">
        <FinanceTopPoints />
      </Fold>
    </div>
  );
}

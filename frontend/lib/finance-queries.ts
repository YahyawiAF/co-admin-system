import type { QueryClient } from "@tanstack/react-query";

/** Refresh every view that shows caisse, coffre or expense money. */
export function invalidateMoney(queryClient: QueryClient) {
  for (const key of [
    "caisse-summary",
    "caisse-month",
    "coffre",
    "expenses",
    "expenses-day",
    "expenses-month",
    "expenses-due",
    "expense-suggestions",
    "analytics-finance-days",
    "analytics-finance-year",
    "performance",
    "money-check",
    "school-year",
  ]) {
    void queryClient.invalidateQueries({ queryKey: [key] });
  }
}

/** A label or a calendar entry changed: refresh every view that shows a day or the forecast. */
export function invalidateCalendar(queryClient: QueryClient) {
  for (const key of ["performance", "unusual-days", "school-year", "cafe", "advisor"]) {
    void queryClient.invalidateQueries({ queryKey: [key] });
  }
}

export const dt = (n: number | null | undefined, digits = 1) =>
  n == null
    ? "—"
    : `${n.toLocaleString("fr-FR", { minimumFractionDigits: 0, maximumFractionDigits: digits })}\u00a0DT`;

export const EXPENSE_SOURCE_LABEL = {
  CAISSE: "Caisse",
  COFFRE: "Coffre",
  AUTRE: "Banque / autre",
} as const;

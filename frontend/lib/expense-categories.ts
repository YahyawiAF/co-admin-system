import { useQuery } from "@tanstack/react-query";
import { dailyExpensesApi, type ExpenseCategoryDef } from "@/lib/api/resources";

export const EXPENSE_CATEGORIES_KEY = ["expense-categories"] as const;

/** The owner's expense categories, in order (archived included: filter them out of pickers). */
export function useExpenseCategories() {
  return useQuery({
    queryKey: EXPENSE_CATEGORIES_KEY,
    // An older API answers {} here (deploy window): never crash the Journal
    queryFn: () => dailyExpensesApi.categories().then((d) => (Array.isArray(d) ? d : [])),
    staleTime: 5 * 60_000,
  });
}

/** Shown for expenses without a category (« À classer »). */
export const UNCLASSIFIED: Pick<ExpenseCategoryDef, "name" | "emoji" | "color"> = {
  name: "À classer",
  emoji: "❔",
  color: "#f59e0b",
};

export const categoryOf = (cats: ExpenseCategoryDef[], key?: string | null) =>
  cats.find((c) => c.key === key) ?? UNCLASSIFIED;

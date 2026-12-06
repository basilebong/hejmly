import type { Month } from "@hejmly/app-expenses/shared";

export const EXPENSES_KEY = ["expenses"] as const;
export const OVERVIEW_KEY = ["expenses", "overview"] as const;
export const monthKey = (month: Month) => ["expenses", "month", month] as const;

import { localDay } from "@hejmly/app-expenses/shared";
import { useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";

import {
  createExpense,
  deleteExpense,
  fetchMonth,
  fetchOverview,
  importRows,
  setSalary,
  settleAll,
  settleMonth,
  unsettleMonth,
  updateExpense,
} from "@/lib/expenses-api";
import type { ExpensesApi, ExpensesCacheEnv, ImportApi } from "./cache.ts";

const expensesApi: ExpensesApi & ImportApi = {
  fetchOverview,
  fetchMonth,
  createExpense,
  updateExpense,
  deleteExpense,
  setSalary,
  settleMonth,
  unsettleMonth,
  settleAll,
  importRows,
};

const notify = {
  error: (message: string) => {
    toast.error(message);
  },
  info: (message: string) => {
    toast.info(message);
  },
  success: (message: string) => {
    toast.success(message);
  },
};

export const useExpensesCacheEnv = (): ExpensesCacheEnv & { api: ImportApi } => {
  const qc = useQueryClient();
  return {
    qc,
    api: expensesApi,
    online: () => navigator.onLine,
    today: () => localDay(new Date()),
    notify,
  };
};

import {
  check,
  index,
  integer,
  primaryKey,
  sql,
  sqliteTable,
  text,
  uniqueIndex,
} from "@hejmly/core/server/drizzle";
import { users } from "@hejmly/core/server/schema";

export const expensesItems = sqliteTable(
  "expenses_items",
  {
    id: text("id").primaryKey(),
    date: text("date").notNull(),
    month: text("month").notNull(),
    description: text("description").notNull(),
    amount: integer("amount").notNull(),
    paidByUserId: text("paid_by_user_id")
      .notNull()
      .references(() => users.id, { onDelete: "restrict" }),
    split: text("split").notNull(),
    origin: text("origin").notNull(),
    fingerprint: text("fingerprint"),
    createdByUserId: text("created_by_user_id").references(() => users.id, {
      onDelete: "set null",
    }),
    createdAt: integer("created_at", { mode: "timestamp_ms" }).notNull(),
    updatedAt: integer("updated_at", { mode: "timestamp_ms" })
      .$onUpdate(() => new Date())
      .notNull(),
  },
  (t) => [
    index("expenses_items_month_idx").on(t.month, t.date),
    uniqueIndex("expenses_items_fingerprint_idx").on(t.paidByUserId, t.fingerprint),
    check("expenses_items_amount_positive", sql`${t.amount} > 0`),
    check("expenses_items_split_known", sql`${t.split} IN ('equal', 'income')`),
    check(
      "expenses_items_origin_known",
      sql`(${t.origin} = 'manual' AND ${t.fingerprint} IS NULL) OR (${t.origin} = 'import' AND ${t.fingerprint} IS NOT NULL)`,
    ),
    check("expenses_items_month_matches_date", sql`${t.month} = substr(${t.date}, 1, 7)`),
  ],
);

export const expensesSalaries = sqliteTable(
  "expenses_salaries",
  {
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "restrict" }),
    month: text("month").notNull(),
    amount: integer("amount").notNull(),
    updatedAt: integer("updated_at", { mode: "timestamp_ms" }).notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.userId, t.month] }),
    check("expenses_salaries_amount_non_negative", sql`${t.amount} >= 0`),
  ],
);

export const expensesTransfers = sqliteTable(
  "expenses_transfers",
  {
    id: text("id").primaryKey(),
    date: text("date").notNull(),
    fromUserId: text("from_user_id")
      .notNull()
      .references(() => users.id, { onDelete: "restrict" }),
    toUserId: text("to_user_id")
      .notNull()
      .references(() => users.id, { onDelete: "restrict" }),
    amount: integer("amount").notNull(),
    createdByUserId: text("created_by_user_id").references(() => users.id, {
      onDelete: "set null",
    }),
    createdAt: integer("created_at", { mode: "timestamp_ms" }).notNull(),
  },
  (t) => [
    index("expenses_transfers_date_idx").on(t.date),
    check("expenses_transfers_amount_positive", sql`${t.amount} > 0`),
    check("expenses_transfers_distinct", sql`${t.fromUserId} <> ${t.toUserId}`),
  ],
);

export type ExpenseRow = typeof expensesItems.$inferSelect;
export type ExpenseInsert = typeof expensesItems.$inferInsert;
export type SalaryRow = typeof expensesSalaries.$inferSelect;
export type TransferRow = typeof expensesTransfers.$inferSelect;

export const expensesHousehold = sqliteTable(
  "expenses_household",
  {
    slot: integer("slot").primaryKey(),
    firstUserId: text("first_user_id")
      .notNull()
      .references(() => users.id, { onDelete: "restrict" }),
    secondUserId: text("second_user_id")
      .notNull()
      .references(() => users.id, { onDelete: "restrict" }),
    currency: text("currency").notNull(),
    createdAt: integer("created_at", { mode: "timestamp_ms" }).notNull(),
  },
  (t) => [
    check("expenses_household_single_row", sql`${t.slot} = 1`),
    check("expenses_household_ordered_pair", sql`${t.firstUserId} < ${t.secondUserId}`),
  ],
);

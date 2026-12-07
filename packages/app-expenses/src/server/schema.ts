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

export const expensesSettlements = sqliteTable(
  "expenses_settlements",
  {
    month: text("month").primaryKey(),
    settledAt: integer("settled_at", { mode: "timestamp_ms" }).notNull(),
    purgeAt: integer("purge_at", { mode: "timestamp_ms" }).notNull(),
    purgedAt: integer("purged_at", { mode: "timestamp_ms" }),
    settledByUserId: text("settled_by_user_id").references(() => users.id, {
      onDelete: "set null",
    }),
    fromUserId: text("from_user_id").references(() => users.id, { onDelete: "restrict" }),
    toUserId: text("to_user_id").references(() => users.id, { onDelete: "restrict" }),
    amount: integer("amount").notNull(),
    total: integer("total").notNull(),
  },
  (t) => [
    index("expenses_settlements_purge_idx").on(t.purgedAt, t.purgeAt),
    check(
      "expenses_settlements_month_format",
      sql`length(${t.month}) = 7 AND ${t.month} GLOB '[0-9][0-9][0-9][0-9]-[0-1][0-9]' AND substr(${t.month}, 6, 2) BETWEEN '01' AND '12'`,
    ),
    check(
      "expenses_settlements_direction",
      sql`(${t.amount} = 0 AND ${t.fromUserId} IS NULL AND ${t.toUserId} IS NULL) OR (${t.amount} > 0 AND ${t.fromUserId} IS NOT NULL AND ${t.toUserId} IS NOT NULL AND ${t.fromUserId} <> ${t.toUserId})`,
    ),
    check("expenses_settlements_total_non_negative", sql`${t.total} >= 0`),
    check("expenses_settlements_purge_after_settle", sql`${t.purgeAt} > ${t.settledAt}`),
    check(
      "expenses_settlements_purged_after_settle",
      sql`${t.purgedAt} IS NULL OR ${t.purgedAt} >= ${t.settledAt}`,
    ),
  ],
);

export type ExpenseRow = typeof expensesItems.$inferSelect;
export type ExpenseInsert = typeof expensesItems.$inferInsert;
export type SalaryRow = typeof expensesSalaries.$inferSelect;
export type SettlementRow = typeof expensesSettlements.$inferSelect;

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

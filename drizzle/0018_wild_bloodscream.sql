CREATE TABLE `expenses_settlements` (
	`month` text PRIMARY KEY NOT NULL,
	`settled_at` integer NOT NULL,
	`purge_at` integer NOT NULL,
	`purged_at` integer,
	`settled_by_user_id` text,
	`from_user_id` text,
	`to_user_id` text,
	`amount` integer NOT NULL,
	`total` integer NOT NULL,
	FOREIGN KEY (`settled_by_user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE set null,
	FOREIGN KEY (`from_user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE restrict,
	FOREIGN KEY (`to_user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE restrict,
	CONSTRAINT "expenses_settlements_month_format" CHECK(length("expenses_settlements"."month") = 7 AND "expenses_settlements"."month" GLOB '[0-9][0-9][0-9][0-9]-[0-1][0-9]' AND substr("expenses_settlements"."month", 6, 2) BETWEEN '01' AND '12'),
	CONSTRAINT "expenses_settlements_direction" CHECK(("expenses_settlements"."amount" = 0 AND "expenses_settlements"."from_user_id" IS NULL AND "expenses_settlements"."to_user_id" IS NULL) OR ("expenses_settlements"."amount" > 0 AND "expenses_settlements"."from_user_id" IS NOT NULL AND "expenses_settlements"."to_user_id" IS NOT NULL AND "expenses_settlements"."from_user_id" <> "expenses_settlements"."to_user_id")),
	CONSTRAINT "expenses_settlements_total_non_negative" CHECK("expenses_settlements"."total" >= 0),
	CONSTRAINT "expenses_settlements_purge_after_settle" CHECK("expenses_settlements"."purge_at" > "expenses_settlements"."settled_at"),
	CONSTRAINT "expenses_settlements_purged_after_settle" CHECK("expenses_settlements"."purged_at" IS NULL OR "expenses_settlements"."purged_at" >= "expenses_settlements"."settled_at")
);
--> statement-breakpoint
CREATE INDEX `expenses_settlements_purge_idx` ON `expenses_settlements` (`purged_at`,`purge_at`);
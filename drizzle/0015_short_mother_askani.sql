CREATE TABLE `expenses_items` (
	`id` text PRIMARY KEY NOT NULL,
	`date` text NOT NULL,
	`month` text NOT NULL,
	`description` text NOT NULL,
	`amount` integer NOT NULL,
	`paid_by_user_id` text NOT NULL,
	`split` text NOT NULL,
	`origin` text NOT NULL,
	`fingerprint` text,
	`created_by_user_id` text,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`paid_by_user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE restrict,
	FOREIGN KEY (`created_by_user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE set null,
	CONSTRAINT "expenses_items_amount_positive" CHECK("expenses_items"."amount" > 0),
	CONSTRAINT "expenses_items_split_known" CHECK("expenses_items"."split" IN ('equal', 'income')),
	CONSTRAINT "expenses_items_origin_known" CHECK(("expenses_items"."origin" = 'manual' AND "expenses_items"."fingerprint" IS NULL) OR ("expenses_items"."origin" = 'import' AND "expenses_items"."fingerprint" IS NOT NULL)),
	CONSTRAINT "expenses_items_month_matches_date" CHECK("expenses_items"."month" = substr("expenses_items"."date", 1, 7))
);
--> statement-breakpoint
CREATE INDEX `expenses_items_month_idx` ON `expenses_items` (`month`,`date`);--> statement-breakpoint
CREATE UNIQUE INDEX `expenses_items_fingerprint_idx` ON `expenses_items` (`paid_by_user_id`,`fingerprint`);--> statement-breakpoint
CREATE TABLE `expenses_salaries` (
	`user_id` text NOT NULL,
	`month` text NOT NULL,
	`amount` integer NOT NULL,
	`updated_at` integer NOT NULL,
	PRIMARY KEY(`user_id`, `month`),
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE restrict,
	CONSTRAINT "expenses_salaries_amount_non_negative" CHECK("expenses_salaries"."amount" >= 0)
);
--> statement-breakpoint
CREATE TABLE `expenses_transfers` (
	`id` text PRIMARY KEY NOT NULL,
	`date` text NOT NULL,
	`from_user_id` text NOT NULL,
	`to_user_id` text NOT NULL,
	`amount` integer NOT NULL,
	`created_by_user_id` text,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`from_user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE restrict,
	FOREIGN KEY (`to_user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE restrict,
	FOREIGN KEY (`created_by_user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE set null,
	CONSTRAINT "expenses_transfers_amount_positive" CHECK("expenses_transfers"."amount" > 0),
	CONSTRAINT "expenses_transfers_distinct" CHECK("expenses_transfers"."from_user_id" <> "expenses_transfers"."to_user_id")
);
--> statement-breakpoint
CREATE INDEX `expenses_transfers_date_idx` ON `expenses_transfers` (`date`);
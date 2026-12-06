CREATE TABLE `expenses_household` (
	`slot` integer PRIMARY KEY NOT NULL,
	`first_user_id` text NOT NULL,
	`second_user_id` text NOT NULL,
	`currency` text NOT NULL,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`first_user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE restrict,
	FOREIGN KEY (`second_user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE restrict,
	CONSTRAINT "expenses_household_single_row" CHECK("expenses_household"."slot" = 1),
	CONSTRAINT "expenses_household_ordered_pair" CHECK("expenses_household"."first_user_id" < "expenses_household"."second_user_id")
);

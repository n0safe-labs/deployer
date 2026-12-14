CREATE TABLE IF NOT EXISTS `deployed_release` (
    `key` text PRIMARY KEY NOT NULL,
    `release_version` text NOT NULL,
    `services_json` text NOT NULL,
    `updated_at` text NOT NULL
);
--> statement-breakpoint
ALTER TABLE `upgrade_run` ADD `services_json` text;--> statement-breakpoint
ALTER TABLE `upgrade_run` ADD `previous_services_json` text;

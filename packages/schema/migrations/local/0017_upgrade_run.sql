CREATE TABLE IF NOT EXISTS `upgrade_run` (
    `plan_id` text PRIMARY KEY NOT NULL,
    `operation_id` text,
    `status` text DEFAULT 'planned' NOT NULL,
    `current_version` text,
    `target_version` text NOT NULL,
    `image_source` text NOT NULL,
    `images_json` text NOT NULL,
    `detail` text,
    `created_at` text NOT NULL,
    `updated_at` text NOT NULL
);

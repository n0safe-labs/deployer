CREATE TABLE IF NOT EXISTS `canary_upgrade_rollout` (
    `id` text PRIMARY KEY NOT NULL,
    `target_version` text NOT NULL,
    `channel` text NOT NULL,
    `previous_version` text,
    `signed_target_json` text NOT NULL,
    `status` text DEFAULT 'planned' NOT NULL,
    `canary_node_id` text NOT NULL,
    `soak_started_at` text,
    `soak_ends_at` text,
    `preauthorized_rollback_json` text,
    `preflight_json` text NOT NULL,
    `rollout_order_json` text NOT NULL,
    `failure_code` text,
    `failure_reason` text,
    `soak_ms` integer NOT NULL,
    `created_at` text NOT NULL,
    `updated_at` text NOT NULL
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS `canary_upgrade_agent_step` (
    `id` text PRIMARY KEY NOT NULL,
    `rollout_id` text NOT NULL,
    `node_id` text NOT NULL,
    `wave` text NOT NULL,
    `status` text DEFAULT 'pending' NOT NULL,
    `from_version` text,
    `to_version` text NOT NULL,
    `detail` text,
    `created_at` text NOT NULL,
    `updated_at` text NOT NULL
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS `canary_upgrade_event` (
    `id` text PRIMARY KEY NOT NULL,
    `rollout_id` text NOT NULL,
    `seq` integer NOT NULL,
    `at` text NOT NULL,
    `kind` text NOT NULL,
    `detail_json` text
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS `canary_upgrade_signing_key` (
    `kid` text PRIMARY KEY NOT NULL,
    `algorithm` text DEFAULT 'Ed25519' NOT NULL,
    `public_key_jwk_json` text NOT NULL,
    `private_key_pem` text NOT NULL,
    `active` integer DEFAULT 1 NOT NULL,
    `created_at` text NOT NULL
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `canary_upgrade_rollout_updated_at_idx` ON `canary_upgrade_rollout` (`updated_at`);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS `canary_upgrade_agent_step_rollout_node_uidx` ON `canary_upgrade_agent_step` (`rollout_id`, `node_id`);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS `canary_upgrade_event_rollout_seq_uidx` ON `canary_upgrade_event` (`rollout_id`, `seq`);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `canary_upgrade_signing_key_active_idx` ON `canary_upgrade_signing_key` (`active`);

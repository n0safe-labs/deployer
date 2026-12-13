CREATE TABLE IF NOT EXISTS `setup_run` (
    `run_id` text PRIMARY KEY NOT NULL,
    `revision` integer DEFAULT 0 NOT NULL,
    `applied_revision` integer,
    `status` text DEFAULT 'idle' NOT NULL,
    `phase` text,
    `failed_phase` text,
    `operation_id` text,
    `attempt` integer DEFAULT 0 NOT NULL,
    `configuration_json` text,
    `configuration_hash` text,
    `terminal_type` text,
    `terminal_revision` integer,
    `terminal_message` text,
    `gate_opened_at` text,
    `created_at` text NOT NULL,
    `updated_at` text NOT NULL
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS `setup_run_step` (
    `id` text PRIMARY KEY NOT NULL,
    `run_id` text NOT NULL,
    `step_id` text NOT NULL,
    `status` text DEFAULT 'pending' NOT NULL,
    `logs` text,
    `duration_ms` integer,
    `error` text,
    `seq` integer DEFAULT 0 NOT NULL
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS `setup_run_operation` (
    `operation_id` text PRIMARY KEY NOT NULL,
    `run_id` text NOT NULL,
    `revision` integer NOT NULL,
    `attempt` integer DEFAULT 0 NOT NULL,
    `state` text DEFAULT 'started' NOT NULL,
    `error` text,
    `created_at` text NOT NULL,
    `updated_at` text NOT NULL
);

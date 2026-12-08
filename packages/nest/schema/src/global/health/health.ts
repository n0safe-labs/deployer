import {
    pgTable,
    uuid,
    text,
    timestamp,
    boolean,
    integer,
    jsonb,
    index,
} from 'drizzle-orm/pg-core'

import { services } from '@deployer/nest-schema/global/project/deployment'

import { environments } from '../project/environment'

/**
 * Health probe history, written only by the fleet service-health probe runner.
 *
 * identity reads the latest row and the 24h probe ratio for analytics; the BFF reads
 * bounded history/uptime to compose the service Health tab. Neither writes a probe.
 */
export const healthChecks = pgTable(
    'health_checks',
    {
        id: uuid('id').primaryKey().defaultRandom(),
        serviceId: uuid('service_id')
            .notNull()
            .references(() => services.id, { onDelete: 'cascade' }),
        // The environment the latest successful deployment targeted. The fleet
        // runner writes it on every probe; null means the service had no
        // successful deployment (or an older row predates the attribution).
        environmentId: uuid('environment_id').references(
            () => environments.id,
            {
                onDelete: 'set null',
            }
        ),
        // Health check result data
        status: text('status', {
            enum: ['healthy', 'unhealthy', 'unknown', 'starting'],
        }).notNull(),
        message: text('message').notNull(),
        details: jsonb('details'), // Additional details about the check (response times, error codes, etc.)
        responseTime: integer('response_time'), // milliseconds
        // Check configuration used
        checkType: text('check_type', {
            enum: ['http', 'tcp', 'docker', 'command', 'disabled'],
        }).notNull(),
        checkConfig: jsonb('check_config').notNull(), // The configuration used for this check
        // Timing
        checkedAt: timestamp('checked_at', { withTimezone: true }).notNull(),
        createdAt: timestamp('created_at', { withTimezone: true })
            .notNull()
            .defaultNow(),
    },
    (table) => [
        index('health_checks_service_id_idx').on(table.serviceId),
        index('health_checks_checked_at_idx').on(table.checkedAt),
        index('health_checks_status_idx').on(table.status),
        index('health_checks_service_checked_at_idx').on(
            table.serviceId,
            table.checkedAt
        ),
        // Per-environment history and SLO windows read one service/env over a
        // time range; the two-column service index cannot serve that shape.
        index('health_checks_service_environment_checked_idx').on(
            table.serviceId,
            table.environmentId,
            table.checkedAt
        ),
        index('health_checks_environment_checked_idx').on(
            table.environmentId,
            table.checkedAt
        ),
    ]
)

/**
 * Health probe configuration: cadence, timeout, retries and alert switches.
 *
 * The fleet probe runner is the single writer. The BFF reads alert state for the
 * service Health tab; the identity notification dispatcher reads `alertOnFailure`
 * and `alertWebhookUrl` through the existing planner when a probe fails.
 */
export const serviceHealthConfigs = pgTable(
    'service_health_configs',
    {
        id: uuid('id').primaryKey().defaultRandom(),
        serviceId: uuid('service_id')
            .notNull()
            .unique()
            .references(() => services.id, { onDelete: 'cascade' }),
        // Basic configuration
        enabled: boolean('enabled').notNull().default(true),
        checkType: text('check_type', {
            enum: ['http', 'tcp', 'docker', 'command', 'disabled'],
        })
            .notNull()
            .default('http'),
        // Timing configuration
        interval: integer('interval').notNull().default(60), // seconds
        timeout: integer('timeout').notNull().default(30), // seconds
        retries: integer('retries').notNull().default(3),
        startPeriod: integer('start_period').notNull().default(60), // grace period in seconds
        // Type-specific configuration
        config: jsonb('config').notNull(), // Contains http/tcp/docker/command specific config
        // Notification settings
        alertOnFailure: boolean('alert_on_failure').notNull().default(true),
        alertWebhookUrl: text('alert_webhook_url'),
        alertEmail: text('alert_email'),
        // Metadata
        createdAt: timestamp('created_at', { withTimezone: true })
            .notNull()
            .defaultNow(),
        updatedAt: timestamp('updated_at', { withTimezone: true })
            .notNull()
            .defaultNow(),
    },
    (table) => [
        index('service_health_configs_service_id_idx').on(table.serviceId),
    ]
)

// Durable sweep ledger for the fleet service-health probe runner.
export const healthCheckJobs = pgTable('health_check_jobs', {
    id: uuid('id').primaryKey().defaultRandom(),
    name: text('name').notNull().unique(),
    cronExpression: text('cron_expression').notNull(),
    enabled: boolean('enabled').notNull().default(true),
    // Job configuration
    batchSize: integer('batch_size').notNull().default(10), // How many services to check in parallel
    timeout: integer('timeout').notNull().default(300), // Total job timeout in seconds
    // Metadata
    lastRun: timestamp('last_run', { withTimezone: true }),
    nextRun: timestamp('next_run', { withTimezone: true }),
    runCount: integer('run_count').notNull().default(0),
    createdAt: timestamp('created_at', { withTimezone: true })
        .notNull()
        .defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true })
        .notNull()
        .defaultNow(),
})

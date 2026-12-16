import { sql } from 'drizzle-orm'
import {
    boolean,
    index,
    integer,
    jsonb,
    pgEnum,
    pgTable,
    text,
    timestamp,
    uniqueIndex,
    uuid,
} from 'drizzle-orm/pg-core'

import { services } from '../project/deployment'

/**
 * Scheduled one-shot workloads of a service.
 *
 * A schedule is configuration (when, with what, under which overlap policy); a run is
 * the durable record of ONE attempt, written before the container starts so a restart
 * leaves a trace instead of a silently forgotten job.
 *
 * `expression` means a 5-field cron expression for `cron` and a duration (`30s`, `15m`,
 * `6h`, `1d`) for `interval` — the parsing lives in `@deployer/capabilities/schedule`,
 * which refuses an unsupported form by naming the field.
 */
export const serviceScheduleKindEnum = pgEnum('service_schedule_kind', [
    'cron',
    'interval',
])

/** What a due occurrence does while a previous run of the same schedule is still running. */
export const serviceScheduleOverlapEnum = pgEnum('service_schedule_overlap', [
    'skip',
    'allow',
    'replace',
])

export const serviceScheduleRunStatusEnum = pgEnum(
    'service_schedule_run_status',
    ['queued', 'running', 'success', 'failed', 'skipped']
)

export const serviceScheduleRunTriggerEnum = pgEnum(
    'service_schedule_run_trigger',
    ['clock', 'manual', 'webhook']
)

/**
 * One ordered step of a schedule. A single-command schedule stores no steps and is
 * treated as one implicit step by the executor.
 */
export type ScheduleStepDefinition = {
    readonly name: string
    /** Overrides the service's deployed image for this step. */
    readonly image?: string | null
    /** Absent or null runs the image entrypoint. */
    readonly command?: string | null
    readonly env?: Readonly<Record<string, string>> | null
    readonly timeoutSeconds?: number | null
}

/**
 * Where a scheduled one-shot runs. Docker is the default (local container or
 * one-shot Swarm service); Kubernetes and Nomad carry the placement fields the
 * runtime needs to build a real one-shot batch job or refuse with a typed reason.
 */
export type SchedulePlacement =
    | { readonly provider: 'docker' }
    | {
          readonly provider: 'kubernetes'
          readonly clusterId?: string
          readonly namespace?: string
          readonly jobName?: string
      }
    | {
          readonly provider: 'nomad'
          readonly clusterId?: string
          readonly namespace?: string
          readonly datacenter?: string
          readonly jobName?: string
      }

export const DEFAULT_SCHEDULE_PLACEMENT: SchedulePlacement = {
    provider: 'docker',
}

export type ScheduleStepStatus = 'success' | 'failed' | 'skipped'

/** What one step did, recorded on the run so a multi-step failure is explainable. */
export type ScheduleStepResult = {
    readonly name: string
    readonly status: ScheduleStepStatus
    readonly exitCode: number | null
    readonly containerId: string | null
    readonly error: string | null
    readonly attempts: number
    readonly startedAt: string
    readonly finishedAt: string
    readonly durationMs: number
}

export const serviceSchedules = pgTable(
    'service_schedules',
    {
        id: uuid('id').primaryKey().defaultRandom(),
        serviceId: uuid('service_id')
            .notNull()
            .references(() => services.id, { onDelete: 'cascade' }),
        /** Operator-facing name; unique per service, so a schedule is addressable by name. */
        name: text('name').notNull(),
        enabled: boolean('enabled').default(true).notNull(),
        scheduleKind: serviceScheduleKindEnum('schedule_kind').notNull(),
        /** Cron (5 fields) or interval duration; see the table comment. */
        expression: text('expression').notNull(),
        /** IANA zone the cron fields are read in; interval schedules ignore it. */
        timezone: text('timezone').default('UTC').notNull(),
        overlap: serviceScheduleOverlapEnum('overlap')
            .default('skip')
            .notNull(),
        /** The shell command run inside a one-shot container of the service's image. */
        command: text('command'),
        /**
         * Ordered steps, run one after another in fresh containers. Null means the
         * single `command` above is the whole schedule (one implicit step).
         */
        steps: jsonb('steps').$type<ScheduleStepDefinition[]>(),
        /** Additional attempts after a non-zero exit. */
        retries: integer('retries').default(0).notNull(),
        /** Where each one-shot step runs; absent means Docker/Swarm. */
        placement: jsonb('placement')
            .$type<SchedulePlacement>()
            .default(sql`'{"provider":"docker"}'::jsonb`)
            .notNull(),
        /**
         * Clock pauses: set while an operator holds the schedule, cleared on resume.
         * A paused schedule is excluded from the due scan and refuses a manual run.
         */
        pausedAt: timestamp('paused_at', { withTimezone: true }),
        /** Who paused it, plus the optional reason; null when running. */
        pausedBy: text('paused_by'),
        /**
         * What a due occurrence does when the clock missed it by more than its grace
         * window: drop the slot, or run it once now. There is deliberately no `catch_up`.
         */
        missedRunPolicy: text('missed_run_policy')
            .$type<'skip' | 'run_once'>()
            .default('run_once')
            .notNull(),
        /** Delay before a retry, doubled per attempt and capped by the executor. */
        retryBackoffSeconds: integer('retry_backoff_seconds')
            .default(0)
            .notNull(),
        /** Wall clock of ONE attempt; the container is killed when it expires. */
        timeoutSeconds: integer('timeout_seconds').default(600).notNull(),
        /** Lifetime of the whole run (all attempts); a run older than this is dead. */
        ttlSeconds: integer('ttl_seconds').default(3600).notNull(),
        /** Optimistic concurrency for edits from two operators. */
        rowVersion: integer('row_version').default(0).notNull(),
        createdAt: timestamp('created_at')
            .$defaultFn(() => new Date())
            .notNull(),
        updatedAt: timestamp('updated_at')
            .$defaultFn(() => new Date())
            .notNull(),
    },
    (table) => [
        uniqueIndex('service_schedules_service_name_uniq').on(
            table.serviceId,
            table.name
        ),
        index('service_schedules_service_idx').on(table.serviceId),
        // The due scan reads enabled schedules only.
        index('service_schedules_enabled_idx').on(table.enabled),
    ]
)

export const serviceScheduleRuns = pgTable(
    'service_schedule_runs',
    {
        id: uuid('id').primaryKey().defaultRandom(),
        scheduleId: uuid('schedule_id')
            .notNull()
            .references(() => serviceSchedules.id, { onDelete: 'cascade' }),
        status: serviceScheduleRunStatusEnum('status')
            .default('queued')
            .notNull(),
        trigger: serviceScheduleRunTriggerEnum('trigger').notNull(),
        /** The account that asked for a manual run; null for a clock/webhook run. */
        actor: text('actor'),
        /**
         * The occurrence this run consumed, in the schedule's clock terms. Null for a
         * manual/peer run, which is not an occurrence. The partial unique index below
         * makes a slot fire once even when two replicas wake for it.
         */
        scheduledFor: timestamp('scheduled_for', { withTimezone: true }),
        /** The single execution attempt number, 1-based. Backoff/retries stay per step. */
        attempt: integer('attempt').default(1).notNull(),
        startedAt: timestamp('started_at'),
        finishedAt: timestamp('finished_at'),
        /** The container's exit code; null while it runs and when it never started. */
        exitCode: integer('exit_code'),
        containerId: text('container_id'),
        error: text('error'),
        /** Per-step status and exit, in execution order; null for single-step runs. */
        stepResults: jsonb('step_results').$type<ScheduleStepResult[]>(),
        /** The last 2000 characters of captured output, for an inline explanation. */
        logExcerpt: text('log_excerpt'),
        createdAt: timestamp('created_at')
            .$defaultFn(() => new Date())
            .notNull(),
    },
    (table) => [
        // The history page and the overlap probe both read one schedule's recent runs.
        index('service_schedule_runs_schedule_created_idx').on(
            table.scheduleId,
            table.createdAt
        ),
        index('service_schedule_runs_status_idx').on(table.status),
        // A clock occurrence fires once. NULL slots (manual/peer runs) are excluded, so
        // they do not collide with each other or with a later clock slot.
        uniqueIndex('service_schedule_runs_schedule_slot_uidx')
            .on(table.scheduleId, table.scheduledFor)
            .where(sql`${table.scheduledFor} is not null`),
    ]
)

export type ServiceScheduleRow = typeof serviceSchedules.$inferSelect
export type NewServiceScheduleRow = typeof serviceSchedules.$inferInsert
export type ServiceScheduleRunRow = typeof serviceScheduleRuns.$inferSelect
export type NewServiceScheduleRunRow = typeof serviceScheduleRuns.$inferInsert

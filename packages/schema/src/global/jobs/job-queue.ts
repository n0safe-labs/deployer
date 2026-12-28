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

export const jobQueueStatusEnum = pgEnum('job_queue_status', [
    'queued',
    'running',
    'succeeded',
    'failed',
    'cancelled',
    'dead_lettered',
])

export const jobQueueDeadLetterReasonEnum = pgEnum(
    'job_queue_dead_letter_reason',
    [
        'max_attempts_exceeded',
        'non_retryable',
        'expired',
        'manual',
        'poison_payload',
    ]
)

export const jobQueueScheduleKindEnum = pgEnum('job_queue_schedule_kind', [
    'interval',
    'cron',
])

/** Platform-owned durable job queue. Workers claim rows under a lease. */
export const jobQueueJobs = pgTable(
    'job_queue_jobs',
    {
        id: uuid('id').primaryKey().defaultRandom(),
        queue: text('queue').notNull(),
        kind: text('kind').notNull(),
        status: jobQueueStatusEnum('status').notNull().default('queued'),
        idempotencyKey: text('idempotency_key').notNull(),
        payload: jsonb('payload')
            .$type<Record<string, unknown>>()
            .notNull()
            .default({}),
        priority: integer('priority').notNull().default(0),
        attempts: integer('attempts').notNull().default(0),
        maxAttempts: integer('max_attempts').notNull().default(5),
        availableAt: timestamp('available_at', { withTimezone: true })
            .notNull()
            .defaultNow(),
        workerId: text('worker_id'),
        lockToken: text('lock_token'),
        leaseExpiresAt: timestamp('lease_expires_at', { withTimezone: true }),
        lastHeartbeatAt: timestamp('last_heartbeat_at', { withTimezone: true }),
        startedAt: timestamp('started_at', { withTimezone: true }),
        completedAt: timestamp('completed_at', { withTimezone: true }),
        lastError: text('last_error'),
        result: jsonb('result').$type<unknown>(),
        scheduleId: uuid('schedule_id'),
        scheduledFor: timestamp('scheduled_for', { withTimezone: true }),
        metadata: jsonb('metadata').$type<Record<string, unknown>>(),
        createdAt: timestamp('created_at', { withTimezone: true })
            .notNull()
            .defaultNow(),
        updatedAt: timestamp('updated_at', { withTimezone: true })
            .notNull()
            .defaultNow(),
    },
    (table) => [
        uniqueIndex('job_queue_jobs_queue_idempotency_key_uq').on(
            table.queue,
            table.idempotencyKey
        ),
        index('job_queue_jobs_claim_idx').on(
            table.queue,
            table.status,
            table.availableAt,
            table.priority,
            table.createdAt
        ),
        index('job_queue_jobs_lease_idx').on(
            table.status,
            table.leaseExpiresAt
        ),
        index('job_queue_jobs_queue_status_created_idx').on(
            table.queue,
            table.status,
            table.createdAt
        ),
    ]
)

/** Jobs that will not be retried automatically; an operator can replay them. */
export const jobQueueDeadLetters = pgTable(
    'job_queue_dead_letters',
    {
        id: uuid('id').primaryKey().defaultRandom(),
        jobId: uuid('job_id').notNull(),
        queue: text('queue').notNull(),
        kind: text('kind').notNull(),
        payload: jsonb('payload').$type<Record<string, unknown>>().notNull(),
        reason: jobQueueDeadLetterReasonEnum('reason').notNull(),
        attempts: integer('attempts').notNull(),
        maxAttempts: integer('max_attempts').notNull(),
        lastError: text('last_error'),
        movedAt: timestamp('moved_at', { withTimezone: true })
            .notNull()
            .defaultNow(),
        replayCount: integer('replay_count').notNull().default(0),
        lastReplayAt: timestamp('last_replay_at', { withTimezone: true }),
        metadata: jsonb('metadata').$type<Record<string, unknown>>(),
    },
    (table) => [
        index('job_queue_dead_letters_queue_moved_idx').on(
            table.queue,
            table.movedAt
        ),
    ]
)

/** Recurring job definitions materialised into queue rows by the scheduler. */
export const jobQueueSchedules = pgTable(
    'job_queue_schedules',
    {
        id: uuid('id').primaryKey().defaultRandom(),
        queue: text('queue').notNull(),
        name: text('name').notNull(),
        kind: text('kind').notNull(),
        payload: jsonb('payload')
            .$type<Record<string, unknown>>()
            .notNull()
            .default({}),
        scheduleKind: jobQueueScheduleKindEnum('schedule_kind').notNull(),
        expression: text('expression').notNull(),
        timezone: text('timezone').notNull().default('UTC'),
        enabled: boolean('enabled').notNull().default(true),
        nextRunAt: timestamp('next_run_at', { withTimezone: true }).notNull(),
        lastRunAt: timestamp('last_run_at', { withTimezone: true }),
        createdAt: timestamp('created_at', { withTimezone: true })
            .notNull()
            .defaultNow(),
        updatedAt: timestamp('updated_at', { withTimezone: true })
            .notNull()
            .defaultNow(),
    },
    (table) => [
        uniqueIndex('job_queue_schedules_queue_name_uq').on(
            table.queue,
            table.name
        ),
        index('job_queue_schedules_enabled_next_run_idx').on(
            table.enabled,
            table.nextRunAt
        ),
    ]
)

import {
    index,
    integer,
    jsonb,
    pgEnum,
    pgTable,
    text,
    timestamp,
    uuid,
} from 'drizzle-orm/pg-core'

import { services } from '../project/deployment'

import { deployments } from './deployment'

/**
 * C05: the build ATTEMPT ledger — one row per builder run.
 *
 * A deployment row records what the platform decided to deploy; this table
 * records what the builder actually did: which builder ran (and which one was
 * asked for), how it was reached (`local`/`remote`), the source ref it built,
 * the image + digest it produced, and how it ended. A failed attempt names the
 * pipeline stage, the child process exit code when there was one, and a
 * bounded, already-redacted log tail, so "build failed" becomes actionable.
 *
 * `unavailable` is a terminal REFUSAL, not a failure: the toolchain is not
 * installed (or the remote build server is unreachable under a `fail`
 * policy), so nothing was built and no image exists. It is deliberately
 * distinct from `failed` so the screen says "install X" instead of "your
 * Dockerfile is broken".
 */
export const buildAttemptStateEnum = pgEnum('build_attempt_state', [
    'queued',
    'running',
    'succeeded',
    'failed',
    'cancelled',
    'unavailable',
])

export const buildAttempts = pgTable(
    'build_attempts',
    {
        id: uuid('id').primaryKey().defaultRandom(),
        /** The deployment this build served; null for an ad-hoc build. */
        deploymentId: uuid('deployment_id').references(() => deployments.id, {
            onDelete: 'set null',
        }),
        serviceId: uuid('service_id').references(() => services.id, {
            onDelete: 'set null',
        }),
        /** Copied from the service at open time; the attempt survives the service. */
        projectId: uuid('project_id'),
        /** The strategy key that ran (`dockerfile`, `nixpacks`, `docker_compose`, …). */
        builder: text('builder').notNull(),
        /** What the service/caller asked for; differs from `builder` when detection chose. */
        builderRequested: text('builder_requested'),
        /** Why detection picked `builder` (DEPLOY-010). */
        builderReason: text('builder_reason'),
        state: buildAttemptStateEnum('state').notNull().default('queued'),
        /** local | remote; text so a future execution mode needs no enum migration. */
        executionMode: text('execution_mode').notNull().default('local'),
        /** The remote build server's label/name when `executionMode` is `remote`. */
        runnerName: text('runner_name'),
        /** Commit sha / branch / tag the checkout resolved. */
        sourceRef: text('source_ref'),
        image: text('image'),
        imageDigest: text('image_digest'),
        /** source | detect | build | push | sbom | provenance | finalize. */
        failureStage: text('failure_stage'),
        failureExitCode: integer('failure_exit_code'),
        failureReason: text('failure_reason'),
        /** Bounded, already-redacted tail; never the whole build log. */
        failureLogTail: text('failure_log_tail'),
        lastLogSeq: integer('last_log_seq'),
        startedAt: timestamp('started_at', { withTimezone: true }),
        completedAt: timestamp('completed_at', { withTimezone: true }),
        durationMs: integer('duration_ms'),
        metadata: jsonb('metadata').$type<Record<string, unknown>>(),
        createdAt: timestamp('created_at', { withTimezone: true })
            .notNull()
            .defaultNow(),
        updatedAt: timestamp('updated_at', { withTimezone: true })
            .notNull()
            .defaultNow(),
    },
    (table) => [
        // Attempt history reads: newest first within each scope.
        index('build_attempts_project_created_idx').on(
            table.projectId,
            table.createdAt
        ),
        index('build_attempts_service_created_idx').on(
            table.serviceId,
            table.createdAt
        ),
        index('build_attempts_deployment_created_idx').on(
            table.deploymentId,
            table.createdAt
        ),
        // The state-backed sweep/read (running attempts, unavailable toolchains).
        index('build_attempts_state_created_idx').on(
            table.state,
            table.createdAt
        ),
    ]
)

export type BuildAttemptRow = typeof buildAttempts.$inferSelect

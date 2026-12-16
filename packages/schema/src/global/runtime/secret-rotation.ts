import { sql } from 'drizzle-orm'
import {
    boolean,
    check,
    index,
    integer,
    jsonb,
    pgTable,
    text,
    timestamp,
    uuid,
} from 'drizzle-orm/pg-core'

import { encryptedText } from '../../codecs/codec-registry'

/**
 * Scheduled secret rotation and the leases of the credentials it produces.
 *
 * ── WHY THIS IS A LEDGER, NOT A CRON ROW ───────────────────────────────────
 * A rotation policy answers four questions an operator can be held to: what is
 * rotated, how often, when it is next due, and what happened last time. The run
 * row is the durable answer to "what happened", the lease is the durable answer
 * to "which credential is current and until when". A scheduler that only kept a
 * `next_run_at` could not distinguish "never rotated" from "rotated but the
 * replacement was lost", which is exactly the failure this feature must not
 * hide.
 *
 * ── THE STATE ROW IS THE SINGLETON GATE ────────────────────────────────────
 * `secret_rotation_state` has exactly one row (`id = 'default'`). A replica wins
 * the tick by a single conditional UPDATE on `lease_owner` / `lease_expires_at`;
 * `last_success_at` — never `last_tick_at` — is the only freshness proof, so a
 * leader that acquired the lease and then hung is reported as DOWN.
 *
 * ── NO PLAINTEXT CREDENTIALS ───────────────────────────────────────────────
 * `credential_ciphertext` is the ONE place a rotated credential may be stored
 * between issuing it and its single reveal. It goes through the `encryptedText`
 * codec, so the column never holds plaintext. Environment variables and managed
 * database passwords are stored by their owners instead; only an API key — which
 * the identity service cannot return a second time — needs this column.
 */

/**
 * What a policy rotates. `provider_credential` is dispatched to the configured
 * Vault/Infisical write adapter; a missing or unsupported provider produces a
 * typed terminal `unsupported` outcome rather than a blanket refusal. Managed
 * database rotation includes Redis via `redis-cli CONFIG SET requirepass`.
 */
export type SecretRotationTargetKind =
    | 'environment_variable'
    | 'managed_database_user'
    | 'api_key'
    | 'provider_credential'

export type SecretRotationPolicyStatus = 'active' | 'paused' | 'unsupported'

export type SecretLeaseStatus =
    'active' | 'expired' | 'revoked' | 'rotation_failed'

export type SecretRotationRunStatus =
    'running' | 'succeeded' | 'failed' | 'unsupported' | 'skipped'

export const secretRotationPolicies = pgTable(
    'secret_rotation_policies',
    {
        id: uuid('id').primaryKey().defaultRandom(),
        /** The tenant the target belongs to; the system call carries it as `x-organization-id`. */
        organizationId: text('organization_id').notNull(),
        name: text('name').notNull(),
        targetKind: text('target_kind')
            .$type<SecretRotationTargetKind>()
            .notNull(),
        /**
         * The ids of the thing rotated, as a small typed object:
         * `{ projectId, environmentId, variableId }` for an environment variable,
         * `{ apiKeyId }` for an API key, `{ databaseId }` for a managed database
         * user, `{ provider, credentialRef }` for an unsupported provider secret.
         */
        targetRef: jsonb('target_ref')
            .$type<Record<string, string>>()
            .notNull(),
        /** How often a successful rotation re-arms the policy. */
        intervalSeconds: integer('interval_seconds').notNull(),
        /** How long the credential a rotation issues is valid. 0 = use the interval. */
        leaseTtlSeconds: integer('lease_ttl_seconds').notNull().default(0),
        status: text('status')
            .$type<SecretRotationPolicyStatus>()
            .notNull()
            .default('active'),
        enabled: boolean('enabled').notNull().default(true),
        lastRotatedAt: timestamp('last_rotated_at', { withTimezone: true }),
        /** Null only when the policy is unsupported: it will never retry on its own. */
        nextRotationAt: timestamp('next_rotation_at', { withTimezone: true }),
        /** `succeeded` | `failed` | `unsupported` | `skipped`, the last terminal run outcome. */
        lastOutcome: text('last_outcome'),
        unsupportedReason: text('unsupported_reason'),
        createdBy: text('created_by'),
        createdAt: timestamp('created_at', { withTimezone: true })
            .notNull()
            .defaultNow(),
        updatedAt: timestamp('updated_at', { withTimezone: true })
            .notNull()
            .defaultNow(),
        rowVersion: integer('row_version').notNull().default(1),
    },
    (table) => [
        index('secret_rotation_policies_due_idx').on(
            table.status,
            table.nextRotationAt
        ),
        index('secret_rotation_policies_target_idx').on(table.targetKind),
        check(
            'secret_rotation_policies_target_kind_check',
            sql`${table.targetKind} IN ('environment_variable', 'managed_database_user', 'api_key', 'provider_credential')`
        ),
        check(
            'secret_rotation_policies_status_check',
            sql`${table.status} IN ('active', 'paused', 'unsupported')`
        ),
        check(
            'secret_rotation_policies_interval_check',
            sql`${table.intervalSeconds} > 0`
        ),
        check(
            'secret_rotation_policies_lease_ttl_check',
            sql`${table.leaseTtlSeconds} >= 0`
        ),
        check(
            'secret_rotation_policies_row_version_check',
            sql`${table.rowVersion} >= 1`
        ),
    ]
)

export const secretLeases = pgTable(
    'secret_leases',
    {
        id: uuid('id').primaryKey().defaultRandom(),
        policyId: uuid('policy_id')
            .notNull()
            .references(() => secretRotationPolicies.id, {
                onDelete: 'cascade',
            }),
        /** Snapshotted from the policy: a lease stays readable if the policy changes shape. */
        organizationId: text('organization_id'),
        targetKind: text('target_kind')
            .$type<SecretRotationTargetKind>()
            .notNull(),
        targetRef: jsonb('target_ref')
            .$type<Record<string, string>>()
            .notNull(),
        status: text('status')
            .$type<SecretLeaseStatus>()
            .notNull()
            .default('active'),
        issuedAt: timestamp('issued_at', { withTimezone: true })
            .notNull()
            .defaultNow(),
        expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
        rotatedAt: timestamp('rotated_at', { withTimezone: true }),
        revokedAt: timestamp('revoked_at', { withTimezone: true }),
        /** A safe sentence naming why the credential could not be issued. Never a secret. */
        lastError: text('last_error'),
        /**
         * The sealed one-time credential. Only an API-key rotation writes here;
         * the column is the `encryptedText` codec, so it is never plaintext.
         */
        credentialCiphertext: encryptedText('credential_ciphertext'),
        /**
         * Set by the single successful reveal. A second reveal is refused: the
         * platform has no way to prove the first one was not copied.
         */
        revealedAt: timestamp('revealed_at', { withTimezone: true }),
        createdAt: timestamp('created_at', { withTimezone: true })
            .notNull()
            .defaultNow(),
    },
    (table) => [
        index('secret_leases_policy_expires_idx').on(
            table.policyId,
            table.expiresAt
        ),
        index('secret_leases_status_idx').on(table.status),
        check(
            'secret_leases_status_check',
            sql`${table.status} IN ('active', 'expired', 'revoked', 'rotation_failed')`
        ),
    ]
)

export const secretRotationRuns = pgTable(
    'secret_rotation_runs',
    {
        id: uuid('id').primaryKey().defaultRandom(),
        policyId: uuid('policy_id')
            .notNull()
            .references(() => secretRotationPolicies.id, {
                onDelete: 'cascade',
            }),
        leaseId: uuid('lease_id').references(() => secretLeases.id, {
            onDelete: 'set null',
        }),
        status: text('status')
            .$type<SecretRotationRunStatus>()
            .notNull()
            .default('running'),
        attempt: integer('attempt').notNull().default(1),
        startedAt: timestamp('started_at', { withTimezone: true })
            .notNull()
            .defaultNow(),
        finishedAt: timestamp('finished_at', { withTimezone: true }),
        /** A bounded, credential-free sentence. */
        error: text('error'),
        /** Trigger, backoff, adapter detail and the notification result. Never a secret. */
        detail: jsonb('detail')
            .$type<Record<string, unknown>>()
            .notNull()
            .default({}),
        createdAt: timestamp('created_at', { withTimezone: true })
            .notNull()
            .defaultNow(),
    },
    (table) => [
        index('secret_rotation_runs_policy_created_idx').on(
            table.policyId,
            table.createdAt
        ),
        check(
            'secret_rotation_runs_status_check',
            sql`${table.status} IN ('running', 'succeeded', 'failed', 'unsupported', 'skipped')`
        ),
    ]
)

/**
 * The ONE scheduler state row. Its `id` is a literal so every replica reads and
 * writes the same row; the lease predicates compare against it.
 */
export const secretRotationState = pgTable('secret_rotation_state', {
    id: text('id').primaryKey(),
    leaseOwner: text('lease_owner'),
    leaseExpiresAt: timestamp('lease_expires_at', { withTimezone: true }),
    lastTickAt: timestamp('last_tick_at', { withTimezone: true }),
    /** The only freshness proof: a tick that acquired the lease but did no work is not healthy. */
    lastSuccessAt: timestamp('last_success_at', { withTimezone: true }),
    lastError: text('last_error'),
    updatedAt: timestamp('updated_at', { withTimezone: true })
        .notNull()
        .defaultNow(),
})

export const secretRotationStateId = 'default' as const

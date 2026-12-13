import { sql } from 'drizzle-orm'
import {
    check,
    index,
    integer,
    jsonb,
    pgTable,
    text,
    timestamp,
    uuid,
} from 'drizzle-orm/pg-core'

import { user } from '@deployer/nest-schema/global/identity/auth'
import { organization } from '@deployer/nest-schema/global/identity/organization'
import { services } from '@deployer/nest-schema/global/project/deployment'
import { environments } from '@deployer/nest-schema/global/project/environment'

import { deployments } from './deployment'

/**
 * C02/DEPLOY-003/005/006: the SEALED release manifest, one row per deployment attempt.
 *
 * `deployments.release_manifest` remains the attempt's working copy (a build merges the
 * artifact into it after the push). This row is the immutable-by-verification record
 * created in the same transaction as the deployment INSERT: it pins the body, the
 * integrity hash of that body, and the columns a rollback/replay/audit reads without
 * trusting the mutable JSON. Re-sealing after a merge keeps both in step.
 *
 * The body never carries a secret value: `environmentVariables` is `{ ref, hash }` only.
 * The extracted columns (`image_digest`, `plan_hash`, `runner_options`, …) are copies of
 * body values, not a second source of truth; `verifyDeploymentManifest` refuses a row
 * whose columns and body disagree.
 */
/** The scan verdicts the seal and its CHECK constraint accept. */
export type DeploymentManifestScanVerdict =
    'passed' | 'blocked' | 'warning' | 'disabled' | 'error' | 'unknown'

export const deploymentManifests = pgTable(
    'deployment_manifests',
    {
        id: uuid('id').primaryKey().defaultRandom(),
        /** One sealed manifest per attempt; the deployment row owns the lifecycle. */
        deploymentId: uuid('deployment_id')
            .notNull()
            .unique()
            .references(() => deployments.id, { onDelete: 'cascade' }),
        /** Tenant boundary, mirrored from the deployment row. */
        organizationId: text('organization_id')
            .notNull()
            .references(() => organization.id, { onDelete: 'restrict' }),
        serviceId: uuid('service_id')
            .notNull()
            .references(() => services.id, { onDelete: 'cascade' }),
        /** The target environment NAME (free-form since DEPLOY-007). */
        environment: text('environment').notNull(),
        environmentId: uuid('environment_id').references(
            () => environments.id,
            {
                onDelete: 'set null',
            }
        ),
        schemaVersion: integer('schema_version').notNull().default(1),
        /** SHA-256 of the canonical JSON body below; recomputed by every verify. */
        integrityHash: text('integrity_hash').notNull(),
        planHash: text('plan_hash'),
        configHash: text('config_hash'),
        sourceType: text('source_type').notNull(),
        sourceRef: text('source_ref'),
        imageRef: text('image_ref'),
        imageDigest: text('image_digest'),
        scanVerdict:
            text('scan_verdict').$type<DeploymentManifestScanVerdict>(),
        actorUserId: text('actor_user_id').references(() => user.id, {
            onDelete: 'set null',
        }),
        /** `system:<source>` for a webhook/schedule/reconcile-triggered attempt. */
        actorSystem: text('actor_system'),
        /** The exact `manifest.plan.runtimeRunnerOptions` the attempt resolved. */
        runnerOptions: jsonb('runner_options').$type<Record<string, unknown>>(),
        /** The canonical body shared with `deployments.release_manifest`. */
        manifest: jsonb('manifest').$type<Record<string, unknown>>().notNull(),
        sealedAt: timestamp('sealed_at', { withTimezone: true })
            .notNull()
            .defaultNow(),
        createdAt: timestamp('created_at', { withTimezone: true })
            .notNull()
            .defaultNow(),
        updatedAt: timestamp('updated_at', { withTimezone: true })
            .notNull()
            .defaultNow(),
    },
    (table) => [
        index('deployment_manifests_service_created_idx').on(
            table.serviceId,
            table.createdAt
        ),
        /** Image GC, CVE mapping and "which attempts ran these bytes" read the digest. */
        index('deployment_manifests_image_digest_idx').on(table.imageDigest),
        check(
            'deployment_manifests_scan_verdict_check',
            sql`${table.scanVerdict} IS NULL OR ${table.scanVerdict} IN ('passed', 'blocked', 'warning', 'disabled', 'error', 'unknown')`
        ),
        check(
            'deployment_manifests_schema_version_check',
            sql`${table.schemaVersion} > 0`
        ),
    ]
)

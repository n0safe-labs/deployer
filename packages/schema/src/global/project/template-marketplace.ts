import { sql } from 'drizzle-orm'
import {
    check,
    index,
    jsonb,
    pgTable,
    text,
    timestamp,
    uuid,
} from 'drizzle-orm/pg-core'

import { deploymentTemplates, templateInstallations } from './template'

/**
 * Template marketplace verifications (D03 / G07-F5).
 *
 * One row per verification RUN against one exact template row + version.
 * The badge a card shows is the LATEST row for that `(templateId, version)`:
 * a later failed/refused run revokes an earlier pass, it does not sit beside it.
 *
 * `mode` separates the cheap install-shape preflight from a real deploy-smoke
 * run. A deploy-smoke row names the service it deployed and the deployment it
 * waited on; a refused run names the missing dependency and NEVER reads passed.
 */
export const templateVerifications = pgTable(
    'template_verifications',
    {
        id: uuid('id').primaryKey().defaultRandom(),
        templateId: uuid('template_id')
            .notNull()
            .references(() => deploymentTemplates.id, { onDelete: 'cascade' }),
        templateKey: text('template_key').notNull(),
        version: text('version').notNull(),
        status: text('status').notNull(),
        mode: text('mode').notNull().default('install-shape'),
        deploymentId: uuid('deployment_id'),
        smokeServiceId: uuid('smoke_service_id'),
        dependency: text('dependency'),
        evidence: jsonb('evidence').$type<Record<string, unknown>>().notNull(),
        checkedBy: text('checked_by'),
        checkedAt: timestamp('checked_at').defaultNow().notNull(),
        finishedAt: timestamp('finished_at'),
    },
    (table) => [
        index('template_verifications_template_checked_idx').on(
            table.templateId,
            table.checkedAt
        ),
        index('template_verifications_key_version_idx').on(
            table.templateKey,
            table.version
        ),
        index('template_verifications_mode_status_idx').on(
            table.mode,
            table.status
        ),
        check(
            'template_verifications_mode_check',
            sql`${table.mode} IN ('install-shape', 'deploy-smoke')`
        ),
        check(
            'template_verifications_status_check',
            sql`${table.status} IN ('passed', 'failed', 'refused')`
        ),
    ]
)

/**
 * Persisted registry sources (G07-F5). Registry metadata used to live only in
 * `deployment_templates.metadata.registry`; this table is the operator-managed
 * source of truth for sync, trust and signature verification.
 */
export const templateRegistrySources = pgTable(
    'template_registry_sources',
    {
        id: text('id').primaryKey(),
        name: text('name').notNull(),
        url: text('url'),
        trust: text('trust').notNull().default('trusted'),
        publicKey: text('public_key'),
        keyFingerprint: text('key_fingerprint'),
        lastSyncedAt: timestamp('last_synced_at', { withTimezone: true }),
        lastSyncStatus: text('last_sync_status'),
        lastSyncError: text('last_sync_error'),
        createdBy: text('created_by'),
        createdAt: timestamp('created_at', { withTimezone: true })
            .defaultNow()
            .notNull(),
        updatedAt: timestamp('updated_at', { withTimezone: true })
            .defaultNow()
            .notNull(),
    },
    (table) => [
        check(
            'template_registry_sources_trust_check',
            sql`${table.trust} IN ('trusted', 'untrusted')`
        ),
        check(
            'template_registry_sources_last_sync_status_check',
            sql`${table.lastSyncStatus} IS NULL OR ${table.lastSyncStatus} IN ('succeeded', 'failed', 'refused')`
        ),
    ]
)

/**
 * Append-only registry audit trail: every sync, publish and signature verify
 * leaves a row with its outcome and evidence (never a private key or secret).
 */
export const templateRegistryEvents = pgTable(
    'template_registry_events',
    {
        id: uuid('id').primaryKey().defaultRandom(),
        sourceId: text('source_id')
            .notNull()
            .references(() => templateRegistrySources.id, {
                onDelete: 'cascade',
            }),
        action: text('action').notNull(),
        status: text('status').notNull(),
        manifestDigest: text('manifest_digest'),
        signatureStatus: text('signature_status'),
        signer: text('signer'),
        error: text('error'),
        evidence: jsonb('evidence').$type<Record<string, unknown> | null>(),
        actor: text('actor'),
        createdAt: timestamp('created_at', { withTimezone: true })
            .defaultNow()
            .notNull(),
    },
    (table) => [
        index('template_registry_events_source_created_idx').on(
            table.sourceId,
            table.createdAt
        ),
        index('template_registry_events_action_status_idx').on(
            table.action,
            table.status
        ),
        check(
            'template_registry_events_action_check',
            sql`${table.action} IN ('sync', 'publish', 'verify')`
        ),
        check(
            'template_registry_events_status_check',
            sql`${table.status} IN ('succeeded', 'failed', 'refused')`
        ),
        check(
            'template_registry_events_signature_status_check',
            sql`${table.signatureStatus} IS NULL OR ${table.signatureStatus} IN ('valid', 'invalid', 'missing', 'unavailable')`
        ),
    ]
)

/**
 * Version rollout attempts against one installation (G07-F5).
 *
 * `provenance` is digests/ids only (no config values or secrets). A rollout
 * moves `config-pending` -> `applied` only after the service config update and
 * deployment trigger both succeeded; a missing dependency leaves it `refused`.
 */
export const templateRollouts = pgTable(
    'template_rollouts',
    {
        id: uuid('id').primaryKey().defaultRandom(),
        installationId: uuid('installation_id')
            .notNull()
            .references(() => templateInstallations.id, {
                onDelete: 'cascade',
            }),
        templateId: uuid('template_id').notNull(),
        projectId: uuid('project_id').notNull(),
        serviceId: uuid('service_id'),
        fromVersion: text('from_version').notNull(),
        toVersion: text('to_version').notNull(),
        transformIds: jsonb('transform_ids').$type<string[]>().notNull(),
        mode: text('mode').notNull(),
        state: text('state').notNull(),
        deploymentId: uuid('deployment_id'),
        provenance: jsonb('provenance')
            .$type<Record<string, unknown>>()
            .notNull(),
        error: text('error'),
        requestedBy: text('requested_by'),
        createdAt: timestamp('created_at', { withTimezone: true })
            .defaultNow()
            .notNull(),
        updatedAt: timestamp('updated_at', { withTimezone: true })
            .defaultNow()
            .notNull(),
        appliedAt: timestamp('applied_at', { withTimezone: true }),
    },
    (table) => [
        index('template_rollouts_installation_created_idx').on(
            table.installationId,
            table.createdAt
        ),
        index('template_rollouts_project_created_idx').on(
            table.projectId,
            table.createdAt
        ),
        index('template_rollouts_state_idx').on(table.state),
        check(
            'template_rollouts_mode_check',
            sql`${table.mode} IN ('record-only', 'apply-service')`
        ),
        check(
            'template_rollouts_state_check',
            sql`${table.state} IN ('config-pending', 'applied', 'failed', 'refused')`
        ),
        check(
            'template_rollouts_transform_ids_array_check',
            sql`jsonb_typeof(${table.transformIds}) = 'array'`
        ),
    ]
)

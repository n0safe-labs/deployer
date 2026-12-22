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
    uniqueIndex,
    uuid,
} from 'drizzle-orm/pg-core'

/**
 * External registry tag/manifest mutation ledger and protected-tag policies (0362, H09).
 *
 * `registry_mutation_operations` is the persisted audit ledger for every mutating
 * registry action: pending is written BEFORE the upstream call and the row is
 * transitioned to succeeded/failed/refused/partial afterwards. Detail and error are
 * bounded and redacted by the service; no credential, bearer token or Authorization
 * header is ever stored here. The idempotency key is unique per tenant, registry
 * and action, and `request_hash` pins the payload so the same key with a different
 * request is refused instead of replayed.
 *
 * `registry_tag_policies` stores protected-tag glob rules per tenant, registry and
 * repository pattern. They are evaluated before any mutating upstream call.
 */
export type RegistryMutationAction =
    'delete_tag' | 'delete_manifest' | 'retag' | 'copy'
export type RegistryMutationStatus =
    'pending' | 'succeeded' | 'failed' | 'refused' | 'partial'

export const registryMutationOperationActions: readonly RegistryMutationAction[] =
    ['delete_tag', 'delete_manifest', 'retag', 'copy']

export const registryMutationOperationStatuses: readonly RegistryMutationStatus[] =
    ['pending', 'succeeded', 'failed', 'refused', 'partial']

export const registryMutationOperations = pgTable(
    'registry_mutation_operations',
    {
        id: uuid('id').primaryKey().defaultRandom(),
        organizationId: text('organization_id').notNull(),
        registryId: uuid('registry_id').notNull(),
        host: text('host').notNull(),
        repository: text('repository').notNull(),
        sourceReference: text('source_reference'),
        tag: text('tag'),
        digest: text('digest'),
        resolvedDigest: text('resolved_digest'),
        mediaType: text('media_type'),
        schemaMediaType: text('schema_media_type'),
        action: text('action').$type<RegistryMutationAction>().notNull(),
        targetHost: text('target_host'),
        targetRegistryId: uuid('target_registry_id'),
        targetRepository: text('target_repository'),
        targetTag: text('target_tag'),
        targetReference: text('target_reference'),
        status: text('status')
            .$type<RegistryMutationStatus>()
            .notNull()
            .default('pending'),
        idempotencyKey: text('idempotency_key').notNull(),
        requestHash: text('request_hash').notNull(),
        actorId: text('actor_id').notNull(),
        dependency: text('dependency'),
        refusalCode: text('refusal_code'),
        detail: text('detail'),
        error: text('error'),
        retryAfterSeconds: integer('retry_after_seconds'),
        referrersChecked: boolean('referrers_checked').notNull().default(false),
        hasReferrers: boolean('has_referrers').notNull().default(false),
        immutable: boolean('immutable').notNull().default(false),
        protected: boolean('protected').notNull().default(false),
        startedAt: timestamp('started_at', { withTimezone: true })
            .notNull()
            .defaultNow(),
        finishedAt: timestamp('finished_at', { withTimezone: true }),
        createdAt: timestamp('created_at', { withTimezone: true })
            .notNull()
            .defaultNow(),
    },
    (table) => [
        uniqueIndex('registry_mutation_operations_idempotency_uidx').on(
            table.organizationId,
            table.registryId,
            table.action,
            table.idempotencyKey
        ),
        index(
            'registry_mutation_operations_registry_repository_created_idx'
        ).on(
            table.organizationId,
            table.registryId,
            table.repository,
            table.createdAt.desc()
        ),
        index('registry_mutation_operations_status_created_idx').on(
            table.organizationId,
            table.status,
            table.createdAt.desc()
        ),
        index('registry_mutation_operations_org_created_idx').on(
            table.organizationId,
            table.createdAt.desc()
        ),
        check(
            'registry_mutation_operations_action_check',
            sql`${table.action} IN ('delete_tag', 'delete_manifest', 'retag', 'copy')`
        ),
        check(
            'registry_mutation_operations_status_check',
            sql`${table.status} IN ('pending', 'succeeded', 'failed', 'refused', 'partial')`
        ),
        check(
            'registry_mutation_operations_organization_id_check',
            sql`char_length(${table.organizationId}) BETWEEN 1 AND 64`
        ),
        check(
            'registry_mutation_operations_host_check',
            sql`char_length(${table.host}) BETWEEN 1 AND 255`
        ),
        check(
            'registry_mutation_operations_repository_check',
            sql`char_length(${table.repository}) BETWEEN 1 AND 1000`
        ),
        check(
            'registry_mutation_operations_target_host_check',
            sql`${table.targetHost} IS NULL OR char_length(${table.targetHost}) BETWEEN 1 AND 255`
        ),
        check(
            'registry_mutation_operations_target_repository_check',
            sql`${table.targetRepository} IS NULL OR char_length(${table.targetRepository}) BETWEEN 1 AND 1000`
        ),
        check(
            'registry_mutation_operations_tag_check',
            sql`${table.tag} IS NULL OR char_length(${table.tag}) BETWEEN 1 AND 256`
        ),
        check(
            'registry_mutation_operations_target_tag_check',
            sql`${table.targetTag} IS NULL OR char_length(${table.targetTag}) BETWEEN 1 AND 256`
        ),
        check(
            'registry_mutation_operations_digest_check',
            sql`${table.digest} IS NULL OR char_length(${table.digest}) BETWEEN 1 AND 200`
        ),
        check(
            'registry_mutation_operations_resolved_digest_check',
            sql`${table.resolvedDigest} IS NULL OR char_length(${table.resolvedDigest}) BETWEEN 1 AND 200`
        ),
        check(
            'registry_mutation_operations_media_type_check',
            sql`${table.mediaType} IS NULL OR char_length(${table.mediaType}) BETWEEN 1 AND 255`
        ),
        check(
            'registry_mutation_operations_schema_media_type_check',
            sql`${table.schemaMediaType} IS NULL OR char_length(${table.schemaMediaType}) BETWEEN 1 AND 255`
        ),
        check(
            'registry_mutation_operations_idempotency_key_check',
            sql`char_length(${table.idempotencyKey}) BETWEEN 1 AND 200`
        ),
        check(
            'registry_mutation_operations_request_hash_check',
            sql`${table.requestHash} ~ '^[0-9a-f]{64}$'`
        ),
        check(
            'registry_mutation_operations_actor_id_check',
            sql`char_length(${table.actorId}) BETWEEN 1 AND 200`
        ),
        check(
            'registry_mutation_operations_dependency_check',
            sql`${table.dependency} IS NULL OR char_length(${table.dependency}) BETWEEN 1 AND 200`
        ),
        check(
            'registry_mutation_operations_refusal_code_check',
            sql`${table.refusalCode} IS NULL OR char_length(${table.refusalCode}) BETWEEN 1 AND 120`
        ),
        check(
            'registry_mutation_operations_detail_check',
            sql`${table.detail} IS NULL OR char_length(${table.detail}) <= 2048`
        ),
        check(
            'registry_mutation_operations_error_check',
            sql`${table.error} IS NULL OR char_length(${table.error}) <= 2048`
        ),
        check(
            'registry_mutation_operations_retry_after_seconds_check',
            sql`${table.retryAfterSeconds} IS NULL OR (${table.retryAfterSeconds} >= 0 AND ${table.retryAfterSeconds} <= 86400)`
        ),
        check(
            'registry_mutation_operations_referrers_flag_check',
            sql`NOT ${table.hasReferrers} OR ${table.referrersChecked}`
        ),
        check(
            'registry_mutation_operations_finished_check',
            sql`(
                (${table.status} = 'pending' AND ${table.finishedAt} IS NULL)
                OR (${table.status} <> 'pending' AND ${table.finishedAt} IS NOT NULL)
            )`
        ),
    ]
)

export const registryTagPolicies = pgTable(
    'registry_tag_policies',
    {
        id: uuid('id').primaryKey().defaultRandom(),
        organizationId: text('organization_id').notNull(),
        registryId: uuid('registry_id').notNull(),
        repositoryPattern: text('repository_pattern').notNull(),
        protectedTags: jsonb('protected_tags')
            .$type<string[]>()
            .notNull()
            .default(sql`'[]'::jsonb`),
        preventDelete: boolean('prevent_delete').notNull().default(true),
        preventOverwrite: boolean('prevent_overwrite').notNull().default(true),
        enabled: boolean('enabled').notNull().default(true),
        createdBy: text('created_by').notNull(),
        updatedBy: text('updated_by').notNull(),
        createdAt: timestamp('created_at', { withTimezone: true })
            .notNull()
            .defaultNow(),
        updatedAt: timestamp('updated_at', { withTimezone: true })
            .notNull()
            .defaultNow(),
    },
    (table) => [
        uniqueIndex('registry_tag_policies_org_registry_pattern_uidx').on(
            table.organizationId,
            table.registryId,
            table.repositoryPattern
        ),
        index('registry_tag_policies_org_registry_idx').on(
            table.organizationId,
            table.registryId
        ),
        check(
            'registry_tag_policies_organization_id_check',
            sql`char_length(${table.organizationId}) BETWEEN 1 AND 64`
        ),
        check(
            'registry_tag_policies_repository_pattern_check',
            sql`char_length(${table.repositoryPattern}) BETWEEN 1 AND 1000`
        ),
        check(
            'registry_tag_policies_protected_tags_array_check',
            sql`jsonb_typeof(${table.protectedTags}) = 'array'`
        ),
        check(
            'registry_tag_policies_protected_tags_length_check',
            sql`jsonb_array_length(${table.protectedTags}) BETWEEN 1 AND 200`
        ),
        check(
            'registry_tag_policies_created_by_check',
            sql`char_length(${table.createdBy}) BETWEEN 1 AND 200`
        ),
        check(
            'registry_tag_policies_updated_by_check',
            sql`char_length(${table.updatedBy}) BETWEEN 1 AND 200`
        ),
    ]
)

export type RegistryMutationOperationRow =
    typeof registryMutationOperations.$inferSelect
export type RegistryMutationOperationInsert =
    typeof registryMutationOperations.$inferInsert
export type RegistryTagPolicyRow = typeof registryTagPolicies.$inferSelect
export type RegistryTagPolicyInsert = typeof registryTagPolicies.$inferInsert

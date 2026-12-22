import { sql } from 'drizzle-orm'
import {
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

export const DEPLOYMENT_RUNTIME_RESOURCE_PROVIDERS = [
    'kubernetes',
    'nomad',
] as const
export type DeploymentRuntimeResourceProvider =
    (typeof DEPLOYMENT_RUNTIME_RESOURCE_PROVIDERS)[number]

export const DEPLOYMENT_RUNTIME_RESOURCE_KINDS = [
    'deployment',
    'job',
    'service',
    'network_policy',
    'pod_disruption_budget',
    'daemonset',
    'config_map',
    'nomad_job',
] as const
export type DeploymentRuntimeResourceKind =
    (typeof DEPLOYMENT_RUNTIME_RESOURCE_KINDS)[number]

export const DEPLOYMENT_RUNTIME_RESOURCE_STATUSES = [
    'pending',
    'provisioned',
    'active',
    'failed',
    'deleted',
    'unknown',
    'refused',
] as const
export type DeploymentRuntimeResourceStatus =
    (typeof DEPLOYMENT_RUNTIME_RESOURCE_STATUSES)[number]

export const DEPLOYMENT_RUNTIME_OPERATIONS = [
    'apply',
    'update',
    'reconcile',
    'delete',
    'provision_door',
] as const
export type DeploymentRuntimeOperationAction =
    (typeof DEPLOYMENT_RUNTIME_OPERATIONS)[number]

export const DEPLOYMENT_RUNTIME_OPERATION_STATUSES = [
    'running',
    'succeeded',
    'failed',
    'refused',
] as const
export type DeploymentRuntimeOperationStatus =
    (typeof DEPLOYMENT_RUNTIME_OPERATION_STATUSES)[number]

export const RUNTIME_DOOR_RESOURCE_KINDS = [
    'daemonset',
    'configmap',
    'host_volume',
] as const
export type RuntimeDoorResourceKind =
    (typeof RUNTIME_DOOR_RESOURCE_KINDS)[number]

export const RUNTIME_DOOR_STATUSES = [
    'pending',
    'provisioned',
    'active',
    'failed',
    'deleted',
    'unknown',
    'refused',
] as const
export type RuntimeDoorProvisioningStatus =
    (typeof RUNTIME_DOOR_STATUSES)[number]

/**
 * Persisted mapping between a deployment and the external runtime resources
 * that own its workload: Kubernetes Deployment/Service/Job/NetworkPolicy/PDB or
 * a Nomad job. No secrets, kubeconfig, tokens, environment variables or
 * credentials are stored here; only redacted identifiers and status fields.
 */
export const deploymentRuntimeResources = pgTable(
    'deployment_runtime_resources',
    {
        id: uuid('id').primaryKey().defaultRandom(),
        organizationId: text('organization_id').notNull(),
        projectId: uuid('project_id'),
        deploymentId: uuid('deployment_id').notNull(),
        serviceId: uuid('service_id').notNull(),
        workloadId: text('workload_id').notNull(),
        provider: text('provider')
            .$type<DeploymentRuntimeResourceProvider>()
            .notNull(),
        clusterId: text('cluster_id').default('').notNull(),
        namespace: text('namespace').default('').notNull(),
        resourceKind: text('resource_kind')
            .$type<DeploymentRuntimeResourceKind>()
            .notNull(),
        resourceName: text('resource_name').notNull(),
        externalUid: text('external_uid'),
        externalGeneration: integer('external_generation'),
        externalVersion: text('external_version'),
        specHash: text('spec_hash').notNull(),
        status: text('status')
            .$type<DeploymentRuntimeResourceStatus>()
            .default('pending')
            .notNull(),
        lastError: text('last_error'),
        refusalCode: text('refusal_code'),
        dependency: text('dependency'),
        manualPath: text('manual_path'),
        lastSyncedAt: timestamp('last_synced_at', { withTimezone: true }),
        idempotencyKey: text('idempotency_key'),
        revision: integer('revision').default(1).notNull(),
        createdAt: timestamp('created_at', { withTimezone: true })
            .defaultNow()
            .notNull(),
        updatedAt: timestamp('updated_at', { withTimezone: true })
            .defaultNow()
            .notNull(),
    },
    (table) => [
        uniqueIndex('deployment_runtime_resources_external_identity_uidx').on(
            table.provider,
            table.clusterId,
            table.namespace,
            table.resourceKind,
            table.resourceName
        ),
        index('deployment_runtime_resources_deployment_provider_idx').on(
            table.deploymentId,
            table.provider
        ),
        index('deployment_runtime_resources_org_status_idx').on(
            table.organizationId,
            table.status
        ),
        index('deployment_runtime_resources_service_status_idx').on(
            table.serviceId,
            table.status
        ),
        index('deployment_runtime_resources_status_synced_idx').on(
            table.status,
            table.lastSyncedAt
        ),
        check(
            'deployment_runtime_resources_provider_check',
            sql`${table.provider} IN ('kubernetes', 'nomad')`
        ),
        check(
            'deployment_runtime_resources_resource_kind_check',
            sql`${table.resourceKind} IN ('deployment', 'job', 'service', 'network_policy', 'pod_disruption_budget', 'daemonset', 'config_map', 'nomad_job')`
        ),
        check(
            'deployment_runtime_resources_status_check',
            sql`${table.status} IN ('pending', 'provisioned', 'active', 'failed', 'deleted', 'unknown', 'refused')`
        ),
        check(
            'deployment_runtime_resources_spec_hash_check',
            sql`${table.specHash} ~ '^[0-9a-f]{64}$'`
        ),
        check(
            'deployment_runtime_resources_resource_name_check',
            sql`char_length(${table.resourceName}) BETWEEN 1 AND 253`
        ),
        check(
            'deployment_runtime_resources_revision_check',
            sql`${table.revision} >= 1`
        ),
        check(
            'deployment_runtime_resources_refusal_check',
            sql`${table.status} NOT IN ('refused', 'failed') OR ${table.refusalCode} IS NOT NULL`
        ),
        check(
            'deployment_runtime_resources_kubernetes_placement_check',
            sql`${table.provider} <> 'kubernetes' OR (${table.clusterId} <> '' AND ${table.namespace} <> '')`
        ),
        check(
            'deployment_runtime_resources_nomad_placement_check',
            sql`${table.provider} <> 'nomad' OR (${table.clusterId} = '' AND ${table.namespace} <> '')`
        ),
    ]
)

/**
 * Durable operation ledger and audit trail for deployment runtime mutations.
 * One row per (deployment, operation, idempotency key): same fingerprint
 * replays without upstream calls, a different fingerprint is refused.
 */
export const deploymentRuntimeOperations = pgTable(
    'deployment_runtime_operations',
    {
        id: uuid('id').primaryKey().defaultRandom(),
        deploymentId: uuid('deployment_id').notNull(),
        organizationId: text('organization_id').notNull(),
        projectId: uuid('project_id'),
        serviceId: uuid('service_id').notNull(),
        provider: text('provider')
            .$type<DeploymentRuntimeResourceProvider>()
            .notNull(),
        operation: text('operation')
            .$type<DeploymentRuntimeOperationAction>()
            .notNull(),
        idempotencyKey: text('idempotency_key').notNull(),
        requestHash: text('request_hash').notNull(),
        status: text('status')
            .$type<DeploymentRuntimeOperationStatus>()
            .default('running')
            .notNull(),
        externalUid: text('external_uid'),
        externalName: text('external_name'),
        error: text('error'),
        refusalCode: text('refusal_code'),
        dependency: text('dependency'),
        manualPath: text('manual_path'),
        detail: jsonb('detail').$type<Record<string, unknown> | null>(),
        actorId: text('actor_id').notNull(),
        startedAt: timestamp('started_at', { withTimezone: true })
            .defaultNow()
            .notNull(),
        finishedAt: timestamp('finished_at', { withTimezone: true }),
        createdAt: timestamp('created_at', { withTimezone: true })
            .defaultNow()
            .notNull(),
        updatedAt: timestamp('updated_at', { withTimezone: true })
            .defaultNow()
            .notNull(),
    },
    (table) => [
        uniqueIndex('deployment_runtime_operations_idempotency_uidx').on(
            table.deploymentId,
            table.operation,
            table.idempotencyKey
        ),
        index('deployment_runtime_operations_deployment_started_idx').on(
            table.deploymentId,
            table.startedAt.desc()
        ),
        index('deployment_runtime_operations_org_status_idx').on(
            table.organizationId,
            table.status
        ),
        check(
            'deployment_runtime_operations_provider_check',
            sql`${table.provider} IN ('kubernetes', 'nomad')`
        ),
        check(
            'deployment_runtime_operations_operation_check',
            sql`${table.operation} IN ('apply', 'update', 'reconcile', 'delete', 'provision_door')`
        ),
        check(
            'deployment_runtime_operations_status_check',
            sql`${table.status} IN ('running', 'succeeded', 'failed', 'refused')`
        ),
        check(
            'deployment_runtime_operations_request_hash_check',
            sql`${table.requestHash} ~ '^[0-9a-f]{64}$'`
        ),
        check(
            'deployment_runtime_operations_idempotency_key_check',
            sql`char_length(${table.idempotencyKey}) BETWEEN 1 AND 200`
        ),
        check(
            'deployment_runtime_operations_detail_check',
            sql`${table.detail} IS NULL OR jsonb_typeof(${table.detail}) = 'object'`
        ),
    ]
)

/**
 * Cluster-scoped runtime socket door provisionings (Kubernetes DaemonSet +
 * ConfigMap, or a Nomad host_volume refusal). No organization column: the door
 * is installed once per cluster/namespace and carries no tenant data.
 */
export const runtimeDoorProvisionings = pgTable(
    'runtime_door_provisionings',
    {
        id: uuid('id').primaryKey().defaultRandom(),
        provider: text('provider')
            .$type<DeploymentRuntimeResourceProvider>()
            .notNull(),
        clusterId: text('cluster_id').default('').notNull(),
        namespace: text('namespace').default('').notNull(),
        resourceKind: text('resource_kind')
            .$type<RuntimeDoorResourceKind>()
            .notNull(),
        resourceName: text('resource_name').notNull(),
        externalUid: text('external_uid'),
        externalGeneration: integer('external_generation'),
        externalVersion: text('external_version'),
        specHash: text('spec_hash').notNull(),
        status: text('status')
            .$type<RuntimeDoorProvisioningStatus>()
            .default('pending')
            .notNull(),
        lastError: text('last_error'),
        refusalCode: text('refusal_code'),
        dependency: text('dependency'),
        manualPath: text('manual_path'),
        lastSyncedAt: timestamp('last_synced_at', { withTimezone: true }),
        revision: integer('revision').default(1).notNull(),
        createdAt: timestamp('created_at', { withTimezone: true })
            .defaultNow()
            .notNull(),
        updatedAt: timestamp('updated_at', { withTimezone: true })
            .defaultNow()
            .notNull(),
    },
    (table) => [
        uniqueIndex('runtime_door_provisionings_external_identity_uidx').on(
            table.provider,
            table.clusterId,
            table.namespace,
            table.resourceKind,
            table.resourceName
        ),
        index('runtime_door_provisionings_provider_status_idx').on(
            table.provider,
            table.status
        ),
        check(
            'runtime_door_provisionings_provider_check',
            sql`${table.provider} IN ('kubernetes', 'nomad')`
        ),
        check(
            'runtime_door_provisionings_resource_kind_check',
            sql`${table.resourceKind} IN ('daemonset', 'configmap', 'host_volume')`
        ),
        check(
            'runtime_door_provisionings_status_check',
            sql`${table.status} IN ('pending', 'provisioned', 'active', 'failed', 'deleted', 'unknown', 'refused')`
        ),
        check(
            'runtime_door_provisionings_spec_hash_check',
            sql`${table.specHash} ~ '^[0-9a-f]{64}$'`
        ),
        check(
            'runtime_door_provisionings_resource_name_check',
            sql`char_length(${table.resourceName}) BETWEEN 1 AND 253`
        ),
        check(
            'runtime_door_provisionings_revision_check',
            sql`${table.revision} >= 1`
        ),
        check(
            'runtime_door_provisionings_refusal_check',
            sql`${table.status} NOT IN ('refused', 'failed') OR ${table.refusalCode} IS NOT NULL`
        ),
        check(
            'runtime_door_provisionings_kubernetes_placement_check',
            sql`${table.provider} <> 'kubernetes' OR (${table.clusterId} <> '' AND ${table.namespace} <> '')`
        ),
        check(
            'runtime_door_provisionings_nomad_placement_check',
            sql`${table.provider} <> 'nomad' OR (${table.clusterId} = '' AND ${table.namespace} <> '')`
        ),
    ]
)

export type DeploymentRuntimeResourceRow =
    typeof deploymentRuntimeResources.$inferSelect
export type NewDeploymentRuntimeResourceRow =
    typeof deploymentRuntimeResources.$inferInsert
export type DeploymentRuntimeOperationRow =
    typeof deploymentRuntimeOperations.$inferSelect
export type NewDeploymentRuntimeOperationRow =
    typeof deploymentRuntimeOperations.$inferInsert
export type RuntimeDoorProvisioningRow =
    typeof runtimeDoorProvisionings.$inferSelect
export type NewRuntimeDoorProvisioningRow =
    typeof runtimeDoorProvisionings.$inferInsert

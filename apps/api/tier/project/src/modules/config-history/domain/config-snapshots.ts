import type {
    projects,
    services,
} from '@deployer/nest-schema/global/project/deployment'
import type {
    environments,
} from '@deployer/nest-schema/global/project/environment'

import {
    redactEnvironmentMap,
    redactSnapshot,
} from './config-snapshot'

/**
 * What a revision snapshots per resource, and NOTHING else (PROJ-029).
 *
 * The list is deliberately the config columns, not the whole row: ids,
 * timestamps, status and the manifest lock are not "configuration", and a
 * rollback must never resurrect a stale status. Every field named here is also
 * restored by the writer, so a snapshot cannot drift into a field that has no
 * restore path.
 */

type ProjectRow = typeof projects.$inferSelect
type ServiceRow = typeof services.$inferSelect
type EnvironmentRow = typeof environments.$inferSelect

export const PROJECT_SNAPSHOT_FIELDS = [
    'name',
    'description',
    'baseDomain',
    'network',
    'settings',
] as const

export const SERVICE_SNAPSHOT_FIELDS = [
    'name',
    'description',
    'type',
    'providerId',
    'providerConfig',
    'builderId',
    'builderConfig',
    'port',
    'environmentVariables',
    'secretEnvironmentVariables',
    'resourceLimits',
    'healthCheckPath',
    'healthCheckInterval',
    'healthCheckTimeout',
    'healthCheckRetries',
    'customDomains',
    'network',
    'preview',
] as const

export const ENVIRONMENT_SNAPSHOT_FIELDS = [
    'name',
    'kind',
    'description',
    'isActive',
    'rules',
    'trigger',
    'domainConfig',
    'networkConfig',
    'deploymentConfig',
    'resourceLimits',
    'previewSettings',
] as const

export function snapshotProject(row: ProjectRow): Record<string, unknown> {
    return redactSnapshot({
        name: row.name,
        description: row.description,
        baseDomain: row.baseDomain,
        network: row.network ?? null,
        settings: row.settings ?? null,
    }) as Record<string, unknown>
}

export function snapshotService(row: ServiceRow): Record<string, unknown> {
    // The env map is redacted by NAMES (PROJ-021): a non-secret value stays
    // readable in history, a secret collapses to a hash.
    const environmentVariables = redactEnvironmentMap(
        row.environmentVariables ?? null,
        row.secretEnvironmentVariables
    )
    const rest = redactSnapshot({
        name: row.name,
        description: row.description,
        type: row.type,
        providerId: row.providerId,
        providerConfig: row.providerConfig ?? null,
        builderId: row.builderId,
        builderConfig: row.builderConfig ?? null,
        port: row.port,
        resourceLimits: row.resourceLimits ?? null,
        healthCheckPath: row.healthCheckPath,
        healthCheckInterval: row.healthCheckInterval,
        healthCheckTimeout: row.healthCheckTimeout,
        healthCheckRetries: row.healthCheckRetries,
        customDomains: row.customDomains ?? null,
        network: row.network ?? null,
        preview: row.preview ?? null,
    }) as Record<string, unknown>
    return {
        ...rest,
        environmentVariables,
        secretEnvironmentVariables: row.secretEnvironmentVariables ?? null,
    }
}

export function snapshotEnvironment(
    row: EnvironmentRow
): Record<string, unknown> {
    return redactSnapshot({
        name: row.name,
        kind: row.kind,
        description: row.description,
        isActive: row.isActive,
        rules: row.rules ?? null,
        trigger: row.trigger ?? null,
        domainConfig: row.domainConfig ?? null,
        networkConfig: row.networkConfig ?? null,
        deploymentConfig: row.deploymentConfig ?? null,
        resourceLimits: row.resourceLimits ?? null,
        previewSettings: row.previewSettings ?? null,
    }) as Record<string, unknown>
}

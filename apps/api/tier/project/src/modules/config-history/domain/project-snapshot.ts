import type {
    projects,
    serviceDependencies,
    services,
} from '@deployer/schema/global/project/deployment'
import type {
    projectDomains,
    serviceDomainMappings,
} from '@deployer/schema/global/project/domain'
import type {
    environmentVariables,
    environments,
    serviceEnvironments,
} from '@deployer/schema/global/project/environment'
import type {
    groups,
    groupSettings,
} from '@deployer/schema/global/project/group'
import type { groupDependencies } from '@deployer/schema/global/project/group-dependencies'
import type { serviceReleasePolicies } from '@deployer/schema/global/project/release-policy'
import type { serviceSettings } from '@deployer/schema/global/project/service-settings'

import {
    diffSnapshots,
    isRedacted,
    redactedValue,
    redactEnvironmentMap,
    redactSnapshot,
    snapshotHash,
    type ConfigDiffChange,
} from './config-snapshot'
import { snapshotProject } from './config-snapshots'

/**
 * Project-wide time machine snapshot (I05-5).
 *
 * A snapshot is a canonical, REDACTED map of every project-owned config
 * surface: project settings, the group tree + settings + group dependencies,
 * environments + service links + env variable rows, services + dependencies +
 * release policies + per-service settings, project domains + service domain
 * mappings, and project-owned preview config (service preview templates,
 * environment preview settings, preview-only variable overrides).
 *
 * Records are keyed by row id so diffs address a resource by identity, not by
 * array index, and restore keeps ids stable. All secrets are redacted through
 * the PROJ-029 policy (`redacted:sha256:<hash>`); restore keeps those leaves at
 * their live value and reports them as `skippedSecrets`.
 *
 * Fleet-owned preview runtime rows (`pull_request_previews`,
 * `preview_secret_bindings`, `preview_dependency_bindings`,
 * `preview_protection_bindings`) are NOT copied or restored here — the project
 * service does not own those tables. The preview config the project owns IS
 * captured.
 */
export const PROJECT_SNAPSHOT_VERSION = 1 as const

export type ProjectSnapshotDocument = {
    version: typeof PROJECT_SNAPSHOT_VERSION
    project: Record<string, unknown>
    groups: Record<string, Record<string, unknown>>
    groupSettings: Record<string, Record<string, unknown>>
    groupDependencies: Record<string, Record<string, unknown>>
    environments: Record<string, Record<string, unknown>>
    serviceEnvironments: Record<string, Record<string, unknown>>
    environmentVariables: Record<string, Record<string, unknown>>
    services: Record<string, Record<string, unknown>>
    serviceDependencies: Record<string, Record<string, unknown>>
    serviceReleasePolicies: Record<string, Record<string, unknown>>
    serviceSettings: Record<string, Record<string, unknown>>
    projectDomains: Record<string, Record<string, unknown>>
    serviceDomainMappings: Record<string, Record<string, unknown>>
    previews: {
        serviceTemplates: Record<string, unknown>
        environmentSettings: Record<string, unknown>
        variables: Record<string, { isPreview: boolean; previewValue: unknown }>
    }
}

export type ProjectSnapshotSourceData = {
    project: typeof projects.$inferSelect
    groups: (typeof groups.$inferSelect)[]
    groupSettings: (typeof groupSettings.$inferSelect)[]
    groupDependencies: (typeof groupDependencies.$inferSelect)[]
    environments: (typeof environments.$inferSelect)[]
    serviceEnvironments: (typeof serviceEnvironments.$inferSelect)[]
    environmentVariables: (typeof environmentVariables.$inferSelect)[]
    services: (typeof services.$inferSelect)[]
    serviceDependencies: (typeof serviceDependencies.$inferSelect)[]
    serviceReleasePolicies: (typeof serviceReleasePolicies.$inferSelect)[]
    serviceSettings: (typeof serviceSettings.$inferSelect)[]
    projectDomains: (typeof projectDomains.$inferSelect)[]
    serviceDomainMappings: (typeof serviceDomainMappings.$inferSelect)[]
}

export const PROJECT_DIFF_SECTIONS = [
    'project',
    'groups',
    'environments',
    'services',
    'dependencies',
    'domains',
    'previews',
] as const
export type ProjectDiffSection = (typeof PROJECT_DIFF_SECTIONS)[number]

export type ProjectSnapshotDiff = {
    changes: ConfigDiffChange[]
    sections: Record<ProjectDiffSection, ConfigDiffChange[]>
    sectionCounts: Record<ProjectDiffSection, number>
}

/** Same key policy as `config-snapshot.ts` (duplicated on purpose; this is additive). */
const SECRET_KEY =
    /(secret|password|passwd|token|api[-_]?key|private[-_]?key|credential|webhook[-_]?url|authorization)/i

function looksSecret(key: string): boolean {
    return SECRET_KEY.test(key)
}

/** Full service config surface captured by the time machine (preview lives in `previews`). */
const SERVICE_FIELDS = [
    'name',
    'description',
    'type',
    'providerId',
    'providerConfig',
    'builderId',
    'builderConfig',
    'port',
    'processes',
    'portMappings',
    'sidecars',
    'configFiles',
    'resourceLimits',
    'replicas',
    'restartPolicy',
    'healthCheckPath',
    'healthCheckInterval',
    'healthCheckTimeout',
    'healthCheckRetries',
    'healthCheckMethod',
    'healthCheckScheme',
    'healthCheckHost',
    'healthCheckPort',
    'healthCheckStartPeriod',
    'healthCheckExpectedStatus',
    'healthCheckExpectedText',
    'healthCheckCommand',
    'deploymentRetention',
    'traefikConfig',
    'customDomains',
    'network',
    'implementsContract',
    'isActive',
    'metadata',
    'environmentVariableScopes',
] as const

const ENVIRONMENT_FIELDS = [
    'name',
    'slug',
    'description',
    'type',
    'kind',
    'rules',
    'trigger',
    'isActive',
    'domainConfig',
    'networkConfig',
    'deploymentConfig',
    'resourceLimits',
    'metadata',
] as const

function byId<T extends { id: string }>(rows: readonly T[]): T[] {
    return [...rows].sort((left, right) => left.id.localeCompare(right.id))
}

function isRecord(value: unknown): value is Record<string, unknown> {
    return value !== null && typeof value === 'object' && !Array.isArray(value)
}

function keyed<T extends { id: string }>(
    rows: readonly T[],
    map: (row: T) => Record<string, unknown>
): Record<string, Record<string, unknown>> {
    return Object.fromEntries(byId(rows).map((row) => [row.id, map(row)]))
}

function redactedEnvValue(
    key: string,
    value: string,
    isSecret: boolean
): string {
    return isSecret || looksSecret(key) ? redactedValue(value) : value
}

/**
 * Build the canonical redacted snapshot from live rows. Pure: no DB, no clock.
 * `capturedAt` is stored on the snapshot row, not inside the hashed document.
 */
export function buildProjectSnapshot(
    source: ProjectSnapshotSourceData
): ProjectSnapshotDocument {
    const project = snapshotProject(source.project)

    const groups = keyed(
        source.groups,
        (row) =>
            redactSnapshot({
                id: row.id,
                parentId: row.parentId ?? null,
                projectId: row.projectId ?? null,
                isRoot: row.projectId === source.project.id,
                name: row.name,
                slug: row.slug,
                description: row.description ?? null,
                reserved: row.reserved,
            }) as Record<string, unknown>
    )

    const groupSettings = keyed(source.groupSettings, (row) => {
        const value =
            looksSecret(row.key) &&
            row.value !== null &&
            row.value !== undefined
                ? redactedValue(row.value)
                : redactSnapshot(row.value)
        return redactSnapshot({
            id: row.id,
            groupId: row.groupId,
            key: row.key,
            value,
            enforced: row.enforced,
            envKind: row.envKind ?? null,
        }) as Record<string, unknown>
    })

    const groupDependencies = keyed(
        source.groupDependencies,
        (row) =>
            redactSnapshot({
                id: row.id,
                groupId: row.groupId,
                dependsOnGroupId: row.dependsOnGroupId ?? null,
                dependsOnServiceId: row.dependsOnServiceId ?? null,
                isRequired: row.isRequired,
            }) as Record<string, unknown>
    )

    const environments = keyed(source.environments, (row) => {
        const entry: Record<string, unknown> = { id: row.id }
        for (const field of ENVIRONMENT_FIELDS) {
            entry[field] = (row as Record<string, unknown>)[field] ?? null
        }
        return redactSnapshot(entry) as Record<string, unknown>
    })

    const serviceEnvironments = keyed(
        source.serviceEnvironments,
        (row) =>
            redactSnapshot({
                id: row.id,
                serviceId: row.serviceId,
                environmentId: row.environmentId,
                isEnabled: row.isEnabled,
                overrides: row.overrides ?? null,
            }) as Record<string, unknown>
    )

    const environmentVariables = keyed(source.environmentVariables, (row) => ({
        id: row.id,
        environmentId: row.environmentId,
        serviceId: row.serviceId ?? null,
        key: row.key,
        value: redactedEnvValue(row.key, row.value, row.isSecret),
        isSecret: row.isSecret,
        description: row.description ?? null,
        category: row.category ?? null,
        isDynamic: row.isDynamic,
        template: row.template ?? null,
        resolutionStatus: row.resolutionStatus ?? null,
        resolutionError: row.resolutionError ?? null,
        references: row.references ?? null,
    }))

    const services = keyed(source.services, (row) => {
        const entry: Record<string, unknown> = {
            id: row.id,
            groupId: row.groupId ?? null,
        }
        for (const field of SERVICE_FIELDS) {
            entry[field] = (row as Record<string, unknown>)[field] ?? null
        }
        const rest = redactSnapshot(entry) as Record<string, unknown>
        const environmentVariables = redactEnvironmentMap(
            row.environmentVariables ?? null,
            row.secretEnvironmentVariables
        )
        // Env map values under a secret-looking KEY are also redacted by name.
        const redactedMap =
            environmentVariables === null
                ? null
                : Object.fromEntries(
                      Object.entries(environmentVariables).map(
                          ([key, value]) => [
                              key,
                              looksSecret(key) ? redactedValue(value) : value,
                          ]
                      )
                  )
        return {
            ...rest,
            environmentVariables: redactedMap,
            secretEnvironmentVariables: row.secretEnvironmentVariables ?? null,
        }
    })

    const serviceDependencies = keyed(
        source.serviceDependencies,
        (row) =>
            redactSnapshot({
                id: row.id,
                serviceId: row.serviceId,
                dependsOnServiceId: row.dependsOnServiceId,
                isRequired: row.isRequired,
                targetConfig: row.targetConfig,
            }) as Record<string, unknown>
    )

    const serviceReleasePolicies = Object.fromEntries(
        [...source.serviceReleasePolicies]
            .sort((left, right) =>
                left.serviceId.localeCompare(right.serviceId)
            )
            .map((row) => [
                row.serviceId,
                redactSnapshot({
                    id: row.id,
                    serviceId: row.serviceId,
                    policy: row.policy ?? null,
                }) as Record<string, unknown>,
            ])
    )

    const serviceSettings = keyed(
        source.serviceSettings,
        (row) =>
            redactSnapshot({
                id: row.id,
                serviceId: row.serviceId,
                key: row.key,
                envKind: row.envKind ?? null,
                value: row.value,
            }) as Record<string, unknown>
    )

    const projectDomains = keyed(
        source.projectDomains,
        (row) =>
            redactSnapshot({
                id: row.id,
                domain: row.domain,
                verificationStatus: row.verificationStatus,
                verificationMethod: row.verificationMethod,
                verificationToken: row.verificationToken,
                allowedSubdomains: row.allowedSubdomains,
                isPrimary: row.isPrimary,
                metadata: row.metadata ?? null,
            }) as Record<string, unknown>
    )

    const serviceDomainMappings = keyed(
        source.serviceDomainMappings,
        (row) =>
            redactSnapshot({
                id: row.id,
                serviceId: row.serviceId,
                projectDomainId: row.projectDomainId,
                subdomain: row.subdomain ?? null,
                basePath: row.basePath ?? null,
                isPrimary: row.isPrimary,
                sslEnabled: row.sslEnabled,
                sslProvider: row.sslProvider,
                metadata: row.metadata ?? null,
            }) as Record<string, unknown>
    )

    const sortedServices = [...source.services].sort((left, right) =>
        left.id.localeCompare(right.id)
    )
    const serviceTemplates = Object.fromEntries(
        sortedServices.map((row) => [
            row.id,
            redactSnapshot(row.preview ?? null),
        ])
    )
    const sortedEnvironments = [...source.environments].sort((left, right) =>
        left.id.localeCompare(right.id)
    )
    const environmentSettings = Object.fromEntries(
        sortedEnvironments.map((row) => [
            row.id,
            redactSnapshot(row.previewSettings ?? null),
        ])
    )
    const variables = Object.fromEntries(
        [...source.environmentVariables]
            .filter((row) => row.isPreview || row.previewValue !== null)
            .sort((left, right) => left.id.localeCompare(right.id))
            .map((row) => [
                row.id,
                {
                    isPreview: row.isPreview,
                    previewValue:
                        row.previewValue === null
                            ? null
                            : redactedValue(row.previewValue),
                },
            ])
    )

    return {
        version: PROJECT_SNAPSHOT_VERSION,
        project,
        groups,
        groupSettings,
        groupDependencies,
        environments,
        serviceEnvironments,
        environmentVariables,
        services,
        serviceDependencies,
        serviceReleasePolicies,
        serviceSettings,
        projectDomains,
        serviceDomainMappings,
        previews: {
            serviceTemplates,
            environmentSettings,
            variables,
        },
    }
}

/** Structural guard for a snapshot loaded from JSONB (version + section shapes). */
export function isProjectSnapshotDocument(
    value: unknown
): value is ProjectSnapshotDocument {
    if (!isRecord(value) || value.version !== PROJECT_SNAPSHOT_VERSION)
        return false
    const recordOfRecords = (entry: unknown): boolean =>
        isRecord(entry) && Object.values(entry).every((item) => isRecord(item))
    return (
        isRecord(value.project) &&
        recordOfRecords(value.groups) &&
        recordOfRecords(value.groupSettings) &&
        recordOfRecords(value.groupDependencies) &&
        recordOfRecords(value.environments) &&
        recordOfRecords(value.serviceEnvironments) &&
        recordOfRecords(value.environmentVariables) &&
        recordOfRecords(value.services) &&
        recordOfRecords(value.serviceDependencies) &&
        recordOfRecords(value.serviceReleasePolicies) &&
        recordOfRecords(value.serviceSettings) &&
        recordOfRecords(value.projectDomains) &&
        recordOfRecords(value.serviceDomainMappings) &&
        isRecord(value.previews) &&
        isRecord(value.previews.serviceTemplates) &&
        isRecord(value.previews.environmentSettings) &&
        isRecord(value.previews.variables)
    )
}

/** Hash of a project snapshot (stable canonical JSON through the shared helper). */
export function projectSnapshotHash(snapshot: ProjectSnapshotDocument): string {
    return snapshotHash(snapshot)
}

/** Section a dotted diff path belongs to. */
export function projectDiffSectionForPath(path: string): ProjectDiffSection {
    const root = path.split('.')[0] ?? ''
    if (root === 'project') return 'project'
    if (root === 'groups' || root === 'groupSettings') return 'groups'
    if (root === 'serviceDependencies' || root === 'groupDependencies') {
        return 'dependencies'
    }
    if (
        root === 'environments' ||
        root === 'serviceEnvironments' ||
        root === 'environmentVariables'
    ) {
        return 'environments'
    }
    if (
        root === 'services' ||
        root === 'serviceReleasePolicies' ||
        root === 'serviceSettings'
    ) {
        return 'services'
    }
    if (root === 'projectDomains' || root === 'serviceDomainMappings') {
        return 'domains'
    }
    if (root === 'previews') return 'previews'
    return 'project'
}

/** Field-level diff grouped by the domain section the path belongs to. */
export function diffProjectSnapshots(
    before: ProjectSnapshotDocument,
    after: ProjectSnapshotDocument
): ProjectSnapshotDiff {
    const changes = diffSnapshots(before, after)
    const sections = Object.fromEntries(
        PROJECT_DIFF_SECTIONS.map((section) => [
            section,
            [] as ConfigDiffChange[],
        ])
    ) as Record<ProjectDiffSection, ConfigDiffChange[]>
    for (const change of changes) {
        sections[projectDiffSectionForPath(change.path)].push(change)
    }
    return {
        changes,
        sections,
        sectionCounts: Object.fromEntries(
            PROJECT_DIFF_SECTIONS.map((section) => [
                section,
                sections[section].length,
            ])
        ) as Record<ProjectDiffSection, number>,
    }
}

/** Paths in a snapshot whose value is redacted and therefore not restorable. */
export function projectSnapshotRedactedPaths(
    snapshot: ProjectSnapshotDocument
): string[] {
    const out: string[] = []
    const walk = (value: unknown, path: string): void => {
        if (isRedacted(value)) {
            out.push(path)
            return
        }
        if (Array.isArray(value)) {
            value.forEach((entry, index) => {
                walk(entry, `${path}[${String(index)}]`)
            })
            return
        }
        if (isRecord(value)) {
            for (const [key, entry] of Object.entries(value)) {
                walk(entry, path === '' ? key : `${path}.${key}`)
            }
        }
    }
    walk(snapshot, '')
    return out.sort()
}

export type ProjectRestorePreview = {
    changes: ConfigDiffChange[]
    sections: Record<ProjectDiffSection, ConfigDiffChange[]>
    sectionCounts: Record<ProjectDiffSection, number>
    keys: { key: string; kind: ConfigDiffChange['kind'] }[]
    skippedSecrets: string[]
    unchanged: boolean
}

/** Pure preview: what restoring `target` over `current` would change. */
export function previewProjectSnapshotRestore(
    current: ProjectSnapshotDocument,
    target: ProjectSnapshotDocument
): ProjectRestorePreview {
    const diff = diffProjectSnapshots(current, target)
    return {
        changes: diff.changes,
        sections: diff.sections,
        sectionCounts: diff.sectionCounts,
        keys: diff.changes.map((change) => ({
            key: change.path,
            kind: change.kind,
        })),
        skippedSecrets: projectSnapshotRedactedPaths(target),
        unchanged: diff.changes.length === 0,
    }
}

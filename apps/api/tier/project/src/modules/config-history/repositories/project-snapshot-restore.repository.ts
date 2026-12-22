import { and, eq, inArray, notInArray } from 'drizzle-orm'
import { Context, Effect } from 'effect'

import {
    projects,
    serviceDependencies,
    services,
} from '@deployer/schema/global/project/deployment'
import {
    projectDomains,
    serviceDomainMappings,
} from '@deployer/schema/global/project/domain'
import {
    environmentVariables,
    environments,
    serviceEnvironments,
} from '@deployer/schema/global/project/environment'
import {
    groups,
    groupSettings,
} from '@deployer/schema/global/project/group'
import { groupDependencies } from '@deployer/schema/global/project/group-dependencies'
import { serviceReleasePolicies } from '@deployer/schema/global/project/release-policy'
import { serviceSettings } from '@deployer/schema/global/project/service-settings'
import type { GlobalDatabase } from '@deployer/shared/core/modules/database/global/global-database/global-database.service'
import { StorageFailure } from '@deployer/shared/core/modules/database/storage'

import { ProjectDb } from '@project/core/database/project-db'

import { restoreWithRedaction } from '../domain/config-snapshot'
import {
    projectSnapshotRedactedPaths,
    type ProjectSnapshotDocument,
} from '../domain/project-snapshot'
import {
    ProjectRestoreConflict,
    ProjectSnapshotInvalid,
} from '../domain/project-time-machine.errors'

import { groupsInProjectSubtree } from './project-snapshot.repository'

export type ProjectSnapshotRestoreInput = {
    organizationId: string
    projectId: string
    actorId: string
    target: ProjectSnapshotDocument
}

export type ProjectSnapshotRestoreOutcome = {
    applied: Record<string, number>
    skippedSecrets: string[]
    skippedRemovals: string[]
    appliedAt: string
}

function isRecord(value: unknown): value is Record<string, unknown> {
    return value !== null && typeof value === 'object' && !Array.isArray(value)
}

function asRecord(value: unknown): Record<string, unknown> {
    return isRecord(value) ? value : {}
}

/** Coerce a snapshot leaf to text only when it is a primitive; never `[object Object]`. */
function textOf(value: unknown, fallback = ''): string {
    if (
        typeof value === 'string' ||
        typeof value === 'number' ||
        typeof value === 'boolean' ||
        typeof value === 'bigint'
    ) {
        return String(value)
    }
    return fallback
}

/**
 * Apply a stored redacted target record over the live raw record using the
 * PROJ-029 restore rule: redacted leaves keep the live value, everything else
 * comes from the snapshot (including key removals).
 */
function restoreRecord(
    target: Record<string, unknown>,
    current: Record<string, unknown> | null
): Record<string, unknown> {
    return asRecord(restoreWithRedaction(target, current ?? {}))
}

function sanitizeEnvMap(value: unknown): Record<string, string> | null {
    if (!isRecord(value)) return null
    const entries = Object.entries(value).filter(
        (entry): entry is [string, string] =>
            typeof entry[1] === 'string' && entry[1] !== ''
    )
    return Object.fromEntries(entries)
}

const SERVICE_DB_FIELDS = [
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
    'environmentVariables',
    'secretEnvironmentVariables',
] as const

const ENVIRONMENT_DB_FIELDS = [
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

function currentServiceRecord(
    row: typeof services.$inferSelect
): Record<string, unknown> {
    const rec: Record<string, unknown> = {
        id: row.id,
        groupId: row.groupId ?? null,
    }
    for (const field of SERVICE_DB_FIELDS) {
        rec[field] = (row as Record<string, unknown>)[field] ?? null
    }
    return rec
}

function currentEnvironmentRecord(
    row: typeof environments.$inferSelect
): Record<string, unknown> {
    const rec: Record<string, unknown> = { id: row.id }
    for (const field of ENVIRONMENT_DB_FIELDS) {
        rec[field] = (row as Record<string, unknown>)[field] ?? null
    }
    return rec
}

function orderingByParent<T extends Record<string, unknown>>(
    entries: readonly T[]
): T[] {
    const pending = [...entries]
    const placed = new Set<string>()
    const out: T[] = []
    while (pending.length > 0) {
        const index = pending.findIndex((entry) => {
            const parentId = entry.parentId
            return (
                parentId === null ||
                parentId === undefined ||
                placed.has(textOf(parentId)) ||
                !pending.some((candidate) => candidate.id === parentId)
            )
        })
        if (index === -1) break
        const [entry] = pending.splice(index, 1)
        if (!entry) break
        placed.add(String(entry.id))
        out.push(entry)
    }
    return [...out, ...pending]
}

function hasRedactedLeaf(value: unknown): boolean {
    if (typeof value === 'string' && value.startsWith('redacted:sha256:'))
        return true
    if (Array.isArray(value)) return value.some(hasRedactedLeaf)
    if (isRecord(value)) return Object.values(value).some(hasRedactedLeaf)
    return false
}

/**
 * Feature-owned live restore adapter (I05-5).
 *
 * The manifest/config-repo writer only covers the manifest document subset and
 * its manifest format cannot carry env variable rows, domain mappings, group
 * settings or per-resource redaction leaves. This adapter writes the whole
 * project-owned snapshot in ONE ProjectDb transaction, mirroring the manifest
 * writer's semantics:
 * - redacted leaves keep the live value (skippedSecrets reports them);
 * - resources added after the snapshot are not deleted (skippedRemovals reports
 *   them — removal never deletes, same rule as manifest apply);
 * - child config collections (dependencies, settings, variable rows, release
 *   policies, domain mappings) are restored to the snapshot's exact set.
 *
 * Fleet-owned preview runtime/binding rows are never touched.
 */
class ProjectSnapshotRestorePortImpl {
    restore(input: ProjectSnapshotRestoreInput) {
        return Effect.gen(function* () {
            const database = yield* ProjectDb
            const skippedSecrets = projectSnapshotRedactedPaths(input.target)

            const run = database.transaction(
                Effect.gen(function* () {
                    const internal = yield* database.use(async (tx) => {
                        const result = await applyRestore(
                            tx,
                            input,
                            skippedSecrets
                        )
                        return result
                    })
                    if (internal.conflict) {
                        return yield* Effect.fail(
                            new ProjectRestoreConflict({
                                code: 'restore_conflict',
                                reason: internal.conflict.reason,
                            })
                        )
                    }
                    return internal.outcome
                })
            )

            return yield* run.pipe(
                Effect.mapError((error) =>
                    error instanceof ProjectRestoreConflict ||
                    error instanceof ProjectSnapshotInvalid
                        ? error
                        : new StorageFailure({ cause: error })
                )
            )
        })
    }
}

type RestoreTxResult =
    | { conflict: { reason: string }; outcome: null }
    | {
          conflict: null
          outcome: ProjectSnapshotRestoreOutcome
      }

async function applyRestore(
    tx: GlobalDatabase,
    input: ProjectSnapshotRestoreInput,
    skippedSecrets: string[]
): Promise<RestoreTxResult> {
    const { organizationId, projectId, actorId } = input
    const target = input.target
    const version: unknown = target.version
    if (version !== 1) {
        throw new ProjectSnapshotInvalid({
            code: 'snapshot_invalid',
            reason: `Unsupported project snapshot version "${String(version)}"`,
        })
    }

    const [projectRow] = await tx
        .select()
        .from(projects)
        .where(
            and(
                eq(projects.id, projectId),
                eq(projects.organizationId, organizationId)
            )
        )
        .limit(1)
    if (!projectRow) {
        return {
            conflict: {
                reason: 'the project no longer exists in this organization',
            },
            outcome: null,
        }
    }

    const now = new Date()
    const applied: Record<string, number> = {}
    const bump = (key: string, by = 1) => {
        applied[key] = (applied[key] ?? 0) + by
    }
    const skippedRemovals: string[] = []

    // ─── project ────────────────────────────────────────────────────────────
    const projectCurrent = {
        name: projectRow.name,
        description: projectRow.description,
        baseDomain: projectRow.baseDomain,
        network: projectRow.network ?? null,
        settings: projectRow.settings ?? null,
    }
    const projectRestored = restoreRecord(
        asRecord(target.project),
        projectCurrent
    )
    await tx
        .update(projects)
        .set({
            name:
                typeof projectRestored.name === 'string'
                    ? projectRestored.name
                    : projectRow.name,
            description:
                typeof projectRestored.description === 'string' ||
                projectRestored.description === null
                    ? (projectRestored.description)
                    : projectRow.description,
            baseDomain:
                typeof projectRestored.baseDomain === 'string' ||
                projectRestored.baseDomain === null
                    ? (projectRestored.baseDomain)
                    : projectRow.baseDomain,
            network: (projectRestored.network ?? null) as never,
            settings: (projectRestored.settings ?? null) as never,
            updatedAt: now,
        })
        .where(
            and(
                eq(projects.id, projectId),
                eq(projects.organizationId, organizationId)
            )
        )
    bump('project')

    // ─── current rows (raw, for redaction-preserving restores) ──────────────
    const allGroups = await tx
        .select()
        .from(groups)
        .where(eq(groups.organizationId, organizationId))
    const liveGroups = groupsInProjectSubtree(allGroups, projectId)
    const liveGroupIds = liveGroups.map((row) => row.id)
    const liveGroupById = new Map(allGroups.map((row) => [row.id, row]))

    const liveServices = await tx
        .select()
        .from(services)
        .where(
            and(
                eq(services.projectId, projectId),
                eq(services.organizationId, organizationId)
            )
        )
    const liveServiceById = new Map(liveServices.map((row) => [row.id, row]))
    const liveServiceIds = liveServices.map((row) => row.id)

    const liveEnvironments = await tx
        .select()
        .from(environments)
        .where(
            and(
                eq(environments.projectId, projectId),
                eq(environments.organizationId, organizationId)
            )
        )
    const liveEnvironmentById = new Map(
        liveEnvironments.map((row) => [row.id, row])
    )
    const liveEnvironmentIds = liveEnvironments.map((row) => row.id)
    const targetEnvironmentIds = Object.keys(target.environments)

    const liveVariableRows =
        liveEnvironmentIds.length > 0
            ? await tx
                  .select()
                  .from(environmentVariables)
                  .where(
                      and(
                          eq(
                              environmentVariables.organizationId,
                              organizationId
                          ),
                          inArray(
                              environmentVariables.environmentId,
                              liveEnvironmentIds
                          )
                      )
                  )
            : []
    const liveVariableById = new Map(
        liveVariableRows.map((row) => [row.id, row])
    )

    const liveDomainRows = await tx
        .select()
        .from(projectDomains)
        .where(eq(projectDomains.projectId, projectId))
    const liveDomainById = new Map(liveDomainRows.map((row) => [row.id, row]))
    const liveDomainIds = liveDomainRows.map((row) => row.id)
    const targetDomainIds = Object.keys(target.projectDomains)

    const liveGroupSettingRows =
        liveGroupIds.length > 0
            ? await tx
                  .select()
                  .from(groupSettings)
                  .where(inArray(groupSettings.groupId, liveGroupIds))
            : []
    const liveGroupDependencyRows =
        liveGroupIds.length > 0
            ? await tx
                  .select()
                  .from(groupDependencies)
                  .where(inArray(groupDependencies.groupId, liveGroupIds))
            : []
    const liveServiceEnvRows =
        liveEnvironmentIds.length > 0
            ? await tx
                  .select()
                  .from(serviceEnvironments)
                  .where(
                      inArray(
                          serviceEnvironments.environmentId,
                          liveEnvironmentIds
                      )
                  )
            : []
    const liveDependencyRows =
        liveServiceIds.length > 0
            ? await tx
                  .select()
                  .from(serviceDependencies)
                  .where(inArray(serviceDependencies.serviceId, liveServiceIds))
            : []
    const liveReleaseRows =
        liveServiceIds.length > 0
            ? await tx
                  .select()
                  .from(serviceReleasePolicies)
                  .where(
                      inArray(serviceReleasePolicies.serviceId, liveServiceIds)
                  )
            : []
    const liveSettingRows =
        liveServiceIds.length > 0
            ? await tx
                  .select()
                  .from(serviceSettings)
                  .where(inArray(serviceSettings.serviceId, liveServiceIds))
            : []
    const liveMappingRows =
        liveDomainIds.length > 0
            ? await tx
                  .select()
                  .from(serviceDomainMappings)
                  .where(
                      inArray(
                          serviceDomainMappings.projectDomainId,
                          liveDomainIds
                      )
                  )
            : []
    const liveGroupSettingById = new Map(
        liveGroupSettingRows.map((row) => [row.id, row] as const)
    )
    const liveGroupDependencyById = new Map(
        liveGroupDependencyRows.map((row) => [row.id, row] as const)
    )
    const liveServiceEnvById = new Map(
        liveServiceEnvRows.map((row) => [row.id, row] as const)
    )
    const liveDependencyById = new Map(
        liveDependencyRows.map((row) => [row.id, row] as const)
    )
    const liveReleaseByService = new Map(
        liveReleaseRows.map((row) => [row.serviceId, row] as const)
    )
    const liveSettingById = new Map(
        liveSettingRows.map((row) => [row.id, row] as const)
    )
    const liveMappingById = new Map(
        liveMappingRows.map((row) => [row.id, row] as const)
    )

    // ─── groups ─────────────────────────────────────────────────────────────
    const targetGroups = orderingByParent(
        Object.values(target.groups).map((entry) => asRecord(entry))
    )
    const targetGroupIds = new Set(
        targetGroups.map((entry) => String(entry.id))
    )
    for (const live of liveGroups) {
        if (live.projectId !== projectId && !targetGroupIds.has(live.id)) {
            skippedRemovals.push(`group:${live.id}`)
        }
    }
    for (const entry of targetGroups) {
        const id = String(entry.id)
        const currentRow = liveGroupById.get(id)
        const currentRecord = currentRow
            ? {
                  id: currentRow.id,
                  parentId: currentRow.parentId ?? null,
                  projectId: currentRow.projectId ?? null,
                  isRoot: currentRow.projectId === projectId,
                  name: currentRow.name,
                  slug: currentRow.slug,
                  description: currentRow.description ?? null,
                  reserved: currentRow.reserved,
              }
            : null
        const restored = restoreRecord(entry, currentRecord)
        const parentId =
            typeof restored.parentId === 'string' ? restored.parentId : null
        if (currentRow) {
            await tx
                .update(groups)
                .set({
                    parentId,
                    projectId:
                        restored.isRoot === true
                            ? projectId
                            : restored.projectId === null ||
                                restored.projectId === undefined
                              ? null
                              : textOf(restored.projectId),
                    name: textOf(restored.name, currentRow.name),
                    slug: textOf(restored.slug, currentRow.slug),
                    description:
                        typeof restored.description === 'string' ||
                        restored.description === null
                            ? (restored.description)
                            : currentRow.description,
                    reserved:
                        typeof restored.reserved === 'boolean'
                            ? restored.reserved
                            : currentRow.reserved,
                    updatedAt: now,
                })
                .where(
                    and(
                        eq(groups.id, id),
                        eq(groups.organizationId, organizationId)
                    )
                )
        } else {
            await tx.insert(groups).values({
                id,
                organizationId,
                parentId,
                ownerId: projectRow.ownerId,
                name: textOf(restored.name, `group-${id}`),
                slug: textOf(restored.slug, `group-${id}`),
                description:
                    typeof restored.description === 'string'
                        ? restored.description
                        : null,
                projectId: restored.isRoot === true ? projectId : null,
                reserved: restored.reserved === true,
            })
        }
        bump('groups')
    }

    // ─── services ────────────────────────────────────────────────────────────
    const targetServices = Object.values(target.services).map((entry) =>
        asRecord(entry)
    )
    const targetServiceIdSet = new Set(
        targetServices.map((entry) => String(entry.id))
    )
    for (const live of liveServices) {
        if (!targetServiceIdSet.has(live.id)) {
            skippedRemovals.push(`service:${live.id}`)
        }
    }
    const previewTemplates = target.previews.serviceTemplates
    for (const entry of targetServices) {
        const id = String(entry.id)
        const currentRow = liveServiceById.get(id)
        const restored = restoreRecord(
            entry,
            currentRow ? currentServiceRecord(currentRow) : null
        )
        const previewTarget =
            previewTemplates[id] === undefined ? null : previewTemplates[id]
        const previewRestored =
            previewTarget === null
                ? null
                : restoreWithRedaction(
                      previewTarget,
                      currentRow?.preview ?? null
                  )
        if (restored.environmentVariables !== null) {
            restored.environmentVariables = sanitizeEnvMap(
                restored.environmentVariables
            )
        }
        if (currentRow) {
            const set: Record<string, unknown> = { preview: previewRestored }
            for (const field of SERVICE_DB_FIELDS) {
                if (field in restored) set[field] = restored[field]
            }
            if ('groupId' in restored) set.groupId = restored.groupId
            set.updatedAt = now
            await tx
                .update(services)
                .set(set)
                .where(
                    and(
                        eq(services.id, id),
                        eq(services.organizationId, organizationId)
                    )
                )
        } else {
            const insert: Record<string, unknown> = {
                id,
                organizationId,
                projectId,
                groupId: restored.groupId ?? null,
                name: textOf(restored.name, `service-${id}`),
                type: restored.type ?? 'application',
                providerId: restored.providerId ?? 'github',
                builderId: restored.builderId ?? 'dockerfile',
                preview: previewRestored,
                createdBy: projectRow.ownerId,
            }
            for (const field of SERVICE_DB_FIELDS) {
                if (field in restored) insert[field] = restored[field]
            }
            await tx.insert(services).values(insert as never)
        }
        bump('services')
    }

    // ─── group settings / dependencies ───────────────────────────────────────
    const groupIdsForDelete = [
        ...new Set([...liveGroupIds, ...targetGroups.map((e) => String(e.id))]),
    ]
    if (groupIdsForDelete.length > 0) {
        await tx
            .delete(groupSettings)
            .where(inArray(groupSettings.groupId, groupIdsForDelete))
        await tx
            .delete(groupDependencies)
            .where(inArray(groupDependencies.groupId, groupIdsForDelete))
    }
    for (const raw of Object.values(target.groupSettings)) {
        const entry = asRecord(raw)
        const id = String(entry.id)
        const current = liveGroupSettingById.get(id)
        const restored = restoreRecord(
            entry,
            current
                ? {
                      id: current.id,
                      groupId: current.groupId,
                      key: current.key,
                      value: current.value,
                      enforced: current.enforced,
                      envKind: current.envKind ?? null,
                  }
                : null
        )
        if (!current && hasRedactedLeaf(restored.value)) continue
        await tx.insert(groupSettings).values({
            id,
            groupId: String(restored.groupId),
            key: textOf(restored.key),
            value: restored.value ?? null,
            enforced: restored.enforced === true,
            envKind:
                typeof restored.envKind === 'string' ? restored.envKind : null,
        })
        bump('groupSettings')
    }
    for (const raw of Object.values(target.groupDependencies)) {
        const entry = asRecord(raw)
        const id = String(entry.id)
        const current = liveGroupDependencyById.get(id)
        const restored = restoreRecord(
            entry,
            current
                ? {
                      id: current.id,
                      groupId: current.groupId,
                      dependsOnGroupId: current.dependsOnGroupId ?? null,
                      dependsOnServiceId: current.dependsOnServiceId ?? null,
                      isRequired: current.isRequired,
                  }
                : null
        )
        await tx.insert(groupDependencies).values({
            id,
            groupId: String(restored.groupId),
            dependsOnGroupId:
                typeof restored.dependsOnGroupId === 'string'
                    ? restored.dependsOnGroupId
                    : null,
            dependsOnServiceId:
                typeof restored.dependsOnServiceId === 'string'
                    ? restored.dependsOnServiceId
                    : null,
            isRequired: restored.isRequired !== false,
        })
        bump('groupDependencies')
    }

    // ─── environments ────────────────────────────────────────────────────────
    const targetEnvironments = Object.values(target.environments).map((entry) =>
        asRecord(entry)
    )
    const targetEnvironmentIdSet = new Set(
        targetEnvironments.map((entry) => String(entry.id))
    )
    for (const live of liveEnvironments) {
        if (!targetEnvironmentIdSet.has(live.id)) {
            skippedRemovals.push(`environment:${live.id}`)
        }
    }
    const previewEnvSettings = target.previews.environmentSettings
    for (const entry of targetEnvironments) {
        const id = String(entry.id)
        const currentRow = liveEnvironmentById.get(id)
        const restored = restoreRecord(
            entry,
            currentRow ? currentEnvironmentRecord(currentRow) : null
        )
        const previewTarget =
            previewEnvSettings[id] === undefined ? null : previewEnvSettings[id]
        const previewRestored =
            previewTarget === null
                ? null
                : restoreWithRedaction(
                      previewTarget,
                      currentRow?.previewSettings ?? null
                  )
        if (currentRow) {
            const set: Record<string, unknown> = {}
            for (const field of ENVIRONMENT_DB_FIELDS) {
                if (field in restored) set[field] = restored[field]
            }
            set.previewSettings = previewRestored
            set.updatedAt = now
            await tx
                .update(environments)
                .set(set)
                .where(
                    and(
                        eq(environments.id, id),
                        eq(environments.organizationId, organizationId)
                    )
                )
        } else {
            const insert: Record<string, unknown> = {
                id,
                organizationId,
                projectId,
                createdBy: projectRow.ownerId,
                name: textOf(restored.name, `env-${id}`),
                slug: textOf(restored.slug, `env-${id}`),
                type: restored.type ?? 'development',
                kind: restored.kind ?? 'stable',
                previewSettings: previewRestored,
            }
            for (const field of ENVIRONMENT_DB_FIELDS) {
                if (
                    field in restored &&
                    field !== 'name' &&
                    field !== 'slug' &&
                    field !== 'type' &&
                    field !== 'kind'
                ) {
                    insert[field] = restored[field]
                }
            }
            await tx.insert(environments).values(insert as never)
        }
        bump('environments')
    }

    // ─── service environments / variables ───────────────────────────────────
    const envIdsForDelete = [
        ...new Set([...liveEnvironmentIds, ...targetEnvironmentIds]),
    ]
    if (envIdsForDelete.length > 0) {
        await tx
            .delete(serviceEnvironments)
            .where(inArray(serviceEnvironments.environmentId, envIdsForDelete))
        await tx
            .delete(environmentVariables)
            .where(inArray(environmentVariables.environmentId, envIdsForDelete))
    }
    for (const raw of Object.values(target.serviceEnvironments)) {
        const entry = asRecord(raw)
        const id = String(entry.id)
        const current = liveServiceEnvById.get(id)
        const restored = restoreRecord(
            entry,
            current
                ? {
                      id: current.id,
                      serviceId: current.serviceId,
                      environmentId: current.environmentId,
                      isEnabled: current.isEnabled,
                      overrides: current.overrides ?? null,
                  }
                : null
        )
        await tx.insert(serviceEnvironments).values({
            id,
            serviceId: String(restored.serviceId),
            environmentId: String(restored.environmentId),
            isEnabled: restored.isEnabled !== false,
            overrides: (restored.overrides ?? null) as never,
        })
        bump('serviceEnvironments')
    }
    const previewVariables = target.previews.variables
    for (const raw of Object.values(target.environmentVariables)) {
        const entry = asRecord(raw)
        const id = String(entry.id)
        const current = liveVariableById.get(id)
        const restored = restoreRecord(
            entry,
            current
                ? {
                      id: current.id,
                      environmentId: current.environmentId,
                      serviceId: current.serviceId ?? null,
                      key: current.key,
                      value: current.value,
                      isSecret: current.isSecret,
                      description: current.description ?? null,
                      category: current.category ?? null,
                      isDynamic: current.isDynamic,
                      template: current.template ?? null,
                      resolutionStatus: current.resolutionStatus ?? null,
                      resolutionError: current.resolutionError ?? null,
                      references: current.references ?? null,
                  }
                : null
        )
        if (typeof restored.value !== 'string') continue
        const previewTarget = previewVariables[id]
        const previewRestored = previewTarget
            ? restoreRecord(
                  previewTarget,
                  current
                      ? {
                            isPreview: current.isPreview,
                            previewValue: current.previewValue ?? null,
                        }
                      : null
              )
            : { isPreview: false, previewValue: null }
        await tx.insert(environmentVariables).values({
            id,
            organizationId,
            environmentId: String(restored.environmentId),
            serviceId:
                typeof restored.serviceId === 'string'
                    ? restored.serviceId
                    : null,
            key: textOf(restored.key),
            value: restored.value,
            isSecret: restored.isSecret === true,
            previewValue:
                typeof previewRestored.previewValue === 'string'
                    ? previewRestored.previewValue
                    : null,
            isPreview: previewRestored.isPreview === true,
            description:
                typeof restored.description === 'string'
                    ? restored.description
                    : null,
            category:
                typeof restored.category === 'string'
                    ? restored.category
                    : null,
            isDynamic: restored.isDynamic === true,
            template:
                typeof restored.template === 'string'
                    ? restored.template
                    : null,
            resolutionStatus: (typeof restored.resolutionStatus === 'string'
                ? restored.resolutionStatus
                : null) as never,
            resolutionError:
                typeof restored.resolutionError === 'string'
                    ? restored.resolutionError
                    : null,
            references: (restored.references ?? null) as never,
            createdBy: projectRow.ownerId,
        })
        bump('environmentVariables')
    }

    // ─── dependencies / release policies / service settings ──────────────────
    const serviceIdsForDelete = [
        ...new Set([
            ...liveServiceIds,
            ...targetServices.map((e) => String(e.id)),
        ]),
    ]
    if (serviceIdsForDelete.length > 0) {
        await tx
            .delete(serviceDependencies)
            .where(inArray(serviceDependencies.serviceId, serviceIdsForDelete))
        await tx
            .delete(serviceReleasePolicies)
            .where(
                inArray(serviceReleasePolicies.serviceId, serviceIdsForDelete)
            )
        await tx
            .delete(serviceSettings)
            .where(inArray(serviceSettings.serviceId, serviceIdsForDelete))
    }
    for (const raw of Object.values(target.serviceDependencies)) {
        const entry = asRecord(raw)
        const id = String(entry.id)
        const current = liveDependencyById.get(id)
        const restored = restoreRecord(
            entry,
            current
                ? {
                      id: current.id,
                      serviceId: current.serviceId,
                      dependsOnServiceId: current.dependsOnServiceId,
                      isRequired: current.isRequired,
                      targetConfig: current.targetConfig,
                  }
                : null
        )
        await tx.insert(serviceDependencies).values({
            id,
            serviceId: String(restored.serviceId),
            dependsOnServiceId: String(restored.dependsOnServiceId),
            isRequired: restored.isRequired !== false,
            targetConfig: (restored.targetConfig ?? undefined) as never,
        })
        bump('serviceDependencies')
    }
    for (const raw of Object.values(target.serviceReleasePolicies)) {
        const entry = asRecord(raw)
        const id = String(entry.id)
        const serviceId = String(entry.serviceId)
        const current = liveReleaseByService.get(serviceId)
        const restored = restoreRecord(
            {
                id,
                serviceId,
                policy: entry.policy,
            },
            current
                ? {
                      id: current.id,
                      serviceId: current.serviceId,
                      policy: current.policy,
                  }
                : null
        )
        await tx.insert(serviceReleasePolicies).values({
            id,
            serviceId,
            policy: restored.policy ?? {},
            updatedBy: actorId,
        })
        bump('serviceReleasePolicies')
    }
    for (const raw of Object.values(target.serviceSettings)) {
        const entry = asRecord(raw)
        const id = String(entry.id)
        const current = liveSettingById.get(id)
        const restored = restoreRecord(
            entry,
            current
                ? {
                      id: current.id,
                      serviceId: current.serviceId,
                      key: current.key,
                      envKind: current.envKind ?? null,
                      value: current.value,
                  }
                : null
        )
        if (!current && hasRedactedLeaf(restored.value)) continue
        await tx.insert(serviceSettings).values({
            id,
            serviceId: String(restored.serviceId),
            key: textOf(restored.key),
            envKind:
                typeof restored.envKind === 'string' ? restored.envKind : null,
            value: restored.value ?? null,
        })
        bump('serviceSettings')
    }

    // ─── project domains / service domain mappings ───────────────────────────
    if (targetDomainIds.length === 0) {
        await tx
            .delete(projectDomains)
            .where(eq(projectDomains.projectId, projectId))
    } else {
        await tx
            .delete(projectDomains)
            .where(
                and(
                    eq(projectDomains.projectId, projectId),
                    notInArray(projectDomains.id, targetDomainIds)
                )
            )
    }
    for (const raw of Object.values(target.projectDomains)) {
        const entry = asRecord(raw)
        const id = String(entry.id)
        const currentRow = liveDomainById.get(id)
        const restored = restoreRecord(
            entry,
            currentRow
                ? {
                      id: currentRow.id,
                      domain: currentRow.domain,
                      verificationStatus: currentRow.verificationStatus,
                      verificationMethod: currentRow.verificationMethod,
                      verificationToken: currentRow.verificationToken,
                      allowedSubdomains: currentRow.allowedSubdomains,
                      isPrimary: currentRow.isPrimary,
                      metadata: currentRow.metadata ?? null,
                  }
                : null
        )
        const verificationToken =
            typeof restored.verificationToken === 'string'
                ? restored.verificationToken
                : ''
        if (currentRow) {
            await tx
                .update(projectDomains)
                .set({
                    domain: textOf(restored.domain, currentRow.domain),
                    verificationStatus: (restored.verificationStatus ??
                        currentRow.verificationStatus) as never,
                    verificationMethod: (restored.verificationMethod ??
                        currentRow.verificationMethod) as never,
                    verificationToken,
                    allowedSubdomains: Array.isArray(restored.allowedSubdomains)
                        ? (restored.allowedSubdomains as string[])
                        : currentRow.allowedSubdomains,
                    isPrimary:
                        typeof restored.isPrimary === 'boolean'
                            ? restored.isPrimary
                            : currentRow.isPrimary,
                    metadata: (restored.metadata ?? {}) as never,
                    updatedAt: now,
                })
                .where(eq(projectDomains.id, id))
        } else {
            await tx.insert(projectDomains).values({
                id,
                projectId,
                domain: textOf(restored.domain, `restored-${id}`),
                verificationToken,
                allowedSubdomains: Array.isArray(restored.allowedSubdomains)
                    ? (restored.allowedSubdomains as string[])
                    : [],
                isPrimary: restored.isPrimary === true,
                metadata: (restored.metadata ?? {}) as never,
            })
        }
        bump('projectDomains')
    }
    const domainIdsForDelete = [
        ...new Set([...liveDomainIds, ...targetDomainIds]),
    ]
    if (domainIdsForDelete.length > 0) {
        await tx
            .delete(serviceDomainMappings)
            .where(
                inArray(
                    serviceDomainMappings.projectDomainId,
                    domainIdsForDelete
                )
            )
    }
    for (const raw of Object.values(target.serviceDomainMappings)) {
        const entry = asRecord(raw)
        const id = String(entry.id)
        const current = liveMappingById.get(id)
        const restored = restoreRecord(
            entry,
            current
                ? {
                      id: current.id,
                      serviceId: current.serviceId,
                      projectDomainId: current.projectDomainId,
                      subdomain: current.subdomain ?? null,
                      basePath: current.basePath ?? null,
                      isPrimary: current.isPrimary,
                      sslEnabled: current.sslEnabled,
                      sslProvider: current.sslProvider,
                      metadata: current.metadata ?? {},
                  }
                : null
        )
        await tx.insert(serviceDomainMappings).values({
            id,
            serviceId: String(restored.serviceId),
            projectDomainId: String(restored.projectDomainId),
            subdomain:
                typeof restored.subdomain === 'string'
                    ? restored.subdomain
                    : null,
            basePath:
                typeof restored.basePath === 'string'
                    ? restored.basePath
                    : null,
            isPrimary: restored.isPrimary === true,
            sslEnabled: restored.sslEnabled !== false,
            sslProvider: (restored.sslProvider ?? 'letsencrypt') as never,
            metadata: (restored.metadata ?? {}) as never,
        })
        bump('serviceDomainMappings')
    }

    return {
        conflict: null,
        outcome: {
            applied,
            skippedSecrets,
            skippedRemovals: skippedRemovals.sort(),
            appliedAt: now.toISOString(),
        },
    }
}

export type ProjectSnapshotRestorePortShape = ProjectSnapshotRestorePortImpl

/** Effect key = NestJS token. Feature-owned live restore adapter. */
export class ProjectSnapshotRestorePort extends Context.Service<
    ProjectSnapshotRestorePort,
    ProjectSnapshotRestorePortShape
>()('project/ProjectSnapshotRestorePort') {
    static readonly live: ProjectSnapshotRestorePortShape =
        new ProjectSnapshotRestorePortImpl()
}

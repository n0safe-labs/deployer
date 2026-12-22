import * as crypto from 'node:crypto'

import { and, eq, ilike, asc, desc, count, inArray, sql } from 'drizzle-orm'
import { Context, Effect } from 'effect'

import { isRecord } from '@n0safe-labs/type-guards'

import {
    serviceNetworkConfigSchema,
    projectPlanSchema,
    type ProjectPlan,
} from '@deployer/contracts-entities'
import {
    serviceProviderConfigUnionSchema,
    serviceRunnerConfigUnionSchema,
    implementedContractSchema,
    previewSourceTemplateSchema,
    serviceConfigFilesSchema,
    servicePatchSchema,
    servicePatchesSchema,
    servicePortMappingsSchema,
    serviceProcessesSchema,
    serviceSidecarsSchema,
    type ServicePatch,
} from '@deployer/contracts-entities'
import { serviceDraftSetupSchema } from '@deployer/contracts-entities/entities/service/index'
import { resolveNodeId } from '@deployer/env'
import type { ServiceCreateInput } from '@deployer/project-contracts/modules/service/crud/create'
import type { ServiceUpdateInput } from '@deployer/project-contracts/modules/service/crud/update'
import type { ServiceDependencyTargetConfig } from '@deployer/project-contracts/modules/service/dependencies/shared'
import {
    defaultServiceDependencyTargetConfig,
    readServiceDependencyTargetConfig,
} from '@deployer/project-contracts/modules/service/dependencies/shared'
import type { ServiceListInput } from '@deployer/project-contracts/modules/service/list'
import { readTraefikConfig } from '@deployer/schema/codecs/codec-registry'
import { platformPlans } from '@deployer/schema/global/platform/app-config'
import {
    services,
    serviceDependencies,
    servicePatches,
    projects,
} from '@deployer/schema/global/project/deployment'
import { serviceDomainMappings } from '@deployer/schema/global/project/domain'
import {
    environmentVariables,
    serviceEnvironments,
} from '@deployer/schema/global/project/environment'
import {
    groupSettings,
    groups,
    servicePorts,
} from '@deployer/schema/global/project/group'
import { serviceSettings } from '@deployer/schema/global/project/service-settings'
import { localEventOutbox } from '@deployer/schema/global/runtime/runtime'
import type { GlobalDatabase } from '@deployer/shared/core/modules/database/global/global-database/global-database.service'
import { DatabasePort } from '@deployer/shared/core/modules/database/storage'
import { currentOrganizationId } from '@deployer/shared/core/modules/tenant/tenant-context'
import { TraefikConfigBuilder } from '@deployer/shared/core/modules/traefik/config-builder/builders/index'
import {
    buildFilterCondition,
    listBuilder,
} from '@deployer/shared/core/utils/drizzle-filter/drizzle-filter.utils'

import { ProjectConflict } from '@/modules/project/domain/project/project.errors'
import {
    attempt,
    translateUniqueViolation,
} from '@/modules/project/project-effects'

import { ProjectDb } from '@project/core/database/project-db'
import {
    maskEnvValues,
    mergeEnvironmentUpdate,
    normalizeSecretKeys,
    normalizeVariableScopes,
    recordSecretChanges,
    stripMaskedEnvValues,
} from '@project/modules/service/services/env-secrets/env-secrets'

type ServiceRow = typeof services.$inferSelect

/** The query builder bound to the transaction's connection (see `ProjectDb`). */
type DbTransaction = GlobalDatabase

/**
 * The row → DTO map. Exported because it IS the read guarantee (PROJ-021): the
 * spec asserts a secret row leaves masked, and every read method goes through
 * here.
 */
export function toDto(row: ServiceRow, patches: readonly ServicePatch[] = []) {
    // The schema package's column is typed `unknown` (it cannot name this app's
    // builder), so the type is re-applied here through the package's generic
    // reader — no cast at the call site, and the app's builder type is enforced.
    const builtConfig = row.traefikConfig
        ? readTraefikConfig<TraefikConfigBuilder>(
              JSON.stringify(row.traefikConfig)
          ).build()
        : undefined
    // Parse configs through the contract union schemas so the DTO type IS the
    // entity schema's inferred type (Zod-as-source-of-truth). Invalid legacy
    // configs degrade to null rather than crashing the whole list.
    const providerConfig = row.providerConfig
        ? (serviceProviderConfigUnionSchema.safeParse(row.providerConfig)
              .data ?? null)
        : null
    const builderConfig = row.builderConfig
        ? (serviceRunnerConfigUnionSchema.safeParse(row.builderConfig).data ??
          null)
        : null
    const implementsContract = row.implementsContract
        ? (implementedContractSchema.safeParse(row.implementsContract).data ??
          null)
        : null
    const preview = row.preview
        ? (previewSourceTemplateSchema.safeParse(row.preview).data ?? null)
        : null
    const network = row.network
        ? (serviceNetworkConfigSchema.safeParse(row.network).data ?? null)
        : null
    // PROJ-048: legacy garbage must not reach the read model as a typed list.
    const processes = row.processes
        ? (serviceProcessesSchema.safeParse(row.processes).data ?? null)
        : null
    const portMappings = row.portMappings
        ? (servicePortMappingsSchema.safeParse(row.portMappings).data ?? null)
        : null
    // POD: legacy garbage must not reach the read model as a typed pod.
    const sidecars = row.sidecars
        ? (serviceSidecarsSchema.safeParse(row.sidecars).data ?? null)
        : null
    const configFiles = row.configFiles
        ? (serviceConfigFilesSchema.safeParse(row.configFiles).data ?? null)
        : null
    // H07: legacy draft metadata is validated through the contract schema so
    // the read model carries the typed setup (or null) rather than the column's
    // loose jsonb hint.
    const setup =
        row.setup === null
            ? null
            : (serviceDraftSetupSchema.safeParse(row.setup).data ?? null)
    return {
        ...row,
        // PROJ-047: DB columns are free-form text; the contract narrows them.
        healthCheckMethod:
            row.healthCheckMethod === 'HEAD'
                ? ('HEAD' as const)
                : row.healthCheckMethod === 'POST'
                  ? ('POST' as const)
                  : ('GET' as const),
        healthCheckScheme:
            row.healthCheckScheme === 'https'
                ? ('https' as const)
                : ('http' as const),
        // DEPLOY-081: the deploy-hook HASH never enters the read model — it is always
        // null here, whatever the row holds. The contract wouldn't return it either
        // (its schema has no field for it), but a service row is copied into events,
        // `effectiveConfig` and logs; withholding it at the DTO is the guarantee that
        // holds regardless of the caller.
        deployHookTokenHash: null,
        // PROJ-021: the ONLY read seam for a service row. Secrets leave masked,
        // and the key list says which entries are masked; every internal
        // consumer that needs values reads the table directly (svc-runtime).
        environmentVariables: maskEnvValues(
            row.environmentVariables,
            row.secretEnvironmentVariables
        ),
        secretEnvironmentVariables: row.secretEnvironmentVariables ?? null,
        // PROJ-021: timestamps and user ids only — the audit carries no value,
        // so it may leave the server as-is beside the masked map.
        environmentVariablesAudit: row.environmentVariablesAudit ?? null,
        providerConfig,
        builderConfig,
        traefikConfig:
            builtConfig && isRecord(builtConfig) ? builtConfig : null,
        implementsContract,
        preview,
        network,
        processes,
        portMappings,
        sidecars,
        configFiles,
        // FEAT-046: the overlay belongs to the service's saved config; an empty
        // list (rather than null) is the stable read for "no patches".
        patches: [...patches],
        // H07: read model always fills lifecycle/draft metadata.
        state: row.state === 'draft' ? ('draft' as const) : ('active' as const),
        revision: (row as { readonly revision?: number }).revision ?? 1,
        setup,
        createdBy: row.createdBy ?? null,
        createdAt: row.createdAt.toISOString(),
        updatedAt: row.updatedAt.toISOString(),
    }
}

/**
 * FEAT-046: load the saved overlays for a page of services in ONE query.
 *
 * Rows are re-validated individually on read: a legacy row whose path or size
 * no longer satisfies the contract is dropped instead of widening a DTO or a
 * deploy plan. Paths are ordered so a caller that renders them is stable.
 */
async function loadServicePatches(
    db: DbTransaction,
    serviceIds: readonly string[]
): Promise<Map<string, ServicePatch[]>> {
    const byService = new Map<string, ServicePatch[]>()
    if (serviceIds.length === 0) return byService

    const rows = await db
        .select({
            serviceId: servicePatches.serviceId,
            path: servicePatches.path,
            content: servicePatches.content,
        })
        .from(servicePatches)
        .where(inArray(servicePatches.serviceId, [...serviceIds]))
        .orderBy(asc(servicePatches.path))

    for (const row of rows) {
        const parsed = servicePatchSchema.safeParse({
            path: row.path,
            content: row.content,
        })
        if (!parsed.success) continue
        const list = byService.get(row.serviceId) ?? []
        list.push(parsed.data)
        byService.set(row.serviceId, list)
    }
    return byService
}

/**
 * FEAT-046: replace a service's whole overlay list inside the caller's
 * transaction. `undefined` means "not addressed" (leave the rows alone);
 * `null`/`[]` clears them.
 */
async function replaceServicePatches(
    tx: DbTransaction,
    serviceId: string,
    patches: readonly ServicePatch[] | null | undefined,
    now: Date
): Promise<void> {
    if (patches === undefined) return
    await tx
        .delete(servicePatches)
        .where(eq(servicePatches.serviceId, serviceId))
    const rows = patches ?? []
    if (rows.length === 0) return
    await tx.insert(servicePatches).values(
        rows.map((patch) => ({
            serviceId,
            path: patch.path,
            content: patch.content,
            createdAt: now,
            updatedAt: now,
        }))
    )
}

/** Compute the materialized parent path for a child of `parentPath` at `depth`. */
export function computeChildPath(
    parentPath: string | null | undefined,
    parentDepth: number,
    selfId: string
): string {
    const path = parentPath && parentPath.length > 0 ? parentPath : ''
    const base = path.length > 0 ? `${path}/` : ''
    return `${base}${selfId}`
}

function buildChildPath(parentPath: string | null, parentId: string): string {
    return parentPath && parentPath.length > 0
        ? `${parentPath}/${parentId}`
        : parentId
}

function buildDomainEventEnvelope(input: {
    aggregateType: string
    aggregateId: string
    eventType: string
    payload: Record<string, unknown>
}): Record<string, unknown> {
    return {
        eventId: crypto.randomUUID(),
        aggregateType: input.aggregateType,
        aggregateId: input.aggregateId,
        eventType: input.eventType,
        version: '1',
        occurredAt: new Date().toISOString(),
        payload: input.payload,
        metadata: {
            source: 'service.repository',
        },
    }
}

async function insertCreatedEvent(
    tx: DbTransaction,
    row: ServiceRow
): Promise<void> {
    await tx.insert(localEventOutbox).values({
        id: crypto.randomUUID(),
        nodeId: resolveNodeId(),
        topic: 'service.created',
        payload: buildDomainEventEnvelope({
            aggregateType: 'service',
            aggregateId: row.id,
            eventType: 'service.created',
            payload: {
                serviceId: row.id,
                projectId: row.projectId,
                type: row.type,
            },
        }),
        state: 'pending',
        retryCount: 0,
        nextRetryAt: new Date(),
        createdAt: new Date(),
        updatedAt: new Date(),
    })
}

/** Extract the `subServices` manifest (name + dependsOn) from a builder config. */
function extractSubServiceManifest(
    builderConfig: unknown
): { name: string; dependsOn?: string[] }[] {
    if (!builderConfig || typeof builderConfig !== 'object') {
        return []
    }
    const bc = builderConfig as {
        subServices?: { name?: string; dependsOn?: string[] }[]
    }
    if (!Array.isArray(bc.subServices)) {
        return []
    }
    return bc.subServices.filter(
        (s): s is { name: string; dependsOn?: string[] } =>
            typeof s.name === 'string' && s.name.length > 0
    )
}

/**
 * Reconcile a parent orchestrator's sub-service dependencies into real
 * `service_dependencies` edges right after insertion.
 *
 * 1. **Implicit parent edge** — every child depends on its parent stack.
 * 2. **Manifest reconciliation** — the parent's `builderConfig.subServices`
 *    entries declare `dependsOn: string[]` by NAME (docker-compose style).
 *    Names are resolved against the just-inserted sibling rows, turning the
 *    name-based ordering into real UUID edges.
 *
 * No-ops when the parent has no subServices manifest.
 */
async function autoLinkSubServiceDependencies(
    tx: DbTransaction,
    parent: ServiceRow,
    children: { input: ServiceCreateInput; row: ServiceRow }[]
): Promise<void> {
    if (children.length === 0) {
        return
    }

    // name → row id for THIS subtree level (siblings share one namespace).
    const nameToId = new Map<string, string>()
    for (const { input, row } of children) {
        nameToId.set(input.name, row.id)
    }

    const edges: {
        serviceId: string
        dependsOnServiceId: string
        isRequired: boolean
    }[] = []
    const seen = new Set<string>()

    /**
     * Does `from` already reach `to` through the edges accepted so far?
     *
     * A manifest may declare `a dependsOn b` and `b dependsOn a` (or a longer
     * loop); inserting both rows would persist a cycle the deploy resolver then
     * has to refuse. The graph is kept acyclic at the write seam instead.
     */
    const reaches = (from: string, to: string): boolean => {
        const adjacency = new Map<string, string[]>()
        for (const edge of edges) {
            const list = adjacency.get(edge.serviceId) ?? []
            list.push(edge.dependsOnServiceId)
            adjacency.set(edge.serviceId, list)
        }
        const queue = [from]
        const visited = new Set<string>()
        while (queue.length > 0) {
            const current = queue.shift()
            if (!current || visited.has(current)) continue
            if (current === to) return true
            visited.add(current)
            for (const next of adjacency.get(current) ?? []) {
                if (!visited.has(next)) queue.push(next)
            }
        }
        return false
    }

    const addEdge = (serviceId: string, dependsOnServiceId: string) => {
        if (serviceId === dependsOnServiceId) {
            return
        }
        const key = `${serviceId}:${dependsOnServiceId}`
        if (seen.has(key)) {
            return
        }
        // `dependsOn -> serviceId` already exists would close a cycle.
        if (reaches(dependsOnServiceId, serviceId)) {
            return
        }
        seen.add(key)
        edges.push({ serviceId, dependsOnServiceId, isRequired: true })
    }

    // 1) Implicit child → parent edge (deployment order: parent first).
    for (const { row } of children) {
        addEdge(row.id, parent.id)
    }

    // 2) Reconcile the orchestrator manifest's name-based dependsOn.
    const manifest = extractSubServiceManifest(parent.builderConfig)
    for (const entry of manifest) {
        const serviceId = nameToId.get(entry.name)
        if (!serviceId) {
            continue
        }
        for (const depName of entry.dependsOn ?? []) {
            const dependsOnId = nameToId.get(depName)
            if (dependsOnId) {
                addEdge(serviceId, dependsOnId)
            }
        }
    }

    if (edges.length > 0) {
        await tx.insert(serviceDependencies).values(edges)
    }
}

/** Insert a nested children tree; returns all inserted rows in depth-first order. */
async function insertChildrenRecursive(
    tx: DbTransaction,
    parent: ServiceRow,
    children: ServiceCreateInput[],
    actorId: string
): Promise<ServiceRow[]> {
    const inserted: ServiceRow[] = []
    const childDepth = parent.depth + 1
    const childPath = buildChildPath(parent.parentPath, parent.id)
    const now = new Date().toISOString()

    // ── Pass 1: insert all sibling rows (so name-based dependsOn can
    //    resolve against any sibling, regardless of manifest order). ──
    const insertedLevel: { input: ServiceCreateInput; row: ServiceRow }[] = []
    for (const child of children) {
        // A mask echoed from a clone/import has no stored value to keep.
        const environmentValues = stripMaskedEnvValues(
            child.environmentVariables ?? null
        )
        const secretKeys = normalizeSecretKeys(
            child.secretEnvironmentVariables,
            environmentValues
        )
        const scopes = normalizeVariableScopes(
            child.environmentVariableScopes,
            environmentValues
        )
        const [row] = await tx
            .insert(services)
            .values({
                // Children inherit their parent's tenant and project — the
                // request's copy is never trusted.
                organizationId: parent.organizationId,
                projectId: parent.projectId,
                name: child.name,
                type: child.type,
                providerId: child.providerId,
                builderId: child.builderId,
                description: child.description ?? null,
                providerConfig: child.providerConfig ?? null,
                builderConfig: child.builderConfig ?? null,
                port: child.port ?? null,
                processes: child.processes ?? null,
                portMappings: child.portMappings ?? null,
                sidecars: child.sidecars ?? null,
                configFiles: child.configFiles ?? null,
                environmentVariables: environmentValues,
                secretEnvironmentVariables: secretKeys,
                environmentVariableScopes: scopes,
                environmentVariablesAudit: recordSecretChanges({
                    previous: null,
                    next: environmentValues,
                    secretKeys,
                    by: actorId,
                    at: now,
                }),
                resourceLimits: child.resourceLimits ?? null,
                replicas: child.replicas ?? 1,
                restartPolicy: child.restartPolicy ?? null,
                healthCheckPath: child.healthCheckPath ?? null,
                healthCheckInterval: child.healthCheckInterval ?? 30,
                healthCheckTimeout: child.healthCheckTimeout ?? 10,
                healthCheckRetries: child.healthCheckRetries ?? 3,
                healthCheckMethod:
                    child.healthCheckMethod === 'HEAD' ||
                    child.healthCheckMethod === 'POST'
                        ? child.healthCheckMethod
                        : 'GET',
                healthCheckScheme:
                    child.healthCheckScheme === 'https' ? 'https' : 'http',
                healthCheckHost: child.healthCheckHost ?? '127.0.0.1',
                healthCheckPort: child.healthCheckPort ?? null,
                healthCheckStartPeriod: child.healthCheckStartPeriod ?? 0,
                healthCheckExpectedStatus:
                    child.healthCheckExpectedStatus ?? null,
                healthCheckExpectedText: child.healthCheckExpectedText ?? null,
                healthCheckCommand: child.healthCheckCommand ?? null,
                deploymentRetention: child.deploymentRetention ?? undefined,
                traefikConfig: child.traefikConfig
                    ? TraefikConfigBuilder.load(
                          JSON.stringify(child.traefikConfig)
                      )
                    : undefined,
                customDomains: child.customDomains ?? null,
                network: child.network ?? null,
                implementsContract: child.implementsContract ?? null,
                preview: child.preview ?? null,
                parentId: parent.id,
                parentPath: childPath,
                depth: childDepth,
                metadata: child.metadata ?? null,
                // H07: children inherit the draft state/setup/author.
                state: parent.state === 'draft' ? 'draft' : 'active',
                revision: 1,
                setup: parent.state === 'draft' ? (parent.setup ?? null) : null,
                createdBy: actorId,
            })
            .returning()

        if (row) {
            await insertCreatedEvent(tx, row)
            await replaceServicePatches(
                tx,
                row.id,
                child.patches,
                new Date(now)
            )
            insertedLevel.push({ input: child, row })
            inserted.push(row)
        }
    }

    // ── Pass 2: recurse into grandchildren (each child is a namespace). ──
    for (const { input: child, row } of insertedLevel) {
        if (child.children && child.children.length > 0) {
            const grand = await insertChildrenRecursive(
                tx,
                row,
                child.children,
                actorId
            )
            inserted.push(...grand)
        }
    }

    // ── Pass 3: AUTO-LINK sub-services to their depends_on. ──
    //  - Every sub-service gets an implicit edge to its parent (the parent
    //    stack must deploy before the child starts).
    //  - The orchestrator's name-based `subServices[].dependsOn` manifest
    //    (compose-import style) is reconciled into real UUID edges between
    //    the sibling rows inserted above — no manual edge creation needed.
    await autoLinkSubServiceDependencies(tx, parent, insertedLevel)

    return inserted
}

/** After reparenting, recompute depth + parentPath for every descendant (BFS). */
async function rebuildSubtreePaths(
    tx: DbTransaction,
    root: ServiceRow
): Promise<void> {
    const queue: { id: string; parentPath: string | null; depth: number }[] = [
        {
            id: root.id,
            parentPath: root.parentPath,
            depth: root.depth,
        },
    ]

    while (queue.length > 0) {
        const next = queue.shift()
        if (!next) {
            continue
        }
        const children = await tx
            .select()
            .from(services)
            .where(eq(services.parentId, next.id))

        for (const child of children) {
            const childPath = buildChildPath(next.parentPath, next.id)
            const childDepth = next.depth + 1
            await tx
                .update(services)
                .set({
                    parentPath: childPath,
                    depth: childDepth,
                    updatedAt: new Date(),
                })
                .where(eq(services.id, child.id))
            queue.push({
                id: child.id,
                parentPath: childPath,
                depth: childDepth,
            })
        }
    }
}

/** Drizzle implementation of the services aggregate. No constructor DI: every method yields `DatabasePort`. */
/**
 * The nearest `ownership.owner` on a service's group chain.
 *
 * The catalog reports the value the operator wrote on the closest group above the
 * service; a missing value inherits from the next ancestor, and no value means null
 * (never the group owner's account id, which is a different fact).
 */
export function resolveCatalogOwner(
    groupId: string | null,
    parents: ReadonlyMap<string, string | null>,
    ownerValues: ReadonlyMap<string, string>
): string | null {
    const seen = new Set<string>()
    let current = groupId
    while (current !== null && !seen.has(current)) {
        seen.add(current)
        const owner = ownerValues.get(current)
        if (owner !== undefined) return owner
        current = parents.get(current) ?? null
    }
    return null
}

export class ServiceStoreImpl {
    list(input: ServiceListInput = {} as ServiceListInput) {
        return Effect.gen(function* () {
            const { db } = yield* DatabasePort
            return yield* attempt(async () => {
                const sort = input.sortBy ?? 'createdAt'
                const direction = input.sortDirection ?? 'desc'
                const limit = input.limit
                const offset = input.offset

                // Column targets: the contract's advertised operators are
                // applied generically (`eq`/`in` for projectId, `eq`/`isNull`
                // for parentId), so no per-field switch can drift from it.
                const filters = {
                    id: services.id,
                    projectId: services.projectId,
                    name: services.name,
                    type: services.type,
                    isActive: services.isActive,
                    state: services.state,
                    parentId: services.parentId,
                }
                // The tenant condition is unconditional: a page can never mix
                // organizations, whichever filter the caller sent.
                const result = await listBuilder(input.filter)
                    .where(
                        and(
                            eq(
                                services.organizationId,
                                currentOrganizationId()
                            ),
                            buildFilterCondition(input.filter, filters)
                        )
                    )
                    .order(
                        sort,
                        direction,
                        {
                            name: services.name,
                            type: services.type,
                            createdAt: services.createdAt,
                            updatedAt: services.updatedAt,
                        },
                        services.createdAt
                    )
                    .pagination({ limit, offset })
                    .execute(db, services)

                const patches = await loadServicePatches(
                    db,
                    result.data.map((row) => row.id)
                )
                return {
                    data: result.data.map((row) =>
                        toDto(row, patches.get(row.id) ?? [])
                    ),
                    meta: result.meta,
                }
            })
        })
    }

    /**
     * The facts a catalog row adds to the service identity: the nearest
     * `ownership.owner` on its group chain, and its declared dependency counts.
     *
     * One read per concern for the WHOLE page, never per row: a catalog page is
     * bounded to 100 services and the group chain is capped at the store's depth.
     */
    catalogFacts(serviceIds: readonly string[]) {
        return Effect.gen(function* () {
            const { db } = yield* DatabasePort
            return yield* attempt(async () => {
                if (serviceIds.length === 0) {
                    return new Map<
                        string,
                        {
                            owner: string | null
                            declared: number
                            required: number
                        }
                    >()
                }

                const serviceRows = await db
                    .select({ id: services.id, groupId: services.groupId })
                    .from(services)
                    .where(inArray(services.id, [...serviceIds]))

                // The chain is `groups.parentId`, capped like the group store.
                const parents = new Map<string, string | null>()
                const known = new Set<string>()
                let frontier = [
                    ...new Set(
                        serviceRows
                            .map((row) => row.groupId)
                            .filter((id): id is string => id !== null)
                    ),
                ]
                for (const id of frontier) known.add(id)
                for (let depth = 0; depth < 8; depth += 1) {
                    if (frontier.length === 0) break
                    const rows = await db
                        .select({ id: groups.id, parentId: groups.parentId })
                        .from(groups)
                        .where(inArray(groups.id, frontier))
                    const next: string[] = []
                    for (const row of rows) {
                        parents.set(row.id, row.parentId)
                        if (row.parentId !== null && !known.has(row.parentId)) {
                            known.add(row.parentId)
                            next.push(row.parentId)
                        }
                    }
                    frontier = next
                }

                const ownerValues = new Map<string, string>()
                if (known.size > 0) {
                    const settings = await db
                        .select({
                            groupId: groupSettings.groupId,
                            value: groupSettings.value,
                        })
                        .from(groupSettings)
                        .where(
                            and(
                                inArray(groupSettings.groupId, [...known]),
                                eq(groupSettings.key, 'ownership.owner')
                            )
                        )
                    for (const setting of settings) {
                        if (
                            typeof setting.value === 'string' &&
                            setting.value.trim() !== '' &&
                            !ownerValues.has(setting.groupId)
                        ) {
                            ownerValues.set(setting.groupId, setting.value)
                        }
                    }
                }

                const dependencyRows = await db
                    .select({
                        serviceId: serviceDependencies.serviceId,
                        declared: count().mapWith(Number),
                        required:
                            sql<number>`count(*) filter (where ${serviceDependencies.isRequired})`.mapWith(
                                Number
                            ),
                    })
                    .from(serviceDependencies)
                    .where(
                        inArray(serviceDependencies.serviceId, [...serviceIds])
                    )
                    .groupBy(serviceDependencies.serviceId)
                const dependencies = new Map(
                    dependencyRows.map((row) => [
                        row.serviceId,
                        {
                            declared: row.declared,
                            required: row.required,
                        },
                    ])
                )

                return new Map(
                    serviceRows.map((row) => {
                        const dependency = dependencies.get(row.id) ?? {
                            declared: 0,
                            required: 0,
                        }
                        return [
                            row.id,
                            {
                                owner: resolveCatalogOwner(
                                    row.groupId,
                                    parents,
                                    ownerValues
                                ),
                                ...dependency,
                            },
                        ]
                    })
                )
            })
        })
    }

    findById(id: string) {
        return Effect.gen(function* () {
            const { db } = yield* DatabasePort
            return yield* attempt(async () => {
                const [row] = await db
                    .select()
                    .from(services)
                    .where(
                        and(
                            eq(services.id, id),
                            eq(services.organizationId, currentOrganizationId())
                        )
                    )
                    .limit(1)
                if (!row) return null
                const patches = await loadServicePatches(db, [row.id])
                return toDto(row, patches.get(row.id) ?? [])
            })
        })
    }

    /**
     * The id of the service in this project that already owns `name`, if any
     * (PROJ-049). `services_project_name_uniq` enforces the same thing; this
     * read is what turns the ordinary case into a readable 409 before the
     * insert.
     */
    findByNameInProject(projectId: string, name: string) {
        return Effect.gen(function* () {
            const { db } = yield* DatabasePort
            return yield* attempt(async () => {
                const [row] = await db
                    .select({ id: services.id })
                    .from(services)
                    .where(
                        and(
                            eq(services.projectId, projectId),
                            eq(
                                services.organizationId,
                                currentOrganizationId()
                            ),
                            eq(services.name, name)
                        )
                    )
                    .limit(1)
                return row?.id ?? null
            })
        })
    }

    /**
     * Read a project's raw settings JSONB (for the contract registry used by
     * the preview-topology dry-run resolver).
     */
    getProjectSettings(projectId: string) {
        return Effect.gen(function* () {
            const { db } = yield* DatabasePort
            return yield* attempt(async () => {
                const [row] = await db
                    .select({ settings: projects.settings })
                    .from(projects)
                    .where(
                        and(
                            eq(projects.id, projectId),
                            eq(projects.organizationId, currentOrganizationId())
                        )
                    )
                    .limit(1)
                return row?.settings ?? null
            })
        })
    }

    /**
     * The project's plan, for the service-count entitlement. Null when the
     * project row is gone; the caller falls back to the default plan.
     */
    getProjectPlan(projectId: string) {
        return Effect.gen(function* () {
            const { db } = yield* DatabasePort
            return yield* attempt(async (): Promise<ProjectPlan | null> => {
                const [row] = await db
                    .select({ plan: platformPlans })
                    .from(projects)
                    .innerJoin(
                        platformPlans,
                        eq(platformPlans.id, projects.planId)
                    )
                    .where(
                        and(
                            eq(projects.id, projectId),
                            eq(projects.organizationId, currentOrganizationId())
                        )
                    )
                    .limit(1)
                if (!row) return null
                return projectPlanSchema.parse({
                    id: row.plan.id,
                    name: row.plan.name,
                    description: row.plan.description ?? null,
                    entitlements: {
                        seats: row.plan.seats,
                        projects: row.plan.projects,
                        services: row.plan.services,
                        concurrency: row.plan.concurrency,
                        deploysPerMonth: row.plan.deploysPerMonth,
                        storageBytes: row.plan.storageBytes,
                    },
                })
            })
        })
    }

    /**
     * How many service rows the project owns, sub-services included (PROJ-082:
     * the `maxServicesPerProject` quota counts every row, not only the roots).
     */
    countByProject(projectId: string) {
        return Effect.gen(function* () {
            const { db } = yield* DatabasePort
            return yield* attempt(async () => {
                const [row] = await db
                    .select({ value: count() })
                    .from(services)
                    .where(
                        and(
                            eq(services.projectId, projectId),
                            eq(services.organizationId, currentOrganizationId())
                        )
                    )
                return row?.value ?? 0
            })
        })
    }

    /**
     * Fetch the ancestor chain of a service, root-first (topmost ancestor →
     * direct parent). Uses the materialized `parentPath` (its segments ARE the
     * ancestor ids) so the whole chain is resolved in ONE query.
     *
     * Used for effective-config inheritance: a sub-service inherits the
     * configuration of everything above it (its namespace), and each ancestor
     * may override values for its own subtree.
     */
    findAncestors(serviceId: string) {
        return Effect.gen(function* () {
            const { db } = yield* DatabasePort
            return yield* attempt(async () => {
                const [row] = await db
                    .select({ parentPath: services.parentPath })
                    .from(services)
                    .where(
                        and(
                            eq(services.id, serviceId),
                            eq(services.organizationId, currentOrganizationId())
                        )
                    )
                    .limit(1)
                if (!row?.parentPath) {
                    return []
                }
                const ancestorIds = row.parentPath.split('/').filter(Boolean)
                if (ancestorIds.length === 0) {
                    return []
                }
                const rows = await db
                    .select()
                    .from(services)
                    .where(inArray(services.id, ancestorIds))
                const byId = new Map(rows.map((r) => [r.id, r]))
                const patches = await loadServicePatches(
                    db,
                    rows.map((r) => r.id)
                )
                return ancestorIds
                    .map((id) => byId.get(id))
                    .filter((r): r is ServiceRow => Boolean(r))
                    .map((row) => toDto(row, patches.get(row.id) ?? []))
            })
        })
    }

    /**
     * Create a service and (optionally) its whole subtree in ONE transaction.
     * - `parentId`: attach the new service under an existing parent.
     * - `children`: recursively-created child rows (each may have its own children).
     * parentPath/depth are computed from the parent row, so any nesting depth works.
     */
    create(
        input: ServiceCreateInput & {
            parentId?: string | null
            children?: ServiceCreateInput[]
        },
        actorId: string
    ) {
        return Effect.gen(function* () {
            const database = yield* ProjectDb
            const rows = yield* translateUniqueViolation(
                database.transaction(
                    database.use(async (db) => {
                        return (async (tx: typeof db) => {
                            const now = new Date().toISOString()
                            // A service can only be created under a project of the
                            // ACTIVE organization. The DB trigger enforces the same
                            // rule; this check turns a cross-tenant attempt into a
                            // clean refusal instead of a driver exception.
                            const [tenantProject] = await tx
                                .select({ id: projects.id })
                                .from(projects)
                                .where(
                                    and(
                                        eq(projects.id, input.projectId),
                                        eq(
                                            projects.organizationId,
                                            currentOrganizationId()
                                        )
                                    )
                                )
                                .limit(1)
                            if (!tenantProject) {
                                return []
                            }
                            // 1) Resolve the parent row (if any) to compute path/depth.
                            let parentRow: ServiceRow | undefined
                            if (input.parentId) {
                                const [parent] = await tx
                                    .select()
                                    .from(services)
                                    .where(eq(services.id, input.parentId))
                                    .limit(1)
                                parentRow = parent
                                if (!parent) {
                                    return []
                                }
                            }
                            const depth = parentRow ? parentRow.depth + 1 : 0
                            const parentPath = parentRow
                                ? buildChildPath(
                                      parentRow.parentPath,
                                      parentRow.id
                                  )
                                : null

                            // A mask echoed from a clone/import has no stored value
                            // to keep; the secret list follows the stripped map.
                            const environmentValues = stripMaskedEnvValues(
                                input.environmentVariables ?? null
                            )
                            const secretKeys = normalizeSecretKeys(
                                input.secretEnvironmentVariables,
                                environmentValues
                            )
                            const scopes = normalizeVariableScopes(
                                input.environmentVariableScopes,
                                environmentValues
                            )

                            // 2) Insert the root row.
                            const [created] = await tx
                                .insert(services)
                                .values({
                                    organizationId: currentOrganizationId(),
                                    projectId: input.projectId,
                                    name: input.name,
                                    type: input.type,
                                    providerId: input.providerId,
                                    builderId: input.builderId,
                                    description: input.description ?? null,
                                    providerConfig:
                                        input.providerConfig ?? null,
                                    builderConfig: input.builderConfig ?? null,
                                    port: input.port ?? null,
                                    processes: input.processes ?? null,
                                    portMappings: input.portMappings ?? null,
                                    sidecars: input.sidecars ?? null,
                                    configFiles: input.configFiles ?? null,
                                    environmentVariables: environmentValues,
                                    secretEnvironmentVariables: secretKeys,
                                    environmentVariableScopes: scopes,
                                    environmentVariablesAudit:
                                        recordSecretChanges({
                                            previous: null,
                                            next: environmentValues,
                                            secretKeys,
                                            by: actorId,
                                            at: now,
                                        }),
                                    resourceLimits:
                                        input.resourceLimits ?? null,
                                    replicas: input.replicas ?? 1,
                                    restartPolicy: input.restartPolicy ?? null,
                                    healthCheckPath:
                                        input.healthCheckPath ?? null,
                                    healthCheckInterval:
                                        input.healthCheckInterval ?? 30,
                                    healthCheckTimeout:
                                        input.healthCheckTimeout ?? 10,
                                    healthCheckRetries:
                                        input.healthCheckRetries ?? 3,
                                    healthCheckMethod:
                                        input.healthCheckMethod ?? 'GET',
                                    healthCheckScheme:
                                        input.healthCheckScheme ?? 'http',
                                    healthCheckHost:
                                        input.healthCheckHost ?? '127.0.0.1',
                                    healthCheckPort:
                                        input.healthCheckPort ?? null,
                                    healthCheckStartPeriod:
                                        input.healthCheckStartPeriod ?? 0,
                                    healthCheckExpectedStatus:
                                        input.healthCheckExpectedStatus ?? null,
                                    healthCheckExpectedText:
                                        input.healthCheckExpectedText ?? null,
                                    healthCheckCommand:
                                        input.healthCheckCommand ?? null,
                                    deploymentRetention:
                                        input.deploymentRetention ?? undefined,
                                    traefikConfig: input.traefikConfig
                                        ? TraefikConfigBuilder.load(
                                              JSON.stringify(
                                                  input.traefikConfig
                                              )
                                          )
                                        : undefined,
                                    customDomains: input.customDomains ?? null,
                                    network: input.network ?? null,
                                    implementsContract:
                                        input.implementsContract ?? null,
                                    preview: input.preview ?? null,
                                    parentId: input.parentId ?? null,
                                    parentPath,
                                    depth,
                                    metadata: input.metadata ?? null,
                                    // H07: draft create persists state/setup atomically.
                                    state: input.draft ? 'draft' : 'active',
                                    revision: 1,
                                    setup: (input.draft ??
                                        null) as ServiceRow['setup'],
                                    createdBy: actorId,
                                })
                                .returning()

                            if (!created) {
                                return []
                            }

                            await insertCreatedEvent(tx, created)
                            await replaceServicePatches(
                                tx,
                                created.id,
                                input.patches,
                                new Date(now)
                            )

                            // 3) Recursively insert children in the same transaction.
                            const allRows: ServiceRow[] = [created]
                            if (input.children && input.children.length > 0) {
                                const childRows = await insertChildrenRecursive(
                                    tx,
                                    created,
                                    input.children,
                                    actorId
                                )
                                allRows.push(...childRows)
                            }

                            return allRows
                        })(db)
                    })
                )
            )
            const firstRow = rows[0]
            if (!firstRow) {
                return yield* Effect.fail(
                    new ProjectConflict({ reason: 'Failed to create service' })
                )
            }
            // The rows were just written from the validated input, so the input
            // list is the read model here without a second query.
            const createdPatches = servicePatchesSchema.safeParse(
                input.patches ?? []
            )
            return toDto(
                firstRow,
                createdPatches.success ? createdPatches.data : []
            )
        })
    }

    /** List the DIRECT children of a service, ordered by name. */
    listChildren(parentId: string) {
        return Effect.gen(function* () {
            const { db } = yield* DatabasePort
            return yield* attempt(async () => {
                const result = await db
                    .select()
                    .from(services)
                    .where(
                        and(
                            eq(services.parentId, parentId),
                            eq(services.organizationId, currentOrganizationId())
                        )
                    )
                    .orderBy(asc(services.name))
                const patches = await loadServicePatches(
                    db,
                    result.map((row) => row.id)
                )
                return result.map((row) =>
                    toDto(row, patches.get(row.id) ?? [])
                )
            })
        })
    }

    /**
     * Fetch a service and its whole descendant subtree (materialized path query).
     * Returns the tree as nested DTOs: { ...service, children: [...] }.
     */
    findWithSubtree(id: string) {
        return Effect.gen(function* () {
            const { db } = yield* DatabasePort
            return yield* attempt(async () => {
                const [root] = await db
                    .select()
                    .from(services)
                    .where(
                        and(
                            eq(services.id, id),
                            eq(services.organizationId, currentOrganizationId())
                        )
                    )
                    .limit(1)
                if (!root) {
                    return null
                }

                const subtreePath = buildChildPath(root.parentPath, root.id)
                const descendants = await db
                    .select()
                    .from(services)
                    .where(
                        and(
                            eq(services.projectId, root.projectId),
                            ilike(services.parentPath, `${subtreePath}%`)
                        )
                    )
                    .orderBy(asc(services.name))

                type TreeNode = ReturnType<typeof toDto> & {
                    children: TreeNode[]
                }
                const patches = await loadServicePatches(db, [
                    root.id,
                    ...descendants.map((row) => row.id),
                ])
                const byId = new Map<string, TreeNode>()
                // Include the root itself so direct children can attach to it.
                byId.set(root.id, {
                    ...toDto(root, patches.get(root.id) ?? []),
                    children: [],
                })
                for (const row of descendants) {
                    byId.set(row.id, {
                        ...toDto(row, patches.get(row.id) ?? []),
                        children: [],
                    })
                }

                const rootNode = byId.get(id)
                for (const node of byId.values()) {
                    if (node.id === id) {
                        continue
                    }
                    const parentId = node.parentId
                    const parentNode = parentId ? byId.get(parentId) : undefined
                    if (parentNode) {
                        parentNode.children.push(node)
                    }
                }

                return (
                    rootNode ?? {
                        ...toDto(root, patches.get(root.id) ?? []),
                        children: [],
                    }
                )
            })
        })
    }

    update(
        id: string,
        input: Omit<ServiceUpdateInput, 'id'> & {
            parentId?: string | null
            /** H07: draft-only setup replacement, omitted keeps the stored value. */
            setup?: unknown
            /** H07: optimistic-concurrency guard used by draft mutations. */
            expectedRevision?: number
        },
        /** The caller, for the secret audit. Absent for internal writes. */
        actorId?: string,
        options?: {
            /** Only a row whose state is still 'draft' may be written. */
            draftOnly?: boolean
            /** Bump the optimistic revision by one in the same UPDATE. */
            bumpRevision?: boolean
        }
    ) {
        return Effect.gen(function* () {
            const database = yield* ProjectDb
            return yield* translateUniqueViolation(
                database.transaction(
                    database.use(async (db) => {
                        const {
                            traefikConfig: rawTraefikConfig,
                            metadata,
                            environmentVariables: incomingEnv,
                            secretEnvironmentVariables: incomingSecretKeys,
                            environmentVariableScopes: incomingScopes,
                            patches: incomingPatches,
                            setup: incomingSetup,
                            expectedRevision,
                            state: _inputState,
                            revision: _inputRevision,
                            createdBy: _inputCreatedBy,
                            ...restInput
                        } = input as typeof input & {
                            state?: unknown
                            revision?: unknown
                            createdBy?: unknown
                        }
                        const rows = await (async (tx: typeof db) => {
                            const [current] = await tx
                                .select()
                                .from(services)
                                .where(
                                    and(
                                        eq(services.id, id),
                                        eq(
                                            services.organizationId,
                                            currentOrganizationId()
                                        )
                                    )
                                )
                                .limit(1)
                            if (!current) {
                                return []
                            }

                            // PROJ-021: a secret the caller echoed back masked keeps
                            // the stored value; a new value (or a new key) is written.
                            const environment = mergeEnvironmentUpdate({
                                environmentVariables: incomingEnv,
                                secretEnvironmentVariables: incomingSecretKeys,
                                environmentVariableScopes: incomingScopes,
                                current: current.environmentVariables,
                                currentSecretKeys:
                                    current.secretEnvironmentVariables,
                                currentScopes:
                                    current.environmentVariableScopes,
                            })
                            // PROJ-021: "last changed by/at", per secret key. Only
                            // rewritten when the variable layer was addressed, so an
                            // unrelated save cannot forge an author — and only when a
                            // caller is known: an internal write (network sync, DNS
                            // cleanup) must not invent one.
                            let environmentAudit: {
                                environmentVariablesAudit?: ServiceRow['environmentVariablesAudit']
                            } = {}
                            if (
                                actorId !== undefined &&
                                (environment.environmentVariables !==
                                    undefined ||
                                    environment.secretEnvironmentVariables !==
                                        undefined)
                            ) {
                                environmentAudit = {
                                    environmentVariablesAudit:
                                        recordSecretChanges({
                                            previous:
                                                current.environmentVariables,
                                            next:
                                                environment.environmentVariables ===
                                                undefined
                                                    ? current.environmentVariables
                                                    : environment.environmentVariables,
                                            secretKeys:
                                                environment.secretEnvironmentVariables,
                                            previousAudit:
                                                current.environmentVariablesAudit,
                                            by: actorId,
                                            at: new Date().toISOString(),
                                        }),
                                }
                            }

                            // Reparenting: compute the new depth/path and re-stamp the whole subtree.
                            let newDepth = current.depth
                            let newParentPath = current.parentPath
                            let needsSubtreeRebuild = false
                            if (
                                input.parentId !== undefined &&
                                input.parentId !== current.parentId
                            ) {
                                needsSubtreeRebuild = true
                                if (input.parentId) {
                                    if (input.parentId === id) {
                                        // A service cannot be its own parent.
                                        return []
                                    }
                                    const [parent] = await tx
                                        .select()
                                        .from(services)
                                        .where(
                                            and(
                                                eq(services.id, input.parentId),
                                                eq(
                                                    services.organizationId,
                                                    currentOrganizationId()
                                                )
                                            )
                                        )
                                        .limit(1)
                                    if (!parent) {
                                        return []
                                    }
                                    newDepth = parent.depth + 1
                                    newParentPath = buildChildPath(
                                        parent.parentPath,
                                        parent.id
                                    )
                                } else {
                                    newDepth = 0
                                    newParentPath = null
                                }
                            }

                            const [updated] = await tx
                                .update(services)
                                .set({
                                    ...restInput,
                                    ...environment,
                                    ...environmentAudit,
                                    ...(input.parentId !== undefined
                                        ? { parentId: input.parentId ?? null }
                                        : {}),
                                    ...(needsSubtreeRebuild
                                        ? {
                                              depth: newDepth,
                                              parentPath: newParentPath,
                                          }
                                        : {}),
                                    ...(rawTraefikConfig !== undefined
                                        ? {
                                              traefikConfig: rawTraefikConfig
                                                  ? TraefikConfigBuilder.load(
                                                        JSON.stringify(
                                                            rawTraefikConfig
                                                        )
                                                    )
                                                  : null,
                                          }
                                        : {}),
                                    ...(metadata !== undefined
                                        ? {
                                              metadata: metadata,
                                          }
                                        : {}),
                                    ...(incomingSetup !== undefined
                                        ? {
                                              setup: incomingSetup as ServiceRow['setup'],
                                          }
                                        : {}),
                                    ...(options?.bumpRevision === true
                                        ? {
                                              revision: sql`${services.revision} + 1`,
                                          }
                                        : {}),
                                    updatedAt: new Date(),
                                })
                                .where(
                                    and(
                                        eq(services.id, id),
                                        eq(
                                            services.organizationId,
                                            currentOrganizationId()
                                        ),
                                        ...(options?.draftOnly === true
                                            ? [eq(services.state, 'draft')]
                                            : []),
                                        ...(expectedRevision !== undefined
                                            ? [
                                                  eq(
                                                      services.revision,
                                                      expectedRevision
                                                  ),
                                              ]
                                            : [])
                                    )
                                )
                                .returning()

                            if (!updated) {
                                return []
                            }

                            // FEAT-046: the patch list is replaced as a whole when
                            // the caller addressed it; an omitted list keeps rows.
                            await replaceServicePatches(
                                tx,
                                updated.id,
                                incomingPatches,
                                new Date()
                            )
                            const savedPatches = await loadServicePatches(tx, [
                                updated.id,
                            ])

                            // Re-stamp descendants so materialized paths stay consistent.
                            if (needsSubtreeRebuild) {
                                await rebuildSubtreePaths(tx, updated)
                            }

                            await tx.insert(localEventOutbox).values({
                                id: crypto.randomUUID(),
                                nodeId: resolveNodeId(),
                                topic: 'service.updated',
                                payload: buildDomainEventEnvelope({
                                    aggregateType: 'service',
                                    aggregateId: updated.id,
                                    eventType: 'service.updated',
                                    payload: {
                                        serviceId: updated.id,
                                        projectId: updated.projectId,
                                    },
                                }),
                                state: 'pending',
                                retryCount: 0,
                                nextRetryAt: new Date(),
                                createdAt: new Date(),
                                updatedAt: new Date(),
                            })

                            return [
                                {
                                    row: updated,
                                    patches: savedPatches.get(updated.id) ?? [],
                                },
                            ]
                        })(db)
                        const saved = rows[0]
                        return saved ? toDto(saved.row, saved.patches) : null
                    })
                )
            )
        })
    }

    delete(id: string) {
        return Effect.gen(function* () {
            const database = yield* ProjectDb
            yield* database.transaction(
                database.use(async (db) => {
                    await (async (tx: typeof db) => {
                        const [existing] = await tx
                            .select()
                            .from(services)
                            .where(
                                and(
                                    eq(services.id, id),
                                    eq(
                                        services.organizationId,
                                        currentOrganizationId()
                                    )
                                )
                            )
                            .limit(1)

                        // A parent delete cascades the whole subtree. The runtime
                        // teardown consumer is driven by `service.deleted`, so
                        // every row the cascade removes must announce itself —
                        // otherwise the children's containers/networks leak.
                        const descendants = existing
                            ? await tx
                                  .select()
                                  .from(services)
                                  .where(
                                      and(
                                          eq(
                                              services.projectId,
                                              existing.projectId
                                          ),
                                          ilike(
                                              services.parentPath,
                                              `${buildChildPath(
                                                  existing.parentPath,
                                                  existing.id
                                              )}%`
                                          )
                                      )
                                  )
                            : []

                        await tx
                            .delete(services)
                            .where(
                                and(
                                    eq(services.id, id),
                                    eq(
                                        services.organizationId,
                                        currentOrganizationId()
                                    )
                                )
                            )

                        if (!existing) {
                            return
                        }

                        await tx.insert(localEventOutbox).values(
                            [existing, ...descendants].map((row) => ({
                                id: crypto.randomUUID(),
                                nodeId: resolveNodeId(),
                                topic: 'service.deleted',
                                payload: buildDomainEventEnvelope({
                                    aggregateType: 'service',
                                    aggregateId: row.id,
                                    eventType: 'service.deleted',
                                    payload: {
                                        serviceId: row.id,
                                        projectId: row.projectId,
                                    },
                                }),
                                // `as const`: the column is an enum; a widened
                                // `string` does not satisfy the insert type.
                                state: 'pending' as const,
                                retryCount: 0,
                                nextRetryAt: new Date(),
                                createdAt: new Date(),
                                updatedAt: new Date(),
                            }))
                        )
                    })(db)
                })
            )
        })
    }

    toggleActive(id: string, isActive: boolean) {
        return Effect.gen(function* () {
            const database = yield* ProjectDb
            const row = yield* database.transaction(
                database.use(async (db) => {
                    const [updated] = await (async (tx: typeof db) => {
                        const [updated] = await tx
                            .update(services)
                            .set({ isActive, updatedAt: new Date() })
                            .where(
                                and(
                                    eq(services.id, id),
                                    eq(
                                        services.organizationId,
                                        currentOrganizationId()
                                    )
                                )
                            )
                            .returning()

                        if (!updated) {
                            return []
                        }

                        await tx.insert(localEventOutbox).values({
                            id: crypto.randomUUID(),
                            nodeId: resolveNodeId(),
                            topic: 'service.activation.updated',
                            payload: buildDomainEventEnvelope({
                                aggregateType: 'service',
                                aggregateId: updated.id,
                                eventType: 'service.activation.updated',
                                payload: {
                                    serviceId: updated.id,
                                    projectId: updated.projectId,
                                    isActive: updated.isActive,
                                },
                            }),
                            state: 'pending',
                            retryCount: 0,
                            nextRetryAt: new Date(),
                            createdAt: new Date(),
                            updatedAt: new Date(),
                        })

                        const patches = await loadServicePatches(tx, [
                            updated.id,
                        ])
                        return [
                            {
                                row: updated,
                                patches: patches.get(updated.id) ?? [],
                            },
                        ]
                    })(db)
                    return updated
                })
            )
            return row ? toDto(row.row, row.patches) : null
        })
    }

    // -------------------------
    // Deploy hook (DEPLOY-081)
    // -------------------------

    /**
     * Store a freshly generated hook: its hash plus the display prefix. Rotating is
     * the same write, so an old token stops matching the instant this commits.
     */
    setDeployHook(serviceId: string, tokenHash: string, tokenPrefix: string) {
        return Effect.gen(function* () {
            const { db } = yield* DatabasePort
            return yield* attempt(async () => {
                const [row] = await db
                    .update(services)
                    .set({
                        deployHookTokenHash: tokenHash,
                        deployHookTokenPrefix: tokenPrefix,
                        deployHookRotatedAt: new Date(),
                        updatedAt: new Date(),
                    })
                    .where(
                        and(
                            eq(services.id, serviceId),
                            eq(services.organizationId, currentOrganizationId())
                        )
                    )
                    .returning({
                        deployHookTokenPrefix: services.deployHookTokenPrefix,
                        deployHookRotatedAt: services.deployHookRotatedAt,
                    })
                return row ?? null
            })
        })
    }

    /**
     * The stored hook state, read OUTSIDE the DTO (which deliberately withholds the
     * hash): `enabled` is "a hash is stored", the only place that question is answered.
     * The hash never leaves this method's caller.
     */
    findDeployHook(serviceId: string) {
        return Effect.gen(function* () {
            const { db } = yield* DatabasePort
            return yield* attempt(async () => {
                const [row] = await db
                    .select({
                        tokenHash: services.deployHookTokenHash,
                        tokenPrefix: services.deployHookTokenPrefix,
                        rotatedAt: services.deployHookRotatedAt,
                    })
                    .from(services)
                    .where(
                        and(
                            eq(services.id, serviceId),
                            eq(services.organizationId, currentOrganizationId())
                        )
                    )
                    .limit(1)
                if (!row) return null
                return {
                    enabled: row.tokenHash !== null,
                    prefix: row.tokenPrefix ?? null,
                    rotatedAt: row.rotatedAt ?? null,
                }
            })
        })
    }

    /** Revoke: with no hash stored, every token for this service fails verification. */
    clearDeployHook(serviceId: string) {
        return Effect.gen(function* () {
            const { db } = yield* DatabasePort
            return yield* attempt(async () => {
                const [row] = await db
                    .update(services)
                    .set({
                        deployHookTokenHash: null,
                        deployHookTokenPrefix: null,
                        deployHookRotatedAt: null,
                        updatedAt: new Date(),
                    })
                    .where(
                        and(
                            eq(services.id, serviceId),
                            eq(services.organizationId, currentOrganizationId())
                        )
                    )
                    .returning({ id: services.id })
                return row !== undefined
            })
        })
    }

    // -------------------------
    // Dependencies
    // -------------------------

    getDependencies(serviceId: string) {
        return Effect.gen(function* () {
            const { db } = yield* DatabasePort
            return yield* attempt(async () => {
                const rows = await db
                    .select({
                        dep: serviceDependencies,
                        dependsOnService: {
                            id: services.id,
                            name: services.name,
                            type: services.type,
                        },
                    })
                    .from(serviceDependencies)
                    .innerJoin(
                        services,
                        eq(serviceDependencies.dependsOnServiceId, services.id)
                    )
                    .where(
                        and(
                            eq(serviceDependencies.serviceId, serviceId),
                            eq(services.organizationId, currentOrganizationId())
                        )
                    )

                return rows.map((r) => ({
                    id: r.dep.id,
                    serviceId: r.dep.serviceId,
                    dependsOnServiceId: r.dep.dependsOnServiceId,
                    dependsOnService: r.dependsOnService,
                    isRequired: r.dep.isRequired,
                    targetConfig: readServiceDependencyTargetConfig(
                        r.dep.targetConfig
                    ),
                    createdAt: r.dep.createdAt.toISOString(),
                }))
            })
        })
    }

    /**
     * Every dependency edge in one project, with the target's name/active state.
     *
     * One query for the whole graph: the resolver walks it locally, and the
     * delete guard asks the same rows who requires the service.
     */
    listDependencyEdges(projectId: string) {
        return Effect.gen(function* () {
            const { db } = yield* DatabasePort
            return yield* attempt(async () => {
                const rows = await db
                    .select({
                        dep: serviceDependencies,
                        dependsOnName: services.name,
                        dependsOnType: services.type,
                        dependsOnIsActive: services.isActive,
                    })
                    .from(serviceDependencies)
                    .innerJoin(
                        services,
                        eq(services.id, serviceDependencies.dependsOnServiceId)
                    )
                    .where(
                        and(
                            eq(services.projectId, projectId),
                            eq(services.organizationId, currentOrganizationId())
                        )
                    )

                // The consumer's own row is not joined above (the join binds the
                // target), so read the project's names once and map them in.
                const names = new Map(
                    (
                        await db
                            .select({ id: services.id, name: services.name })
                            .from(services)
                            .where(eq(services.projectId, projectId))
                    ).map((row) => [row.id, row.name])
                )

                return rows.map((r) => ({
                    id: r.dep.id,
                    serviceId: r.dep.serviceId,
                    serviceName: names.get(r.dep.serviceId) ?? '',
                    dependsOnServiceId: r.dep.dependsOnServiceId,
                    dependsOnName: r.dependsOnName,
                    dependsOnType: r.dependsOnType,
                    dependsOnIsActive: r.dependsOnIsActive,
                    isRequired: r.dep.isRequired,
                    targetConfig: readServiceDependencyTargetConfig(
                        r.dep.targetConfig
                    ),
                    createdAt: r.dep.createdAt.toISOString(),
                }))
            })
        })
    }

    addDependency(
        serviceId: string,
        dependsOnServiceId: string,
        isRequired: boolean,
        targetConfig: ServiceDependencyTargetConfig = defaultServiceDependencyTargetConfig
    ) {
        return Effect.gen(function* () {
            const { db } = yield* DatabasePort
            const row = yield* attempt(async () => {
                const [row] = await db
                    .insert(serviceDependencies)
                    .values({
                        serviceId,
                        dependsOnServiceId,
                        isRequired,
                        targetConfig,
                    })
                    .returning()
                return row
            })
            if (!row) {
                return yield* Effect.fail(
                    new ProjectConflict({ reason: 'Failed to add dependency' })
                )
            }
            return {
                id: row.id,
                serviceId: row.serviceId,
                dependsOnServiceId: row.dependsOnServiceId,
                isRequired: row.isRequired,
                targetConfig: readServiceDependencyTargetConfig(
                    row.targetConfig
                ),
                createdAt: row.createdAt.toISOString(),
            }
        })
    }

    /** PROJ-164: edit requiredness / target policy of an existing edge. */
    updateDependency(
        dependencyId: string,
        serviceId: string,
        patch: {
            isRequired?: boolean
            targetConfig?: ServiceDependencyTargetConfig
        }
    ) {
        return Effect.gen(function* () {
            const { db } = yield* DatabasePort
            const row = yield* attempt(async () => {
                const [row] = await db
                    .update(serviceDependencies)
                    .set({
                        ...(patch.isRequired !== undefined
                            ? { isRequired: patch.isRequired }
                            : {}),
                        ...(patch.targetConfig !== undefined
                            ? { targetConfig: patch.targetConfig }
                            : {}),
                    })
                    .where(
                        and(
                            eq(serviceDependencies.id, dependencyId),
                            eq(serviceDependencies.serviceId, serviceId)
                        )
                    )
                    .returning()
                return row
            })
            if (!row) return null
            return {
                id: row.id,
                serviceId: row.serviceId,
                dependsOnServiceId: row.dependsOnServiceId,
                isRequired: row.isRequired,
                targetConfig: readServiceDependencyTargetConfig(
                    row.targetConfig
                ),
                createdAt: row.createdAt.toISOString(),
            }
        })
    }

    removeDependency(dependencyId: string, serviceId: string) {
        return Effect.gen(function* () {
            const { db } = yield* DatabasePort
            yield* attempt(async () => {
                await db
                    .delete(serviceDependencies)
                    .where(
                        and(
                            eq(serviceDependencies.id, dependencyId),
                            eq(serviceDependencies.serviceId, serviceId)
                        )
                    )
            })
        })
    }

    dependencyExists(serviceId: string, dependsOnServiceId: string) {
        return Effect.gen(function* () {
            const { db } = yield* DatabasePort
            return yield* attempt(async () => {
                const [row] = await db
                    .select()
                    .from(serviceDependencies)
                    .where(
                        and(
                            eq(serviceDependencies.serviceId, serviceId),
                            eq(
                                serviceDependencies.dependsOnServiceId,
                                dependsOnServiceId
                            )
                        )
                    )
                    .limit(1)
                return !!row
            })
        })
    }

    /** H07: tenant-scoped page of persisted drafts (newest first). */
    listDrafts(input: {
        readonly projectId?: string
        readonly groupId?: string
        readonly projectIds?: readonly string[]
        readonly limit: number
        readonly offset: number
    }) {
        return Effect.gen(function* () {
            const { db } = yield* DatabasePort
            return yield* attempt(async () => {
                if (input.projectIds?.length === 0) {
                    return { data: [], total: 0 }
                }
                const conditions = [
                    eq(services.organizationId, currentOrganizationId()),
                    eq(services.state, 'draft'),
                    ...(input.projectId === undefined
                        ? []
                        : [eq(services.projectId, input.projectId)]),
                    ...(input.groupId === undefined
                        ? []
                        : [eq(services.groupId, input.groupId)]),
                    ...(input.projectIds === undefined
                        ? []
                        : [inArray(services.projectId, [...input.projectIds])]),
                ]
                const where = and(...conditions)
                const rows = await db
                    .select()
                    .from(services)
                    .where(where)
                    .orderBy(desc(services.updatedAt))
                    .limit(input.limit)
                    .offset(input.offset)
                const [totalRow] = await db
                    .select({ value: count() })
                    .from(services)
                    .where(where)
                const total = totalRow?.value ?? 0
                const patches = await loadServicePatches(
                    db,
                    rows.map((row) => row.id)
                )
                return {
                    data: rows.map((row) =>
                        toDto(row, patches.get(row.id) ?? [])
                    ),
                    total,
                }
            })
        })
    }

    /** H07: atomic draft update guarded by state='draft' + revision. */
    updateDraft(
        id: string,
        input: Omit<ServiceUpdateInput, 'id'> & {
            parentId?: string | null
            setup?: unknown
        },
        expectedRevision: number,
        actorId: string
    ) {
        return this.update(id, { ...input, expectedRevision }, actorId, {
            draftOnly: true,
            bumpRevision: true,
        })
    }

    /** H07: atomic draft -> active publish guarded by revision. */
    publishDraft(id: string, expectedRevision: number) {
        return Effect.gen(function* () {
            const database = yield* ProjectDb
            const outcome = yield* database.transaction(
                database.use(async (db) =>
                    (async (tx: typeof db) => {
                        const [current] = await tx
                            .select()
                            .from(services)
                            .where(
                                and(
                                    eq(services.id, id),
                                    eq(
                                        services.organizationId,
                                        currentOrganizationId()
                                    )
                                )
                            )
                            .limit(1)
                        if (!current) return { kind: 'not_found' as const }
                        if (current.state !== 'draft') {
                            return {
                                kind: 'conflict' as const,
                                currentRevision: current.revision,
                                reason: 'not_draft',
                            }
                        }
                        if (current.revision !== expectedRevision) {
                            return {
                                kind: 'conflict' as const,
                                currentRevision: current.revision,
                                reason: 'stale_revision',
                            }
                        }
                        const [updated] = await tx
                            .update(services)
                            .set({
                                state: 'active',
                                setup: null,
                                revision: sql`${services.revision} + 1`,
                                updatedAt: new Date(),
                            })
                            .where(
                                and(
                                    eq(services.id, id),
                                    eq(
                                        services.organizationId,
                                        currentOrganizationId()
                                    ),
                                    eq(services.state, 'draft'),
                                    eq(services.revision, expectedRevision)
                                )
                            )
                            .returning()
                        if (!updated) {
                            const [latest] = await tx
                                .select({ revision: services.revision })
                                .from(services)
                                .where(
                                    and(
                                        eq(services.id, id),
                                        eq(
                                            services.organizationId,
                                            currentOrganizationId()
                                        )
                                    )
                                )
                                .limit(1)
                            return {
                                kind: 'conflict' as const,
                                currentRevision: latest?.revision ?? null,
                                reason: 'stale_revision',
                            }
                        }
                        await tx.insert(localEventOutbox).values({
                            id: crypto.randomUUID(),
                            nodeId: resolveNodeId(),
                            topic: 'service.updated',
                            payload: buildDomainEventEnvelope({
                                aggregateType: 'service',
                                aggregateId: updated.id,
                                eventType: 'service.updated',
                                payload: {
                                    serviceId: updated.id,
                                    projectId: updated.projectId,
                                    state: 'active',
                                },
                            }),
                            state: 'pending',
                            retryCount: 0,
                            nextRetryAt: new Date(),
                            createdAt: new Date(),
                            updatedAt: new Date(),
                        })
                        const patches = await loadServicePatches(tx, [id])
                        return {
                            kind: 'ok' as const,
                            row: toDto(updated, patches.get(id) ?? []),
                        }
                    })(db)
                )
            )
            return outcome
        })
    }

    /** H07: atomic discard of a draft plus explicit cleanup of owned child rows. */
    discardDraft(id: string, expectedRevision: number) {
        return Effect.gen(function* () {
            const database = yield* ProjectDb
            const outcome = yield* database.transaction(
                database.use(async (db) =>
                    (async (tx: typeof db) => {
                        const [current] = await tx
                            .select()
                            .from(services)
                            .where(
                                and(
                                    eq(services.id, id),
                                    eq(
                                        services.organizationId,
                                        currentOrganizationId()
                                    )
                                )
                            )
                            .limit(1)
                        if (!current) return { kind: 'not_found' as const }
                        if (current.state !== 'draft') {
                            return {
                                kind: 'conflict' as const,
                                currentRevision: current.revision,
                                reason: 'not_draft',
                            }
                        }
                        if (current.revision !== expectedRevision) {
                            return {
                                kind: 'conflict' as const,
                                currentRevision: current.revision,
                                reason: 'stale_revision',
                            }
                        }
                        const [deleted] = await tx
                            .delete(services)
                            .where(
                                and(
                                    eq(services.id, id),
                                    eq(
                                        services.organizationId,
                                        currentOrganizationId()
                                    ),
                                    eq(services.state, 'draft'),
                                    eq(services.revision, expectedRevision)
                                )
                            )
                            .returning({ id: services.id })
                        if (!deleted) {
                            const [latest] = await tx
                                .select({ revision: services.revision })
                                .from(services)
                                .where(
                                    and(
                                        eq(services.id, id),
                                        eq(
                                            services.organizationId,
                                            currentOrganizationId()
                                        )
                                    )
                                )
                                .limit(1)
                            return {
                                kind: 'conflict' as const,
                                currentRevision: latest?.revision ?? null,
                                reason: 'stale_revision',
                            }
                        }
                        // Most FKs cascade; these deletes name every owned row
                        // explicitly so a future FK relaxation cannot orphan it.
                        await tx
                            .delete(serviceDependencies)
                            .where(inArray(serviceDependencies.serviceId, [id]))
                        await tx
                            .delete(servicePatches)
                            .where(eq(servicePatches.serviceId, id))
                        await tx
                            .delete(serviceSettings)
                            .where(eq(serviceSettings.serviceId, id))
                        await tx
                            .delete(servicePorts)
                            .where(eq(servicePorts.serviceId, id))
                        await tx
                            .delete(serviceDomainMappings)
                            .where(eq(serviceDomainMappings.serviceId, id))
                        await tx
                            .delete(serviceEnvironments)
                            .where(eq(serviceEnvironments.serviceId, id))
                        await tx
                            .delete(environmentVariables)
                            .where(eq(environmentVariables.serviceId, id))
                        await tx.insert(localEventOutbox).values({
                            id: crypto.randomUUID(),
                            nodeId: resolveNodeId(),
                            topic: 'service.deleted',
                            payload: buildDomainEventEnvelope({
                                aggregateType: 'service',
                                aggregateId: id,
                                eventType: 'service.deleted',
                                payload: {
                                    serviceId: id,
                                    projectId: current.projectId,
                                },
                            }),
                            state: 'pending',
                            retryCount: 0,
                            nextRetryAt: new Date(),
                            createdAt: new Date(),
                            updatedAt: new Date(),
                        })
                        return { kind: 'ok' as const }
                    })(db)
                )
            )
            return outcome
        })
    }

    /** H07: atomic legacy active -> draft adoption guarded by revision. */
    adoptLegacyDraft(id: string, expectedRevision: number, setup: unknown) {
        return Effect.gen(function* () {
            const database = yield* ProjectDb
            const outcome = yield* database.transaction(
                database.use(async (db) =>
                    (async (tx: typeof db) => {
                        const [current] = await tx
                            .select()
                            .from(services)
                            .where(
                                and(
                                    eq(services.id, id),
                                    eq(
                                        services.organizationId,
                                        currentOrganizationId()
                                    )
                                )
                            )
                            .limit(1)
                        if (!current) return { kind: 'not_found' as const }
                        if (current.state === 'draft') {
                            return {
                                kind: 'conflict' as const,
                                currentRevision: current.revision,
                                reason: 'already_draft',
                            }
                        }
                        if (current.revision !== expectedRevision) {
                            return {
                                kind: 'conflict' as const,
                                currentRevision: current.revision,
                                reason: 'stale_revision',
                            }
                        }
                        const [updated] = await tx
                            .update(services)
                            .set({
                                state: 'draft',
                                setup: setup as ServiceRow['setup'],
                                revision: sql`${services.revision} + 1`,
                                updatedAt: new Date(),
                            })
                            .where(
                                and(
                                    eq(services.id, id),
                                    eq(
                                        services.organizationId,
                                        currentOrganizationId()
                                    ),
                                    eq(services.state, 'active'),
                                    eq(services.revision, expectedRevision)
                                )
                            )
                            .returning()
                        if (!updated) {
                            const [latest] = await tx
                                .select({ revision: services.revision })
                                .from(services)
                                .where(
                                    and(
                                        eq(services.id, id),
                                        eq(
                                            services.organizationId,
                                            currentOrganizationId()
                                        )
                                    )
                                )
                                .limit(1)
                            return {
                                kind: 'conflict' as const,
                                currentRevision: latest?.revision ?? null,
                                reason: 'stale_revision',
                            }
                        }
                        const patches = await loadServicePatches(tx, [id])
                        return {
                            kind: 'ok' as const,
                            row: toDto(updated, patches.get(id) ?? []),
                        }
                    })(db)
                )
            )
            return outcome
        })
    }
}

/** The store's public surface is exactly the implementation's methods. */
export type ServiceStoreShape = ServiceStoreImpl

/** Effect key = NestJS token. */
export class ServiceStore extends Context.Service<
    ServiceStore,
    ServiceStoreShape
>()('project/ServiceStore') {
    /** Resolves the requirements the methods name when the layer is built. */
    static readonly live: ServiceStoreShape = new ServiceStoreImpl()
}

import { Context, Effect } from 'effect'

import {
    MASKED_ENV_VALUE,
    type EnvironmentVariableCreateInput,
    type EnvironmentVariableEntry,
    type EnvironmentVariableUpdateInput,
    type UpdateEnvironmentVariablesInput,
} from '@deployer/project-contracts/modules/project/environment-variables/shared'
import type { ResolvedPreviewNode } from '@deployer/project-contracts/modules/service/preview-topology/resolve'
import {
    selectPreviewEnvironmentVariables,
    type SelectedPreviewVariable,
} from '@deployer/shared/core/modules/deployment/preview/preview-env-scope'

import { DatabasePort } from '@project/core/database/database.port'
import { ProjectDb } from '@project/core/database/project-db'

import { resolveEnvironmentVariables } from '../domain/environment-variable-resolution'
import {
    ProjectConflict,
    ProjectForbidden,
    ProjectInvalid,
    ResourceNotFound,
} from '../domain/project.errors'
import { refuse, type AttemptFailure } from '../project-effects'
import {
    EnvironmentVariableStore,
    type EnvironmentDependencyEdge,
    type EnvironmentVariableRecord,
    type EnvServiceRecord,
} from '../repositories/environment-variable.repository'
import { ProjectStore } from '../repositories/project.repository'
import {
    VariableGroupStore,
    type AttachedVariableGroup,
} from '../repositories/variable-group.repository'

import {
    edgeTarget,
    resolveEnvironmentGraph,
    type EnvGraphNode,
    type EnvLayerEntry,
    type EnvLayers,
    type EnvResolveFailure,
} from './env-resolver'
import { assertProjectAccess } from './project-access'

function failureMessage(failure: EnvResolveFailure): string {
    switch (failure.code) {
        case 'missing_dependency':
            return `Missing dependency '${failure.service}' for '${failure.key || 'the graph'}': ${failure.detail}`
        case 'unknown_field':
            return `Unresolved reference in '${failure.key}': ${failure.detail}`
        case 'missing_project_variable':
            return `Unresolved project reference in '${failure.key}': ${failure.detail}`
        case 'dependency_cycle':
            return `Dependency cycle: ${failure.path.join(' → ')}`
        case 'unresolved_reference':
            return `Unresolved reference in '${failure.key}': ${failure.detail}`
        case 'missing_port':
            return `Cannot resolve '${failure.key}': ${failure.detail}`
    }
}

function toEntry(row: EnvironmentVariableRecord): EnvironmentVariableEntry {
    return {
        id: row.id,
        serviceId: row.serviceId,
        key: row.key,
        isSecret: row.isSecret,
        value: row.isSecret ? null : row.value,
        ref: `env:${row.id}`,
        masked: row.isSecret ? '••••••' : row.value,
        hasValue: row.value.length > 0,
        description: row.description,
        // PROJ-034: the preview override. Write-only for a secret, exactly like
        // `value`, so a fork/untrusted reader cannot obtain it from a list.
        previewValue: row.isSecret ? null : row.previewValue,
        hasPreviewValue: row.previewValue !== null,
        isPreview: row.isPreview,
    }
}

function serviceLayer(service: EnvServiceRecord): readonly EnvLayerEntry[] {
    const secrets = new Set(service.secretEnvironmentVariables ?? [])
    const scopes = service.environmentVariableScopes ?? {}
    return Object.entries(service.environmentVariables ?? {}).map(
        ([key, value]) => ({
            key,
            value,
            // PROJ-021: the service map's secret keys are masked by the same
            // rule as the per-environment rows, so this layer cannot leak.
            isSecret: secrets.has(key),
            // PROJ-025: the service layer is the only one that can be
            // build-scoped; the resolver drops a `build` entry from the runtime
            // projection.
            ...(scopes[key] ? { scope: scopes[key] } : {}),
        })
    )
}

/**
 * The environment, proven to belong to `projectId`.
 *
 * Every route names both ids, so a valid environment of ANOTHER project must
 * answer 404 instead of acting on the row it addresses.
 */
function requireEnvironment(projectId: string, environmentId: string) {
    return Effect.gen(function* () {
        const environments = yield* ProjectStore
        const environment =
            yield* environments.findEnvironmentById(environmentId)
        if (environment?.projectId !== projectId) {
            return yield* Effect.fail(
                new ResourceNotFound({
                    entity: 'Environment',
                    id: environmentId,
                })
            )
        }
        return environment
    })
}

/** Per-environment variable use cases, composed as Effects over the stores. */
export class EnvironmentVariableServiceImpl {
    /** The environment layer for one environment (secrets masked). */
    list(projectId: string, environmentId: string, requesterId: string) {
        return Effect.gen(function* () {
            yield* assertProjectAccess(projectId, requesterId, 'read')
            yield* requireEnvironment(projectId, environmentId)
            const store = yield* EnvironmentVariableStore

            const rows = yield* refuse(store.findByEnvironment(environmentId))
            return {
                environmentId,
                variables: rows.map(toEntry),
            }
        })
    }

    /** Replace the environment layer. */
    replace(
        projectId: string,
        environmentId: string,
        requesterId: string,
        input: UpdateEnvironmentVariablesInput
    ) {
        return Effect.gen(function* () {
            yield* assertProjectAccess(projectId, requesterId, 'manage')
            yield* requireEnvironment(projectId, environmentId)
            const store = yield* EnvironmentVariableStore

            const seen = new Set<string>()
            for (const variable of input.variables) {
                if (seen.has(variable.key)) {
                    return yield* Effect.fail(
                        new ProjectInvalid({
                            reason: `Duplicate environment variable '${variable.key}'`,
                        })
                    )
                }
                seen.add(variable.key)
            }

            // A masked secret arrives with `value: null`: keep the stored value
            // for that key instead of overwriting it with an empty string. A
            // NEW key cannot be null — there is nothing to keep.
            // The bulk replace owns only the environment layer; a service
            // override with the same key is not this editor's row.
            const existingRows = yield* refuse(
                store.findByScope(environmentId, null)
            )
            const existingByKey = new Map(
                existingRows.map((row) => [row.key, row])
            )
            const writes = input.variables.map((variable) => {
                const existing = existingByKey.get(variable.key)
                return {
                    key: variable.key,
                    value: variable.value ?? existing?.value ?? '',
                    isSecret: variable.isSecret,
                    // PROJ-034: `''` removes the preview override; `null` or an
                    // absent field keeps the stored one — the only way to keep a
                    // secret's, whose value is never returned to the client.
                    previewValue:
                        variable.previewValue === ''
                            ? null
                            : (variable.previewValue ??
                              existing?.previewValue ??
                              null),
                    isPreview: variable.isPreview,
                    description: variable.description ?? null,
                }
            })
            const nullWithoutExisting = writes.find(
                (write, index) =>
                    input.variables[index]?.value === null &&
                    !existingByKey.has(write.key)
            )
            if (nullWithoutExisting) {
                return yield* Effect.fail(
                    new ProjectInvalid({
                        reason: `New environment variable '${nullWithoutExisting.key}' needs a value`,
                    })
                )
            }

            const rows = yield* refuse(
                store.replaceForEnvironment(environmentId, writes, requesterId)
            )
            return {
                environmentId,
                variables: rows.map(toEntry),
            }
        })
    }

    /**
     * Add ONE row — the editor's unit of change.
     *
     * ponytail: the duplicate check is read-then-insert, so two concurrent
     * creates of the same key can both land. That renders an ambiguous table,
     * never corrupt data; make `(environment_id, key)` unique when the editor
     * gains concurrent writers and the constraint can migrate.
     */
    create(
        projectId: string,
        environmentId: string,
        requesterId: string,
        input: EnvironmentVariableCreateInput
    ) {
        return Effect.gen(function* () {
            yield* assertProjectAccess(projectId, requesterId, 'manage')
            yield* requireEnvironment(projectId, environmentId)
            const store = yield* EnvironmentVariableStore
            const serviceId = input.serviceId ?? null
            if (serviceId !== null) {
                const service = yield* refuse(store.findService(serviceId))
                if (service?.projectId !== projectId) {
                    return yield* Effect.fail(
                        new ResourceNotFound({
                            entity: 'Service',
                            id: serviceId,
                        })
                    )
                }
            }

            const existing = yield* refuse(
                store.findByScope(environmentId, serviceId)
            )
            if (existing.some((row) => row.key === input.key)) {
                return yield* Effect.fail(
                    new ProjectConflict({
                        reason:
                            serviceId === null
                                ? `'${input.key}' is already set in this environment`
                                : `'${input.key}' is already set for this service in this environment`,
                    })
                )
            }

            const created = yield* refuse(
                store.create(
                    environmentId,
                    {
                        key: input.key,
                        value: input.value,
                        isSecret: input.isSecret,
                        description: input.description ?? null,
                    },
                    requesterId,
                    serviceId
                )
            )
            if (!created) {
                return yield* Effect.fail(
                    new ProjectConflict({
                        reason: 'Failed to create environment variable',
                    })
                )
            }
            return toEntry(created)
        })
    }

    /** Patch ONE row. An omitted field keeps the stored value. */
    update(
        projectId: string,
        environmentId: string,
        requesterId: string,
        variableId: string,
        input: EnvironmentVariableUpdateInput
    ) {
        return Effect.gen(function* () {
            yield* assertProjectAccess(projectId, requesterId, 'manage')
            yield* requireEnvironment(projectId, environmentId)
            const store = yield* EnvironmentVariableStore

            const current = yield* refuse(
                store.findById(environmentId, variableId)
            )
            if (!current) {
                return yield* Effect.fail(
                    new ResourceNotFound({
                        entity: 'EnvironmentVariable',
                        id: variableId,
                    })
                )
            }

            // Renaming onto another row's key would leave two rows the resolver
            // cannot order, so it is a conflict rather than last-wins.
            if (input.key !== undefined && input.key !== current.key) {
                const rows = yield* refuse(
                    store.findByScope(environmentId, current.serviceId)
                )
                if (rows.some((row) => row.key === input.key)) {
                    return yield* Effect.fail(
                        new ProjectConflict({
                            reason: `'${input.key}' is already set in this environment`,
                        })
                    )
                }
            }

            // `value: null` is the bulk API's "keep the stored one"; this row
            // API spells that as an absent field. The mask sentinel and an empty
            // string are wire states, never values a secret may be stored as.
            const isSecret = input.isSecret ?? current.isSecret
            if (isSecret && input.value === MASKED_ENV_VALUE) {
                return yield* Effect.fail(
                    new ProjectInvalid({
                        reason: 'a secret cannot be the mask sentinel; omit `value` to keep the stored one',
                    })
                )
            }
            if (isSecret && input.value === '') {
                return yield* Effect.fail(
                    new ProjectInvalid({
                        reason: 'a secret cannot be empty; omit `value` to keep the stored one',
                    })
                )
            }

            const updated = yield* refuse(
                store.update(environmentId, variableId, {
                    key: input.key,
                    value: input.value,
                    isSecret: input.isSecret,
                    description: input.description,
                })
            )
            if (!updated) {
                return yield* Effect.fail(
                    new ResourceNotFound({
                        entity: 'EnvironmentVariable',
                        id: variableId,
                    })
                )
            }
            return toEntry(updated)
        })
    }

    /** Remove ONE row. Resolution then falls back to a higher-precedence layer. */
    delete(
        projectId: string,
        environmentId: string,
        requesterId: string,
        variableId: string
    ) {
        return Effect.gen(function* () {
            yield* assertProjectAccess(projectId, requesterId, 'manage')
            yield* requireEnvironment(projectId, environmentId)
            const store = yield* EnvironmentVariableStore

            const current = yield* refuse(
                store.findById(environmentId, variableId)
            )
            if (!current) {
                return yield* Effect.fail(
                    new ResourceNotFound({
                        entity: 'EnvironmentVariable',
                        id: variableId,
                    })
                )
            }
            yield* refuse(store.delete(environmentId, variableId))
        })
    }

    /**
     * The ENVIRONMENT's own view: project defaults → environment rows → the
     * named service, one value per key with the layer that won.
     *
     * `serviceId` is optional; without it the answer is the environment alone
     * (project + environment). Secrets never leave with their plaintext here,
     * at any layer — that is the domain resolver's guarantee.
     */
    resolve(
        projectId: string,
        environmentId: string,
        requesterId: string,
        serviceId?: string
    ) {
        return Effect.gen(function* () {
            yield* assertProjectAccess(projectId, requesterId, 'read')
            yield* requireEnvironment(projectId, environmentId)
            const projects = yield* ProjectStore
            const store = yield* EnvironmentVariableStore

            const project = yield* projects.findById(projectId)
            if (!project) {
                return yield* Effect.fail(
                    new ResourceNotFound({ entity: 'Project', id: projectId })
                )
            }
            const defaults = (
                project.settings as
                    | { defaultEnvironmentVariables?: Record<string, string> }
                    | null
                    | undefined
            )?.defaultEnvironmentVariables

            const allRows = yield* refuse(
                store.findByEnvironment(environmentId)
            )
            // The environment view is the layer every service receives; a
            // service-scoped row belongs to its service, not to this screen.
            const rows = allRows.filter((row) => row.serviceId === null)

            let service: Record<string, string> | null = null
            if (serviceId !== undefined) {
                const record = yield* refuse(store.findService(serviceId))
                if (record?.projectId !== projectId) {
                    return yield* Effect.fail(
                        new ResourceNotFound({
                            entity: 'Service',
                            id: serviceId,
                        })
                    )
                }
                // This view's service layer is a plain map that cannot carry
                // `isSecret`, so a secret (or build-only) service value is OMITTED
                // instead of echoed in clear. The full matrix
                // (`resolveForService`) is where those become masked refs.
                service = Object.fromEntries(
                    serviceLayer(record)
                        .filter(
                            (entry) =>
                                !entry.isSecret && entry.scope !== 'build'
                        )
                        .map((entry) => [entry.key, entry.value] as const)
                )
            }

            const serviceRows =
                serviceId === undefined
                    ? []
                    : allRows.filter((row) => row.serviceId === serviceId)
            return {
                variables: resolveEnvironmentVariables({
                    project: defaults ?? null,
                    // Later rows win a duplicate key: the service-scoped row is
                    // the more specific layer.
                    environment: [...rows, ...serviceRows],
                    service,
                }),
            }
        })
    }

    /**
     * The resolved matrix for one service: one column per environment, with
     * the winning layer per key and the missing/required report. Secrets and
     * dependency links stay refs; the release manifest can store ref + hash.
     */
    resolveForService(
        projectId: string,
        serviceId: string,
        requesterId: string,
        requiredKeys: readonly string[],
        /**
         * The preview engine's resolved hops, keyed by the DEPENDENCY's service
         * id. Optional: when the preview agent has not run, the edge's own
         * PROJ-164 policy decides. This resolver never re-implements preview
         * topology — it imports the type and reads the hop.
         */
        previewNodes?: ReadonlyMap<string, ResolvedPreviewNode>
    ) {
        return Effect.gen(function* () {
            yield* assertProjectAccess(projectId, requesterId, 'read')
            const projectStore = yield* ProjectStore
            const variableStore = yield* EnvironmentVariableStore
            const groupStore = yield* VariableGroupStore

            const project = yield* projectStore.findById(projectId)
            if (!project) {
                return yield* Effect.fail(
                    new ResourceNotFound({ entity: 'Project', id: projectId })
                )
            }

            const service = yield* refuse(variableStore.findService(serviceId))
            if (service?.projectId !== projectId) {
                return yield* Effect.fail(
                    new ResourceNotFound({ entity: 'Service', id: serviceId })
                )
            }

            const environments =
                yield* projectStore.findEnvironmentsByProject(projectId)
            const links =
                yield* projectStore.findServiceEnvironmentLinksByProject(
                    projectId
                )
            const projectDefaults = (
                project.settings as
                    | { defaultEnvironmentVariables?: Record<string, string> }
                    | null
                    | undefined
            )?.defaultEnvironmentVariables

            const projectLayer: EnvLayerEntry[] = Object.entries(
                projectDefaults ?? {}
            ).map(([key, value]) => ({ key, value }))

            // Service + environment layer reads are memoized: a dependency
            // shared by several consumers costs one query.
            const serviceCache = new Map<string, EnvServiceRecord | null>()
            const edgeCache = new Map<string, EnvironmentDependencyEdge[]>()
            const variableCache = new Map<string, EnvironmentVariableRecord[]>()
            const groupCache = new Map<string, AttachedVariableGroup[]>()

            const loadService = (id: string) => {
                const cached = serviceCache.get(id)
                if (cached !== undefined) return Effect.succeed(cached)
                return refuse(variableStore.findService(id)).pipe(
                    Effect.map((record) => {
                        serviceCache.set(id, record)
                        return record
                    })
                )
            }

            const loadEdges = (id: string) => {
                const cached = edgeCache.get(id)
                if (cached !== undefined) return Effect.succeed(cached)
                return refuse(variableStore.findDependencyEdges(id)).pipe(
                    Effect.map((edges) => {
                        edgeCache.set(id, edges)
                        return edges
                    })
                )
            }

            const loadVariables = (environmentId: string) => {
                const cached = variableCache.get(environmentId)
                if (cached !== undefined) return Effect.succeed(cached)
                return refuse(
                    variableStore.findByEnvironment(environmentId)
                ).pipe(
                    Effect.map((rows) => {
                        variableCache.set(environmentId, rows)
                        return rows
                    })
                )
            }

            /**
             * PROJ-026: groups attached to this service or to the target
             * environment, already ordered by priority then name, so a later
             * group wins a shared key inside the `group` layer.
             */
            const loadGroups = (
                serviceId: string,
                environmentId: string
            ): Effect.Effect<
                AttachedVariableGroup[],
                AttemptFailure,
                ProjectDb | DatabasePort
            > => {
                const cacheKey = `${serviceId}:${environmentId}`
                const cached = groupCache.get(cacheKey)
                if (cached !== undefined) return Effect.succeed(cached)
                return refuse(
                    groupStore.findAttachedForTarget({
                        projectId,
                        serviceId,
                        environmentId,
                    })
                ).pipe(
                    Effect.map((groups) => {
                        groupCache.set(cacheKey, groups)
                        return groups
                    })
                )
            }

            const environmentByName = new Map(
                environments.map((environment) => [
                    environment.name,
                    environment,
                ])
            )
            const environmentById = new Map(
                environments.map((environment) => [environment.id, environment])
            )

            /** Build the node for `serviceId` as it resolves inside `environmentId`. */
            const buildNode = (
                record: EnvServiceRecord,
                environmentId: string
            ) =>
                Effect.gen(function* () {
                    const edges = (yield* loadEdges(record.id)).map((edge) => ({
                        ...edge,
                        previewNode: previewNodes?.get(edge.dependsOnServiceId),
                    }))
                    const rows = (yield* loadVariables(environmentId)).filter(
                        (row) =>
                            row.serviceId === null ||
                            row.serviceId === record.id
                    )
                    // PROJ-034: preview values and preview-only rows apply ONLY
                    // inside a preview environment. The primitive is the `kind`;
                    // a legacy environment created before the kind column still
                    // carries the name deploy resolves by.
                    const environment = environmentById.get(environmentId)
                    const previewScope =
                        environment?.kind === 'preview' ||
                        environment?.name === 'preview'
                    const selected = selectPreviewEnvironmentVariables(rows, {
                        preview: previewScope,
                    })
                    const groups = yield* loadGroups(record.id, environmentId)
                    const groupLayer: EnvLayerEntry[] = groups.flatMap(
                        (group) =>
                            group.variables.map((variable) => ({
                                key: variable.key,
                                value: variable.value,
                                isSecret: variable.isSecret,
                                ref: `groupvar:${variable.id}`,
                                description: variable.description,
                            }))
                    )
                    const toLayerEntry = (
                        entry: SelectedPreviewVariable<EnvironmentVariableRecord>
                    ): EnvLayerEntry => ({
                        key: entry.row.key,
                        value: entry.value,
                        isSecret: entry.row.isSecret,
                        ref: `env:${entry.row.id}`,
                        description: entry.row.description,
                    })
                    const layers: EnvLayers = {
                        project: projectLayer,
                        environment: selected
                            .filter((entry) => !entry.preview)
                            .map(toLayerEntry),
                        group: groupLayer,
                        service: serviceLayer(record),
                        // The highest layer: an override (or a preview-only row)
                        // beats every base value, and a stable environment never
                        // produces one.
                        preview: selected
                            .filter((entry) => entry.preview)
                            .map(toLayerEntry),
                    }
                    const node: EnvGraphNode = {
                        serviceId: record.id,
                        name: record.name,
                        port: record.port,
                        customDomains: record.customDomains,
                        edges,
                        layers,
                    }
                    return node
                })

            /**
             * Expand the graph for one target environment: every managed
             * dependency, its edge policy deciding WHICH environment's rows it
             * resolves against (`staging` → the named env, otherwise the same
             * env as the consumer). External targets are not loaded: a
             * reference into one must fail instead of inventing a value.
             */
            const buildGraph = (environmentId: string) =>
                Effect.gen(function* () {
                    const nodes = new Map<string, EnvGraphNode>()
                    const environment = environmentById.get(environmentId)
                    if (!environment) return nodes

                    const expand = (
                        record: EnvServiceRecord,
                        targetEnvironmentId: string
                    ): Effect.Effect<
                        void,
                        | ProjectForbidden
                        | ProjectInvalid
                        | ResourceNotFound
                        | AttemptFailure,
                        | DatabasePort
                        | ProjectDb
                        | ProjectStore
                        | EnvironmentVariableStore
                        | VariableGroupStore
                    > =>
                        Effect.gen(function* () {
                            if (nodes.has(record.id)) return
                            const node = yield* buildNode(
                                record,
                                targetEnvironmentId
                            )
                            nodes.set(record.id, node)

                            for (const edge of node.edges) {
                                const target = edgeTarget(edge)
                                if (target.kind === 'external') continue

                                const dependency = yield* loadService(
                                    edge.dependsOnServiceId
                                )
                                if (!dependency) continue

                                let dependencyEnvironmentId =
                                    targetEnvironmentId
                                if (target.name !== null) {
                                    const named = environmentByName.get(
                                        target.name
                                    )
                                    if (!named) {
                                        return yield* Effect.fail(
                                            new ProjectInvalid({
                                                reason: `Dependency '${dependency.name}' targets environment '${target.name}', which does not exist in this project`,
                                            })
                                        )
                                    }
                                    dependencyEnvironmentId = named.id
                                }
                                yield* expand(
                                    dependency,
                                    dependencyEnvironmentId
                                )
                            }
                        })

                    yield* expand(service, environmentId)
                    return nodes
                })

            const resolved = yield* Effect.forEach(
                environments,
                (environment) =>
                    Effect.gen(function* () {
                        const nodes = yield* buildGraph(environment.id)
                        const link = links.find(
                            (row) =>
                                row.serviceId === service.id &&
                                row.environmentId === environment.id
                        )
                        const resolution = resolveEnvironmentGraph(
                            service.id,
                            nodes,
                            requiredKeys
                        )
                        if (!resolution.ok) {
                            return yield* Effect.fail(
                                new ProjectInvalid({
                                    reason: failureMessage(resolution.failure),
                                })
                            )
                        }
                        return {
                            environmentId: environment.id,
                            environmentName: environment.name,
                            environmentKind: environment.kind,
                            linked: link !== undefined,
                            enabled: link?.isEnabled ?? false,
                            paused: !environment.isActive,
                            layers: [...resolution.layers],
                            entries: resolution.entries.map((entry) => ({
                                key: entry.key,
                                source: entry.source,
                                isSecret: entry.isSecret,
                                scope: entry.scope,
                                value: entry.value,
                                ref: entry.ref,
                                masked: entry.masked,
                                hash: entry.hash,
                                manifest: entry.manifest,
                            })),
                            missing: resolution.missing.map((missing) => ({
                                key: missing.key,
                                required: missing.required,
                                reason: missing.reason,
                                detail: missing.detail,
                            })),
                            hash: resolution.hash,
                        }
                    })
            )

            return { serviceId: service.id, environments: resolved }
        })
    }
}

/** The service's public surface is exactly the implementation's methods. */
export type EnvironmentVariableServiceShape = EnvironmentVariableServiceImpl

/** Effect key = NestJS token. */
export class EnvironmentVariableService extends Context.Service<
    EnvironmentVariableService,
    EnvironmentVariableServiceShape
>()('project/EnvironmentVariableService') {
    static readonly live: EnvironmentVariableServiceShape =
        new EnvironmentVariableServiceImpl()
}

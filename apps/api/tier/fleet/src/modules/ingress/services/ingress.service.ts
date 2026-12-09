import { createHash } from 'node:crypto'

import { Context, Effect } from 'effect'

import type { RequirementsOf } from '@n0safe-labs/effect-core'

import {
    canonicalJson,
    compileIngress,
    INGRESS_LANE_ENTRYPOINTS,
    INGRESS_PUBLISH_LANES,
    isHttpUrl,
    isMiddlewareKind,
    listMiddlewareKinds,
    mergeMiddlewareConfig,
    previewMiddleware,
    publishLanesForVisibility,
    renderMiddleware,
    resolveMiddlewareValue,
    validateMiddleware,
    type ChainView,
    type IngressDocument,
    type IngressPublishLane,
    type MiddlewareDefinitionView as EngineDefinitionView,
    type RouteView,
    type MiddlewareIssue,
    type MiddlewarePreview,
    type MiddlewareValueView as EngineValueView,
} from '@deployer/capabilities'
import type {
    CreateIngressRouteInput,
    CreateMiddlewareChainInput,
    CreateMiddlewareDefinitionInput,
    IngressCompiled,
    IngressPublishResult,
    IngressRouteView,
    IngressSnapshotView,
    MiddlewareChainPreview,
    MiddlewareChainView,
    MiddlewareDefinitionView,
    MiddlewareKindInfo,
    MiddlewareValueView,
    UpdateIngressRouteInput,
    UpdateMiddlewareChainInput,
    UpdateMiddlewareDefinitionInput,
    UpsertMiddlewareValueInput,
} from '@deployer/fleet-contracts'

import {
    assertTrafficPolicyClaimable,
    planWorkloadTrafficPolicy,
    type RuntimeKind,
} from '@deployer/shared/core/modules/platform-ingress/services/workload-traffic-policy'
import { toTrafficPolicyReportView } from '@deployer/shared/core/modules/platform-ingress/services/traffic-policy-report'

import { FleetConflict, FleetInvalid, FleetNotFound } from '@/core/fleet.errors'

import {
    IngressStore,
    type BoundaryGroupPolicy,
    type IngressStoreShape,
    type MiddlewareScope,
} from '../repositories/ingress.repository'

type Requirements = IngressStore | RequirementsOf<IngressStoreShape>

const SCOPE_RANK: Record<MiddlewareScope['scopeKind'], number> = {
    global: 0,
    group: 1,
    service: 2,
}

/**
 * The runtime the ingress host enforces on: Swarm unless the operator explicitly
 * turned the swarm agent off (`NODE_AGENT_SWARM_MODE=false`, the compose/Docker shape).
 *
 * This is a deployment fact, not a build input. Kubernetes/Nomad routes still traverse the
 * same Traefik dataplane, so workload identity on those runtimes is reported as unsupported
 * until a certificate-injection plane exists rather than guessed from the target URL.
 */
const ingressRuntimeKind = (): RuntimeKind => {
    // eslint-disable-next-line turbo/no-undeclared-env-vars -- deployment fact, not a build input
    const swarmMode = process.env.NODE_AGENT_SWARM_MODE?.trim().toLowerCase()
    return swarmMode === 'false' ? 'docker' : 'swarm'
}

function issuesReason(issues: readonly MiddlewareIssue[]): string {
    return issues
        .map(
            (issue) =>
                `${issue.path === '' ? '<root>' : issue.path}: ${issue.message}`
        )
        .join('; ')
}

function assertConfig(
    kind: string,
    config: Record<string, unknown>,
    label: string
): Effect.Effect<void, FleetInvalid> {
    if (!isMiddlewareKind(kind)) return Effect.void
    const issues = validateMiddleware(kind, config)
    return issues.length === 0
        ? Effect.void
        : Effect.fail(
              new FleetInvalid({
                  reason: `${label} is invalid: ${issuesReason(issues)}`,
              })
          )
}

/** `global` has no ids, `group` exactly a group, `service` exactly a service. */
export function normalizeScope(input: {
    scopeKind: MiddlewareScope['scopeKind']
    groupId?: string | null
    serviceId?: string | null
}): Effect.Effect<MiddlewareScope, FleetInvalid> {
    const groupId = input.groupId ?? null
    const serviceId = input.serviceId ?? null
    if (input.scopeKind === 'global' && (groupId ?? serviceId) !== null) {
        return Effect.fail(
            new FleetInvalid({
                reason: 'A global scope cannot name a group or a service.',
            })
        )
    }
    if (
        input.scopeKind === 'group' &&
        (groupId === null || serviceId !== null)
    ) {
        return Effect.fail(
            new FleetInvalid({
                reason: 'A group scope names exactly one group.',
            })
        )
    }
    if (
        input.scopeKind === 'service' &&
        (serviceId === null || groupId !== null)
    ) {
        return Effect.fail(
            new FleetInvalid({
                reason: 'A service scope names exactly one service.',
            })
        )
    }
    return Effect.succeed({ scopeKind: input.scopeKind, groupId, serviceId })
}

/**
 * A value may not be more specific than its definition: a global definition reads global values
 * only (that is what "shared" means), so a service value on it would be stored and never applied.
 * A group value is allowed on a service definition because the preview passes the service's group.
 */
export function assertValueScope(
    definition: {
        scopeKind: MiddlewareScope['scopeKind']
        groupId: string | null
    },
    value: MiddlewareScope
): Effect.Effect<void, FleetInvalid> {
    if (SCOPE_RANK[value.scopeKind] > SCOPE_RANK[definition.scopeKind]) {
        return Effect.fail(
            new FleetInvalid({
                reason: `A ${value.scopeKind} value cannot apply to a ${definition.scopeKind} definition; create a ${value.scopeKind}-scoped definition instead.`,
            })
        )
    }
    if (
        value.scopeKind === 'group' &&
        definition.scopeKind === 'group' &&
        value.groupId !== definition.groupId
    ) {
        return Effect.fail(
            new FleetInvalid({
                reason: 'A group value must name the definition\u2019s own group.',
            })
        )
    }
    return Effect.void
}

function toDefinitionView(row: {
    id: string
    name: string
    kind: string
    kindVersion: number
    scopeKind: string
    groupId: string | null
    serviceId: string | null
    owner: string
    description: string | null
    config: Record<string, unknown>
    enabled: boolean
    rowVersion: number
    createdAt: Date
    updatedAt: Date
}): MiddlewareDefinitionView {
    return {
        id: row.id,
        name: row.name,
        kind: row.kind,
        kindVersion: row.kindVersion,
        scopeKind: row.scopeKind as MiddlewareDefinitionView['scopeKind'],
        groupId: row.groupId,
        serviceId: row.serviceId,
        owner: row.owner as MiddlewareDefinitionView['owner'],
        description: row.description,
        config: row.config,
        enabled: row.enabled,
        rowVersion: row.rowVersion,
        createdAt: row.createdAt.toISOString(),
        updatedAt: row.updatedAt.toISOString(),
    }
}

function toValueView(row: {
    id: string
    definitionId: string
    scopeKind: string
    groupId: string | null
    serviceId: string | null
    envKind: string | null
    config: Record<string, unknown>
    enforced: boolean
    createdAt: Date
    updatedAt: Date
}): MiddlewareValueView {
    return {
        id: row.id,
        definitionId: row.definitionId,
        scopeKind: row.scopeKind as MiddlewareValueView['scopeKind'],
        groupId: row.groupId,
        serviceId: row.serviceId,
        envKind: row.envKind,
        config: row.config,
        enforced: row.enforced,
        createdAt: row.createdAt.toISOString(),
        updatedAt: row.updatedAt.toISOString(),
    }
}

function toEngineValue(row: MiddlewareValueView): EngineValueView {
    return {
        id: row.id,
        definitionId: row.definitionId,
        scopeKind: row.scopeKind,
        groupId: row.groupId,
        serviceId: row.serviceId,
        envKind: row.envKind,
        config: row.config,
        enforced: row.enforced,
    }
}

/** A route may only name chains that exist. */
function assertRouteChains(
    store: IngressStoreShape,
    chains: readonly string[]
): Effect.Effect<void, unknown, Requirements> {
    return Effect.gen(function* () {
        for (const chainId of chains) {
            const chain = yield* store.findChain(chainId)
            if (chain === null) {
                return yield* Effect.fail(
                    new FleetInvalid({
                        reason: `Route names unknown chain ${chainId}.`,
                    })
                )
            }
        }
    })
}

/**
 * A UDP route publishes an entrypoint-only router: no rule, no middlewares, no TLS. Refuse the
 * HTTP-only fields here so the operator learns at write time, not at publish time.
 */
export function assertUdpRoute(input: {
    protocol?: string
    matcher?: {
        pathPrefix?: string | null
        methods?: readonly string[]
        headers?: Record<string, string>
    }
    chains?: readonly string[]
    tls?: string
}): Effect.Effect<void, FleetInvalid> {
    if (input.protocol !== 'udp') return Effect.void
    const problems: string[] = []
    if (
        input.matcher?.pathPrefix !== null &&
        input.matcher?.pathPrefix !== undefined
    ) {
        problems.push('a pathPrefix')
    }
    if ((input.matcher?.methods?.length ?? 0) > 0) problems.push('methods')
    if (Object.keys(input.matcher?.headers ?? {}).length > 0) {
        problems.push('headers')
    }
    if ((input.chains?.length ?? 0) > 0) problems.push('chains')
    if (input.tls !== undefined && input.tls !== 'none') {
        problems.push("tls other than 'none'")
    }
    return problems.length === 0
        ? Effect.void
        : Effect.fail(
              new FleetInvalid({
                  reason: `A UDP route cannot set ${problems.join(', ')}.`,
              })
          )
}

/**
 * Exactly one target: an external origin (a full http(s) URL) excludes a port and a split; a route
 * without one needs a port. The service id still names the owning service either way.
 */
export function assertRouteTarget(input: {
    protocol?: string
    externalUrl?: string | null
    port?: number | null
    split?: unknown
}): Effect.Effect<void, FleetInvalid> {
    const externalUrl = input.externalUrl ?? null
    if (externalUrl === null) {
        if (input.port === null || input.port === undefined) {
            return Effect.fail(
                new FleetInvalid({
                    reason: 'A route needs a port or an externalUrl.',
                })
            )
        }
        return Effect.void
    }
    if (input.protocol === 'udp') {
        return Effect.fail(
            new FleetInvalid({
                reason: 'A UDP route cannot target an external URL.',
            })
        )
    }
    if (input.port !== null && input.port !== undefined) {
        return Effect.fail(
            new FleetInvalid({
                reason: 'An external route cannot also set a port; the origin decides it.',
            })
        )
    }
    if (input.split !== null && input.split !== undefined) {
        return Effect.fail(
            new FleetInvalid({
                reason: 'An external route cannot also set a split.',
            })
        )
    }
    return isHttpUrl(externalUrl)
        ? Effect.void
        : Effect.fail(
              new FleetInvalid({
                  reason: `External origin '${externalUrl}' is not an http(s) URL.`,
              })
          )
}

/** Entries must name existing definitions, once each. */
function assertEntries(
    entries: readonly { definitionId: string }[]
): Effect.Effect<void, unknown, Requirements> {
    return Effect.gen(function* () {
        const store = yield* IngressStore
        const seen = new Set<string>()
        for (const entry of entries) {
            if (seen.has(entry.definitionId)) {
                return yield* Effect.fail(
                    new FleetInvalid({
                        reason: `Definition ${entry.definitionId} appears twice in the chain.`,
                    })
                )
            }
            seen.add(entry.definitionId)
            const definition = yield* store.findDefinition(entry.definitionId)
            if (definition === null) {
                return yield* Effect.fail(
                    new FleetInvalid({
                        reason: `Entry names unknown definition ${entry.definitionId}.`,
                    })
                )
            }
        }
    })
}

type StoredMatcher = {
    hosts?: string[]
    pathPrefix?: string | null
    methods?: string[]
    headers?: Record<string, string>
}

type StoredSplit = {
    backends?: { serviceId: string; port: number; weight: number }[]
}

function matcherOf(value: unknown) {
    const matcher = (value ?? {}) as StoredMatcher
    return {
        hosts: Array.isArray(matcher.hosts) ? matcher.hosts : [],
        pathPrefix: matcher.pathPrefix ?? null,
        methods: (Array.isArray(matcher.methods)
            ? matcher.methods
            : []) as IngressRouteView['matcher']['methods'],
        headers: matcher.headers ?? {},
    }
}

function toRouteView(
    route: {
        id: string
        name: string
        owner: string
        source: string
        sourceRef: string | null
        serviceId: string
        port: number | null
        externalUrl: string | null
        protocol: string
        matcher: unknown
        priority: number | null
        chains: string[]
        tls: string
        split: unknown
        visibility: string
        enabled: boolean
        rowVersion: number
        createdAt: Date
        updatedAt: Date
    },
    serviceName: string
): IngressRouteView {
    return {
        id: route.id,
        name: route.name,
        owner: route.owner as IngressRouteView['owner'],
        source: route.source as IngressRouteView['source'],
        sourceRef: route.sourceRef,
        serviceId: route.serviceId,
        serviceName,
        port: route.port,
        externalUrl: route.externalUrl,
        protocol: route.protocol as IngressRouteView['protocol'],
        matcher: matcherOf(route.matcher),
        priority: route.priority,
        chains: route.chains,
        tls: route.tls as IngressRouteView['tls'],
        split:
            route.split === null || route.split === undefined
                ? null
                : (route.split as IngressRouteView['split']),
        visibility: route.visibility as IngressRouteView['visibility'],
        enabled: route.enabled,
        rowVersion: route.rowVersion,
        createdAt: route.createdAt.toISOString(),
        updatedAt: route.updatedAt.toISOString(),
    }
}

function toSnapshotView(row: {
    id: string
    envKind: string
    hash: string
    reason: string
    actor: string | null
    source: string
    active: boolean
    restoredFrom: string | null
    createdAt: Date
}): IngressSnapshotView {
    return {
        id: row.id,
        envKind: row.envKind,
        hash: row.hash,
        reason: row.reason,
        actor: row.actor,
        source: row.source as IngressSnapshotView['source'],
        active: row.active,
        restoredFrom: row.restoredFrom,
        createdAt: row.createdAt.toISOString(),
    }
}

/** The document hash is per environment: the same config in two lanes is two snapshots. */
function hashDocument(envKind: string, document: unknown): string {
    return createHash('sha256')
        .update(`${envKind}:${canonicalJson(document)}`)
        .digest('hex')
}

/** A lane document's hash includes the lane: two lanes never share one by construction. */
function hashLaneDocument(
    envKind: string,
    lane: string,
    document: unknown
): string {
    return createHash('sha256')
        .update(`${envKind}:${lane}:${canonicalJson(document)}`)
        .digest('hex')
}

function toChainView(
    chain: {
        id: string
        name: string
        scopeKind: string
        groupId: string | null
        serviceId: string | null
        owner: string
        description: string | null
        enabled: boolean
        rowVersion: number
        createdAt: Date
        updatedAt: Date
    },
    entries: readonly {
        id: string
        definitionId: string
        position: number
        overrides: Record<string, unknown>
        enabled: boolean
    }[]
): MiddlewareChainView {
    return {
        id: chain.id,
        name: chain.name,
        scopeKind: chain.scopeKind as MiddlewareChainView['scopeKind'],
        groupId: chain.groupId,
        serviceId: chain.serviceId,
        owner: chain.owner as MiddlewareChainView['owner'],
        description: chain.description,
        enabled: chain.enabled,
        rowVersion: chain.rowVersion,
        entries: entries
            .slice()
            .sort((left, right) => left.position - right.position)
            .map((entry) => ({
                id: entry.id,
                definitionId: entry.definitionId,
                position: entry.position,
                overrides: entry.overrides,
                enabled: entry.enabled,
            })),
        createdAt: chain.createdAt.toISOString(),
        updatedAt: chain.updatedAt.toISOString(),
    }
}

export type IngressServiceShape = {
    readonly listKinds: () => MiddlewareKindInfo[]
    readonly listDefinitions: () => Effect.Effect<
        readonly MiddlewareDefinitionView[],
        unknown,
        Requirements
    >
    readonly getDefinition: (
        id: string
    ) => Effect.Effect<MiddlewareDefinitionView, unknown, Requirements>
    readonly createDefinition: (
        input: CreateMiddlewareDefinitionInput
    ) => Effect.Effect<MiddlewareDefinitionView, unknown, Requirements>
    readonly updateDefinition: (
        id: string,
        input: UpdateMiddlewareDefinitionInput
    ) => Effect.Effect<MiddlewareDefinitionView, unknown, Requirements>
    readonly deleteDefinition: (
        id: string
    ) => Effect.Effect<{ success: boolean }, unknown, Requirements>
    readonly listValues: (
        definitionId: string
    ) => Effect.Effect<readonly MiddlewareValueView[], unknown, Requirements>
    readonly upsertValue: (
        definitionId: string,
        input: UpsertMiddlewareValueInput
    ) => Effect.Effect<MiddlewareValueView, unknown, Requirements>
    readonly deleteValue: (
        definitionId: string,
        valueId: string
    ) => Effect.Effect<{ success: boolean }, unknown, Requirements>
    readonly preview: (input: {
        envKind: string
        groupId?: string | null
        serviceId?: string | null
        definitionIds?: readonly string[]
    }) => Effect.Effect<MiddlewarePreview, unknown, Requirements>
    readonly listChains: () => Effect.Effect<
        readonly MiddlewareChainView[],
        unknown,
        Requirements
    >
    readonly getChain: (
        id: string
    ) => Effect.Effect<MiddlewareChainView, unknown, Requirements>
    readonly createChain: (
        input: CreateMiddlewareChainInput
    ) => Effect.Effect<MiddlewareChainView, unknown, Requirements>
    readonly updateChain: (
        id: string,
        input: UpdateMiddlewareChainInput
    ) => Effect.Effect<MiddlewareChainView, unknown, Requirements>
    readonly deleteChain: (
        id: string
    ) => Effect.Effect<{ success: boolean }, unknown, Requirements>
    readonly previewChain: (
        id: string,
        input: {
            envKind: string
            groupId?: string | null
            serviceId?: string | null
        }
    ) => Effect.Effect<MiddlewareChainPreview, unknown, Requirements>
    readonly listRoutes: () => Effect.Effect<
        readonly IngressRouteView[],
        unknown,
        Requirements
    >
    readonly getRoute: (
        id: string
    ) => Effect.Effect<IngressRouteView, unknown, Requirements>
    readonly createRoute: (
        input: CreateIngressRouteInput
    ) => Effect.Effect<IngressRouteView, unknown, Requirements>
    readonly updateRoute: (
        id: string,
        input: UpdateIngressRouteInput
    ) => Effect.Effect<IngressRouteView, unknown, Requirements>
    readonly deleteRoute: (
        id: string
    ) => Effect.Effect<{ success: boolean }, unknown, Requirements>
    readonly compiled: (
        envKind: string
    ) => Effect.Effect<IngressCompiled, unknown, Requirements>
    readonly publish: (input: {
        envKind: string
        lane?: string
        reason: string
        actor?: string | null
    }) => Effect.Effect<IngressPublishResult, unknown, Requirements>
    readonly snapshots: (input: {
        envKind?: string
        limit?: number
    }) => Effect.Effect<readonly IngressSnapshotView[], unknown, Requirements>
    readonly rollback: (input: {
        snapshotId: string
        reason: string
    }) => Effect.Effect<IngressPublishResult, unknown, Requirements>
}

/** Merge per-lane router/service maps without leaking an `any` from Object.assign. */
const mergeLane = <T>(parts: readonly Record<string, T>[]): Record<string, T> =>
    parts.reduce<Record<string, T>>(
        (merged, part) => ({ ...merged, ...part }),
        {}
    )

export class IngressService extends Context.Service<
    IngressService,
    IngressServiceShape
>()('fleet/IngressService') {
    static readonly live = class IngressServiceImpl implements IngressServiceShape {
        listKinds(): MiddlewareKindInfo[] {
            return listMiddlewareKinds().map((kind) => ({
                id: kind.id,
                traefikKey: kind.traefikKey,
                label: kind.label,
                phase: kind.phase,
                secret: kind.secret,
                configSchema: kind.configSchema,
                ...(kind.requirements === undefined
                    ? {}
                    : { requirements: kind.requirements }),
            }))
        }

        listDefinitions(): ReturnType<IngressServiceShape['listDefinitions']> {
            return Effect.gen(function* () {
                const store = yield* IngressStore
                const rows = yield* store.listDefinitions()
                return rows.map(toDefinitionView)
            })
        }

        getDefinition(
            id: string
        ): ReturnType<IngressServiceShape['getDefinition']> {
            return Effect.gen(function* () {
                const store = yield* IngressStore
                const row = yield* store.findDefinition(id)
                if (row === null) {
                    return yield* Effect.fail(
                        new FleetNotFound({ reason: `No middleware ${id}` })
                    )
                }
                return toDefinitionView(row)
            })
        }

        createDefinition(
            input: CreateMiddlewareDefinitionInput
        ): ReturnType<IngressServiceShape['createDefinition']> {
            return Effect.gen(function* () {
                const store = yield* IngressStore
                if (!isMiddlewareKind(input.kind)) {
                    return yield* Effect.fail(
                        new FleetInvalid({
                            reason: `Unknown middleware kind '${input.kind}'. Known kinds: ${listMiddlewareKinds()
                                .map((kind) => kind.id)
                                .join(', ')}.`,
                        })
                    )
                }
                yield* assertConfig(input.kind, input.config, 'The config')
                const scope = yield* normalizeScope(input)
                const existing = yield* store.findDefinitionByName(
                    input.name,
                    scope
                )
                if (existing !== null) {
                    return yield* Effect.fail(
                        new FleetConflict({
                            reason: `A ${scope.scopeKind} middleware named '${input.name}' already exists.`,
                        })
                    )
                }
                const row = yield* store.createDefinition({
                    name: input.name,
                    kind: input.kind,
                    scopeKind: scope.scopeKind,
                    groupId: scope.groupId ?? null,
                    serviceId: scope.serviceId ?? null,
                    description: input.description ?? null,
                    config: input.config,
                    enabled: input.enabled,
                })
                return toDefinitionView(row)
            })
        }

        updateDefinition(
            id: string,
            input: UpdateMiddlewareDefinitionInput
        ): ReturnType<IngressServiceShape['updateDefinition']> {
            return Effect.gen(function* () {
                const store = yield* IngressStore
                const current = yield* store.findDefinition(id)
                if (current === null) {
                    return yield* Effect.fail(
                        new FleetNotFound({ reason: `No middleware ${id}` })
                    )
                }
                if (input.name !== undefined && input.name !== current.name) {
                    const clash = yield* store.findDefinitionByName(
                        input.name,
                        {
                            scopeKind:
                                current.scopeKind as MiddlewareScope['scopeKind'],
                            groupId: current.groupId,
                            serviceId: current.serviceId,
                        }
                    )
                    if (clash !== null && clash.id !== id) {
                        return yield* Effect.fail(
                            new FleetConflict({
                                reason: `A ${current.scopeKind} middleware named '${input.name}' already exists.`,
                            })
                        )
                    }
                }
                if (input.config !== undefined) {
                    yield* assertConfig(
                        current.kind,
                        input.config,
                        'The config'
                    )
                }
                const row = yield* store.updateDefinition(
                    id,
                    input.rowVersion,
                    {
                        ...(input.name === undefined
                            ? {}
                            : { name: input.name }),
                        ...(input.description === undefined
                            ? {}
                            : { description: input.description }),
                        ...(input.config === undefined
                            ? {}
                            : { config: input.config }),
                        ...(input.enabled === undefined
                            ? {}
                            : { enabled: input.enabled }),
                    }
                )
                if (row === null) {
                    return yield* Effect.fail(
                        new FleetConflict({
                            reason: `Middleware ${id} changed since rowVersion ${String(input.rowVersion)}; re-read it and retry.`,
                        })
                    )
                }
                return toDefinitionView(row)
            })
        }

        deleteDefinition(
            id: string
        ): ReturnType<IngressServiceShape['deleteDefinition']> {
            return Effect.gen(function* () {
                const store = yield* IngressStore
                const uses = yield* store.countChainUses(id)
                if (uses > 0) {
                    return yield* Effect.fail(
                        new FleetConflict({
                            reason: `Middleware ${id} is used by ${String(uses)} chain entr${uses === 1 ? 'y' : 'ies'}; remove it from the chain first.`,
                        })
                    )
                }
                const deleted = yield* store.deleteDefinition(id)
                if (deleted === 0) {
                    return yield* Effect.fail(
                        new FleetNotFound({ reason: `No middleware ${id}` })
                    )
                }
                return { success: true }
            })
        }

        listValues(
            definitionId: string
        ): ReturnType<IngressServiceShape['listValues']> {
            return Effect.gen(function* () {
                const store = yield* IngressStore
                const rows = yield* store.listValues(definitionId)
                return rows.map(toValueView)
            })
        }

        upsertValue(
            definitionId: string,
            input: UpsertMiddlewareValueInput
        ): ReturnType<IngressServiceShape['upsertValue']> {
            return Effect.gen(function* () {
                const store = yield* IngressStore
                const definition = yield* store.findDefinition(definitionId)
                if (definition === null) {
                    return yield* Effect.fail(
                        new FleetNotFound({
                            reason: `No middleware ${definitionId}`,
                        })
                    )
                }
                const scope = yield* normalizeScope(input)
                yield* assertValueScope(
                    {
                        scopeKind:
                            definition.scopeKind as MiddlewareScope['scopeKind'],
                        groupId: definition.groupId,
                    },
                    scope
                )

                if (!isMiddlewareKind(definition.kind)) {
                    return yield* Effect.fail(
                        new FleetInvalid({
                            reason: `Middleware ${definitionId} has unknown kind '${definition.kind}'; fix the definition first.`,
                        })
                    )
                }
                const existing = yield* store.findValue({
                    definitionId,
                    ...scope,
                    envKind: input.envKind ?? null,
                })
                const others = (yield* store.listValues(definitionId))
                    .filter((row) => row.id !== existing?.id)
                    .map(toValueView)
                const candidate: EngineValueView = {
                    id: existing?.id ?? 'candidate',
                    definitionId,
                    scopeKind: scope.scopeKind,
                    groupId: scope.groupId ?? null,
                    serviceId: scope.serviceId ?? null,
                    envKind: input.envKind ?? null,
                    config: input.config,
                    enforced: input.enforced,
                }
                // Validate the config the way it will be used: base + every scope row + this one.
                const resolved = resolveMiddlewareValue(
                    definitionId,
                    definition.config,
                    [...others.map(toEngineValue), candidate],
                    {
                        groupId: scope.groupId ?? null,
                        serviceId: scope.serviceId ?? null,
                        envKind: input.envKind ?? '',
                    }
                )
                const issues = validateMiddleware(
                    definition.kind,
                    resolved.config
                )
                if (issues.length > 0) {
                    return yield* Effect.fail(
                        new FleetInvalid({
                            reason: `The value is invalid: ${issuesReason(issues)}`,
                        })
                    )
                }

                const existingId = existing?.id
                const row =
                    existingId === undefined
                        ? yield* store.insertValue({
                              definitionId,
                              ...scope,
                              envKind: input.envKind ?? null,
                              config: input.config,
                              enforced: input.enforced,
                          })
                        : yield* store.updateValue(existingId, {
                              config: input.config,
                              enforced: input.enforced,
                          })
                if (row === null) {
                    return yield* Effect.fail(
                        new FleetConflict({
                            reason: `Value ${existingId ?? ''} disappeared; retry.`,
                        })
                    )
                }
                return toValueView(row)
            })
        }

        deleteValue(
            definitionId: string,
            valueId: string
        ): ReturnType<IngressServiceShape['deleteValue']> {
            return Effect.gen(function* () {
                const store = yield* IngressStore
                const deleted = yield* store.deleteValue(definitionId, valueId)
                if (deleted === 0) {
                    return yield* Effect.fail(
                        new FleetNotFound({
                            reason: `No value ${valueId} on middleware ${definitionId}`,
                        })
                    )
                }
                return { success: true }
            })
        }

        preview(
            input: Parameters<IngressServiceShape['preview']>[0]
        ): ReturnType<IngressServiceShape['preview']> {
            return Effect.gen(function* () {
                const store = yield* IngressStore
                const all = yield* store.listDefinitions()
                const wanted =
                    input.definitionIds === undefined
                        ? all
                        : all.filter((row) =>
                              input.definitionIds?.includes(row.id)
                          )
                const values = yield* store.listValuesFor(
                    wanted.map((row) => row.id)
                )
                return previewMiddleware(
                    wanted.map((row) => ({
                        id: row.id,
                        name: row.name,
                        kind: row.kind,
                        config: row.config,
                        enabled: row.enabled,
                        scopeKind: row.scopeKind as
                            'global' | 'group' | 'service',
                        groupId: row.groupId,
                        serviceId: row.serviceId,
                    })),
                    values.map((row) => toEngineValue(toValueView(row))),
                    {
                        envKind: input.envKind,
                        groupId: input.groupId ?? null,
                        serviceId: input.serviceId ?? null,
                    }
                )
            })
        }

        listChains(): ReturnType<IngressServiceShape['listChains']> {
            return Effect.gen(function* () {
                const store = yield* IngressStore
                const rows = yield* store.listChains()
                return rows.map((row) => toChainView(row.chain, row.entries))
            })
        }

        getChain(id: string): ReturnType<IngressServiceShape['getChain']> {
            return Effect.gen(function* () {
                const store = yield* IngressStore
                const row = yield* store.findChain(id)
                if (row === null) {
                    return yield* Effect.fail(
                        new FleetNotFound({ reason: `No chain ${id}` })
                    )
                }
                return toChainView(row.chain, row.entries)
            })
        }

        createChain(
            input: CreateMiddlewareChainInput
        ): ReturnType<IngressServiceShape['createChain']> {
            return Effect.gen(function* () {
                const store = yield* IngressStore
                const scope = yield* normalizeScope(input)
                const existing = yield* store.findChainByName(input.name, scope)
                if (existing !== null) {
                    return yield* Effect.fail(
                        new FleetConflict({
                            reason: `A ${scope.scopeKind} chain named '${input.name}' already exists.`,
                        })
                    )
                }
                yield* assertEntries(input.entries)
                const row = yield* store.createChain(
                    {
                        name: input.name,
                        scopeKind: scope.scopeKind,
                        groupId: scope.groupId ?? null,
                        serviceId: scope.serviceId ?? null,
                        description: input.description ?? null,
                        enabled: input.enabled,
                    },
                    input.entries.map((entry) => ({
                        definitionId: entry.definitionId,
                        overrides: entry.overrides,
                        enabled: entry.enabled,
                    }))
                )
                return toChainView(row.chain, row.entries)
            })
        }

        updateChain(
            id: string,
            input: UpdateMiddlewareChainInput
        ): ReturnType<IngressServiceShape['updateChain']> {
            return Effect.gen(function* () {
                const store = yield* IngressStore
                const current = yield* store.findChain(id)
                if (current === null) {
                    return yield* Effect.fail(
                        new FleetNotFound({ reason: `No chain ${id}` })
                    )
                }
                if (
                    input.name !== undefined &&
                    input.name !== current.chain.name
                ) {
                    const clash = yield* store.findChainByName(input.name, {
                        scopeKind: current.chain
                            .scopeKind as MiddlewareScope['scopeKind'],
                        groupId: current.chain.groupId,
                        serviceId: current.chain.serviceId,
                    })
                    if (clash !== null && clash.id !== id) {
                        return yield* Effect.fail(
                            new FleetConflict({
                                reason: `A ${current.chain.scopeKind} chain named '${input.name}' already exists.`,
                            })
                        )
                    }
                }
                if (input.entries !== undefined) {
                    yield* assertEntries(input.entries)
                }
                const row = yield* store.updateChain(
                    id,
                    input.rowVersion,
                    {
                        ...(input.name === undefined
                            ? {}
                            : { name: input.name }),
                        ...(input.description === undefined
                            ? {}
                            : { description: input.description }),
                        ...(input.enabled === undefined
                            ? {}
                            : { enabled: input.enabled }),
                    },
                    input.entries?.map((entry) => ({
                        definitionId: entry.definitionId,
                        overrides: entry.overrides,
                        enabled: entry.enabled,
                    }))
                )
                if (row === null) {
                    return yield* Effect.fail(
                        new FleetConflict({
                            reason: `Chain ${id} changed since rowVersion ${String(input.rowVersion)}; re-read it and retry.`,
                        })
                    )
                }
                return toChainView(row.chain, row.entries)
            })
        }

        deleteChain(
            id: string
        ): ReturnType<IngressServiceShape['deleteChain']> {
            return Effect.gen(function* () {
                const store = yield* IngressStore
                const deleted = yield* store.deleteChain(id)
                if (deleted === 0) {
                    return yield* Effect.fail(
                        new FleetNotFound({ reason: `No chain ${id}` })
                    )
                }
                return { success: true }
            })
        }

        previewChain(
            id: string,
            input: {
                envKind: string
                groupId?: string | null
                serviceId?: string | null
            }
        ): ReturnType<IngressServiceShape['previewChain']> {
            return Effect.gen(function* () {
                const store = yield* IngressStore
                const found = yield* store.findChain(id)
                if (found === null) {
                    return yield* Effect.fail(
                        new FleetNotFound({ reason: `No chain ${id}` })
                    )
                }
                const definitions = yield* store.listDefinitions()
                const byId = new Map(
                    definitions.map((definition) => [definition.id, definition])
                )
                const values = yield* store.listValuesFor(
                    found.entries.map((entry) => entry.definitionId)
                )
                const engineValues = values.map((row) =>
                    toEngineValue(toValueView(row))
                )

                const items: MiddlewareChainPreview['items'] = []
                const issues: MiddlewareChainPreview['issues'] = []

                for (const entry of found.entries) {
                    const definition = byId.get(entry.definitionId)
                    if (definition === undefined) {
                        issues.push({
                            definitionId: entry.definitionId,
                            name: entry.definitionId,
                            code: 'unknown-kind',
                            message: `Entry ${entry.id} names a definition that no longer exists.`,
                        })
                        continue
                    }
                    if (!definition.enabled) {
                        issues.push({
                            definitionId: definition.id,
                            name: definition.name,
                            code: 'disabled',
                            message: `Middleware '${definition.name}' is disabled.`,
                        })
                        continue
                    }
                    if (!isMiddlewareKind(definition.kind)) {
                        issues.push({
                            definitionId: definition.id,
                            name: definition.name,
                            code: 'unknown-kind',
                            message: `Middleware '${definition.name}' has unknown kind '${definition.kind}'.`,
                        })
                        continue
                    }
                    const resolved = resolveMiddlewareValue(
                        definition.id,
                        definition.config,
                        engineValues,
                        {
                            groupId:
                                definition.scopeKind === 'group'
                                    ? definition.groupId
                                    : definition.scopeKind === 'service'
                                      ? (input.groupId ?? null)
                                      : null,
                            serviceId:
                                definition.scopeKind === 'service'
                                    ? definition.serviceId
                                    : null,
                            envKind: input.envKind,
                        }
                    )
                    const config = mergeMiddlewareConfig(
                        resolved.config,
                        entry.overrides
                    )
                    const entryIssues = validateMiddleware(
                        definition.kind,
                        config
                    )
                    if (entryIssues.length > 0) {
                        issues.push({
                            definitionId: definition.id,
                            name: definition.name,
                            code: 'invalid',
                            message: `Middleware '${definition.name}' is invalid.`,
                        })
                    }
                    items.push({
                        definitionId: definition.id,
                        name: definition.name,
                        kind: definition.kind,
                        position: entry.position,
                        enabled: entry.enabled,
                        rendered:
                            !entry.enabled || entryIssues.length > 0
                                ? null
                                : renderMiddleware(definition.kind, config),
                        issues: [...entryIssues],
                    })
                }

                return { items, issues }
            })
        }

        listRoutes(): ReturnType<IngressServiceShape['listRoutes']> {
            return Effect.gen(function* () {
                const store = yield* IngressStore
                const rows = yield* store.listRoutes()
                return rows.map((row) =>
                    toRouteView(row.route, row.serviceName)
                )
            })
        }

        getRoute(id: string): ReturnType<IngressServiceShape['getRoute']> {
            return Effect.gen(function* () {
                const store = yield* IngressStore
                const row = yield* store.findRoute(id)
                if (row === null) {
                    return yield* Effect.fail(
                        new FleetNotFound({ reason: `No route ${id}` })
                    )
                }
                return toRouteView(row.route, row.serviceName)
            })
        }

        createRoute(
            input: CreateIngressRouteInput
        ): ReturnType<IngressServiceShape['createRoute']> {
            return Effect.gen(function* () {
                const store = yield* IngressStore
                const serviceName = yield* store.serviceName(input.serviceId)
                if (serviceName === null) {
                    return yield* Effect.fail(
                        new FleetInvalid({
                            reason: `No service ${input.serviceId}`,
                        })
                    )
                }
                const clash = yield* store.findRouteByName(input.name)
                if (clash !== null) {
                    return yield* Effect.fail(
                        new FleetConflict({
                            reason: `A route named '${input.name}' already exists.`,
                        })
                    )
                }
                yield* assertRouteChains(store, input.chains)
                yield* assertUdpRoute(input)
                yield* assertRouteTarget(input)
                const row = yield* store.createRoute({
                    name: input.name,
                    owner: 'operator',
                    source: 'platform',
                    sourceRef: null,
                    serviceId: input.serviceId,
                    port: input.port,
                    externalUrl: input.externalUrl,
                    protocol: input.protocol,
                    matcher: input.matcher,
                    priority: input.priority,
                    chains: [...input.chains],
                    tls: input.tls,
                    redirects: [],
                    split: input.split,
                    visibility: input.visibility,
                    enabled: input.enabled,
                })
                return toRouteView(row, serviceName)
            })
        }

        updateRoute(
            id: string,
            input: UpdateIngressRouteInput
        ): ReturnType<IngressServiceShape['updateRoute']> {
            return Effect.gen(function* () {
                const store = yield* IngressStore
                const current = yield* store.findRoute(id)
                if (current === null) {
                    return yield* Effect.fail(
                        new FleetNotFound({ reason: `No route ${id}` })
                    )
                }
                if (
                    input.name !== undefined &&
                    input.name !== current.route.name
                ) {
                    const clash = yield* store.findRouteByName(input.name)
                    if (clash !== null && clash.id !== id) {
                        return yield* Effect.fail(
                            new FleetConflict({
                                reason: `A route named '${input.name}' already exists.`,
                            })
                        )
                    }
                }
                if (input.chains !== undefined) {
                    yield* assertRouteChains(store, input.chains)
                }
                yield* assertUdpRoute({
                    protocol: input.protocol ?? current.route.protocol,
                    matcher: input.matcher ?? matcherOf(current.route.matcher),
                    chains: input.chains ?? current.route.chains,
                    tls: input.tls ?? current.route.tls,
                })
                yield* assertRouteTarget({
                    protocol: input.protocol ?? current.route.protocol,
                    externalUrl:
                        input.externalUrl === undefined
                            ? current.route.externalUrl
                            : input.externalUrl,
                    port:
                        input.port === undefined
                            ? current.route.port
                            : input.port,
                    split:
                        input.split === undefined
                            ? current.route.split
                            : input.split,
                })
                const row = yield* store.updateRoute(id, input.rowVersion, {
                    ...(input.name === undefined ? {} : { name: input.name }),
                    ...(input.port === undefined ? {} : { port: input.port }),
                    ...(input.externalUrl === undefined
                        ? {}
                        : { externalUrl: input.externalUrl }),
                    ...(input.protocol === undefined
                        ? {}
                        : { protocol: input.protocol }),
                    ...(input.matcher === undefined
                        ? {}
                        : { matcher: input.matcher }),
                    ...(input.priority === undefined
                        ? {}
                        : { priority: input.priority }),
                    ...(input.chains === undefined
                        ? {}
                        : { chains: [...input.chains] }),
                    ...(input.tls === undefined ? {} : { tls: input.tls }),
                    ...(input.split === undefined
                        ? {}
                        : { split: input.split }),
                    ...(input.visibility === undefined
                        ? {}
                        : { visibility: input.visibility }),
                    ...(input.enabled === undefined
                        ? {}
                        : { enabled: input.enabled }),
                })
                if (row === null) {
                    return yield* Effect.fail(
                        new FleetConflict({
                            reason: `Route ${id} changed since rowVersion ${String(input.rowVersion)}; re-read it and retry.`,
                        })
                    )
                }
                return toRouteView(row, current.serviceName)
            })
        }

        deleteRoute(
            id: string
        ): ReturnType<IngressServiceShape['deleteRoute']> {
            return Effect.gen(function* () {
                const store = yield* IngressStore
                const deleted = yield* store.deleteRoute(id)
                if (deleted === 0) {
                    return yield* Effect.fail(
                        new FleetNotFound({
                            reason: `No operator route ${id}`,
                        })
                    )
                }
                return { success: true }
            })
        }

        compiled(envKind: string): ReturnType<IngressServiceShape['compiled']> {
            return Effect.gen(function* () {
                const store = yield* IngressStore
                const active = yield* store.findActiveSnapshot(envKind)
                if (active === null) {
                    return yield* Effect.fail(
                        new FleetNotFound({
                            reason: `No published document for '${envKind}'.`,
                        })
                    )
                }
                return {
                    envKind: active.envKind,
                    snapshotId: active.id,
                    hash: active.hash,
                    content: active.content,
                }
            })
        }

        publish(
            input: Parameters<IngressServiceShape['publish']>[0]
        ): ReturnType<IngressServiceShape['publish']> {
            return Effect.gen(function* () {
                const store = yield* IngressStore
                // `input.lane` is accepted for wire compatibility only: a publish compiles every
                // lane the routes' visibility allows, so a stale optional field cannot publish
                // half the plane.
                const routeRows = (yield* store.listRoutes()).filter(
                    (row) => row.route.enabled
                )
                if (routeRows.length === 0) {
                    return yield* Effect.fail(
                        new FleetInvalid({
                            reason: `There is no enabled route to publish for '${input.envKind}'.`,
                        })
                    )
                }

                // ── THE BOUNDARY SETTINGS ARE ENFORCED HERE, NOT STORED DECORATION ──────
                // `network.stance` and `network.mutualTls` are group values. Resolve them for
                // every published route's group and write the honest per-runtime report. If a
                // group requires mutual TLS this dataplane cannot deliver, the publish is
                // REFUSED: admitting traffic that was asked to be authenticated is the one
                // outcome the setting exists to prevent.
                const groupPolicies = yield* store.groupPoliciesForServices(
                    [...new Set(routeRows.map((row) => row.route.serviceId))],
                    input.envKind
                )
                if (groupPolicies.size > 0) {
                    const runtimeKind = ingressRuntimeKind()
                    // Several services can share a boundary group; the report is per group.
                    const byGroup = new Map<string, BoundaryGroupPolicy>()
                    for (const policy of groupPolicies.values()) {
                        byGroup.set(policy.groupId, policy)
                    }
                    const evaluated = [...byGroup.values()].map((policy) => ({
                        policy,
                        plan: planWorkloadTrafficPolicy({
                            runtimeKind,
                            stance: policy.stance,
                            mutualTls: policy.mutualTls,
                            // The provisioning plane here mounts no client CA into
                            // Traefik and injects no workload certificate. Those are
                            // facts, not guesses; a future sidecar/cert plane flips
                            // them and the same plan starts emitting fragments.
                            material: {
                                edgeCaFile: false,
                                workloadCert: false,
                            },
                        }),
                    }))
                    yield* store.recordTrafficPolicyReports(
                        evaluated.map(({ policy, plan }) =>
                            toTrafficPolicyReportView(plan, {
                                envKind: input.envKind,
                                scopeKind: 'group',
                                groupId: policy.groupId,
                            })
                        )
                    )
                    const refusal = evaluated
                        .map(({ plan }) => assertTrafficPolicyClaimable(plan))
                        .find((reason): reason is string => reason !== null)
                    if (refusal !== undefined) {
                        return yield* Effect.fail(
                            new FleetInvalid({
                                reason: `Refused to publish: ${refusal}`,
                            })
                        )
                    }
                }

                const definitions = yield* store.listDefinitions()
                const values = yield* store.listValuesFor(
                    definitions.map((definition) => definition.id)
                )
                const preview = previewMiddleware(
                    definitions.map((definition) => ({
                        id: definition.id,
                        name: definition.name,
                        kind: definition.kind,
                        config: definition.config,
                        enabled: definition.enabled,
                        scopeKind: definition.scopeKind as
                            'global' | 'group' | 'service',
                        groupId: definition.groupId,
                        serviceId: definition.serviceId,
                    })),
                    values.map((row) => toEngineValue(toValueView(row))),
                    { envKind: input.envKind }
                )
                const resolved: EngineDefinitionView[] = preview.items.map(
                    (item) => ({
                        id: item.definitionId,
                        name: item.name,
                        kind: item.kind,
                        config: item.config,
                        enabled: true,
                    })
                )

                const chainRows = yield* store.listChains()
                const chains: ChainView[] = chainRows.map(
                    ({ chain, entries }) => ({
                        id: chain.id,
                        name: chain.name,
                        enabled: chain.enabled,
                        entries: entries.map((entry) => ({
                            definitionId: entry.definitionId,
                            position: entry.position,
                            overrides: entry.overrides,
                            enabled: entry.enabled,
                        })),
                    })
                )

                const splitIds = routeRows.flatMap((row) => {
                    const split = row.route.split as StoredSplit | null
                    return (split?.backends ?? []).map(
                        (backend) => backend.serviceId
                    )
                })
                const splitNames = yield* store.serviceNames(splitIds)

                const routeEntries = routeRows.map((row) => {
                    const matcher = matcherOf(row.route.matcher)
                    const split = row.route.split as StoredSplit | null
                    const visibility: 'private' | 'public' =
                        row.route.visibility === 'public' ? 'public' : 'private'
                    const view: RouteView = {
                        name: row.route.name,
                        ...(row.route.externalUrl !== null
                            ? { external: { url: row.route.externalUrl } }
                            : {
                                  serviceName: row.serviceName,
                                  ...(row.route.port === null
                                      ? {}
                                      : { port: row.route.port }),
                              }),
                        protocol: row.route.protocol === 'udp' ? 'udp' : 'http',
                        hosts: matcher.hosts,
                        pathPrefix: matcher.pathPrefix,
                        methods: matcher.methods,
                        headers: matcher.headers,
                        priority: row.route.priority,
                        tls: row.route.tls as RouteView['tls'],
                        chains: row.route.chains,
                        enabled: true,
                        ...(split?.backends === undefined
                            ? {}
                            : {
                                  split: split.backends.map((backend) => ({
                                      serviceName:
                                          splitNames.get(backend.serviceId) ??
                                          backend.serviceId,
                                      port: backend.port,
                                      weight: backend.weight,
                                  })),
                              }),
                    }
                    return { visibility, view }
                })

                // The lane dataplane has no UDP entrypoint; publishing a UDP router would
                // make the console say "Live" while the merge drops it. Refuse it at publish
                // time instead of pretending.
                const udpRoute = routeEntries.find(
                    (entry) => entry.view.protocol === 'udp'
                )
                if (udpRoute !== undefined) {
                    return yield* Effect.fail(
                        new FleetInvalid({
                            reason: `Route '${udpRoute.view.name}' uses UDP, but the lane dataplane has no UDP entrypoint. Remove the UDP route or publish a TCP route.`,
                        })
                    )
                }

                // One document per lane. A private route is compiled into local+private only; a
                // public route into all three. Compiling per lane (rather than once and copying)
                // keeps lane-suffixed router/service/middleware names and lane entrypoints correct.
                const laneDocuments: {
                    lane: IngressPublishLane
                    hash: string
                    document: IngressDocument
                }[] = []
                for (const lane of INGRESS_PUBLISH_LANES) {
                    const laneRoutes = routeEntries
                        .filter((entry) =>
                            publishLanesForVisibility(
                                entry.visibility
                            ).includes(lane)
                        )
                        .map((entry) => entry.view)
                    const result = compileIngress({
                        lane,
                        routes: laneRoutes,
                        chains,
                        definitions: resolved,
                        // The merge owns the ACME/public-TLS remap; the fleet tier only names the
                        // platform entrypoint that belongs to this lane.
                        edgeEntrypoints: {
                            web: INGRESS_LANE_ENTRYPOINTS[lane],
                            websecure: INGRESS_LANE_ENTRYPOINTS[lane],
                        },
                    })
                    if (result.errors.length > 0) {
                        return yield* Effect.fail(
                            new FleetInvalid({
                                reason: `Refused to publish lane '${lane}': ${result.errors
                                    .map(
                                        (error) =>
                                            `${error.route}: ${error.message}${error.issues === undefined ? '' : ` (${issuesReason(error.issues)})`}`
                                    )
                                    .join('; ')}`,
                            })
                        )
                    }
                    laneDocuments.push({
                        lane,
                        hash: hashLaneDocument(
                            input.envKind,
                            lane,
                            result.document
                        ),
                        document: result.document,
                    })
                }

                // The snapshot is the audit trail. It carries the union of the lane documents (so
                // `compiled` answers "which routers exist") plus each lane's document and hash (so
                // a future rollback has the exact data it made live).
                const snapshotContent: Record<string, unknown> = {
                    http: {
                        routers: mergeLane(
                            laneDocuments.map(
                                (lane) => lane.document.http.routers
                            )
                        ),
                        services: mergeLane(
                            laneDocuments.map(
                                (lane) => lane.document.http.services
                            )
                        ),
                        middlewares: mergeLane(
                            laneDocuments.map(
                                (lane) => lane.document.http.middlewares
                            )
                        ),
                        serversTransports: mergeLane(
                            laneDocuments.map(
                                (lane) => lane.document.http.serversTransports
                            )
                        ),
                    },
                    udp: {
                        routers: mergeLane(
                            laneDocuments.map(
                                (lane) => lane.document.udp.routers
                            )
                        ),
                        services: mergeLane(
                            laneDocuments.map(
                                (lane) => lane.document.udp.services
                            )
                        ),
                    },
                    lanes: Object.fromEntries(
                        laneDocuments.map((lane) => [
                            lane.lane,
                            {
                                hash: lane.hash,
                                document: lane.document,
                            },
                        ])
                    ),
                }
                const hash = hashDocument(input.envKind, snapshotContent)

                const activeLanes =
                    (yield* store.listActiveLanePublications()).filter(
                        (row) => row.envKind === input.envKind
                    )
                const activeByLane = new Map(
                    activeLanes.map((row) => [row.lane, row])
                )
                const lanesNoop =
                    activeLanes.length === laneDocuments.length &&
                    laneDocuments.every(
                        (lane) =>
                            activeByLane.get(lane.lane)?.hash === lane.hash
                    )
                const active = yield* store.findActiveSnapshot(input.envKind)
                if (lanesNoop && active !== null && active.hash === hash) {
                    return {
                        snapshotId: active.id,
                        hash,
                        envKind: active.envKind,
                        createdAt: active.createdAt.toISOString(),
                        noop: true,
                    }
                }

                const row = yield* store.publishLanePublications({
                    envKind: input.envKind,
                    hash,
                    content: snapshotContent,
                    reason: input.reason,
                    actor: input.actor ?? null,
                    lanes: laneDocuments.map((lane) => ({
                        lane: lane.lane,
                        hash: lane.hash,
                        document: lane.document,
                    })),
                })
                return {
                    snapshotId: row.id,
                    hash: row.hash,
                    envKind: row.envKind,
                    createdAt: row.createdAt.toISOString(),
                    noop: false,
                }
            })
        }

        snapshots(
            input: Parameters<IngressServiceShape['snapshots']>[0]
        ): ReturnType<IngressServiceShape['snapshots']> {
            return Effect.gen(function* () {
                const store = yield* IngressStore
                const rows = yield* store.listSnapshots(
                    input.envKind,
                    input.limit ?? 50
                )
                return rows
                    .slice()
                    .sort(
                        (left, right) =>
                            right.createdAt.getTime() - left.createdAt.getTime()
                    )
                    .map(toSnapshotView)
            })
        }

        rollback(
            input: Parameters<IngressServiceShape['rollback']>[0]
        ): ReturnType<IngressServiceShape['rollback']> {
            return Effect.gen(function* () {
                const store = yield* IngressStore
                const snapshot = yield* store.findSnapshot(input.snapshotId)
                if (snapshot === null) {
                    return yield* Effect.fail(
                        new FleetNotFound({
                            reason: `No snapshot ${input.snapshotId}`,
                        })
                    )
                }
                const row = yield* store.activateSnapshot(input.snapshotId)
                if (row === null) {
                    return yield* Effect.fail(
                        new FleetNotFound({
                            reason: `No snapshot ${input.snapshotId}`,
                        })
                    )
                }
                return {
                    snapshotId: row.id,
                    hash: row.hash,
                    envKind: row.envKind,
                    createdAt: row.createdAt.toISOString(),
                    noop: false,
                }
            })
        }
    }
}

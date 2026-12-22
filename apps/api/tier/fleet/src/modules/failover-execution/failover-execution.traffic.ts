import type { Effect } from 'effect'

import {
    DNS_SWITCH_MANUAL_PATH,
    DNS_SWITCH_UNAVAILABLE_CODE,
    DNS_SWITCH_DEPENDENCY,
} from '@deployer/fleet-contracts/modules/failover-execution/schemas'
import type { NodeNetworkConfigRepository } from '@deployer/shared/core/modules/reachability/repositories/node-network-config.repository'

import type { DnsProviderRegistryServices } from '@/shared/dns/dns-provider-registry.service'

import type { NodeInventoryPort } from '../cluster/cluster.ports'

/**
 * I03 F5 — live multi-region failover traffic routing.
 *
 * The switch adapter works over a small routing transport abstraction:
 * DNS records through the configured DNS providers, or edge/weighted routes
 * provided by another transport. The planner below is pure — it turns the
 * resolved region endpoints + current routes into an ordered, idempotent list
 * of create/update/delete actions. Both switch and restore converge on the
 * same identity keys, so replaying a switch or a rollback is a no-op instead
 * of a second mutation.
 */

export const FAILOVER_TRAFFIC_RECORD_TYPES = [
    'A',
    'AAAA',
    'CNAME',
    'ALIAS',
] as const

export const FAILOVER_TRAFFIC_TRANSPORT_DEPENDENCY = 'global-dns-switch'
export const FAILOVER_TRAFFIC_DNS_DEPENDENCY = 'dns-provider'
export const FAILOVER_TRAFFIC_RECORD_DEPENDENCY = 'dns-record'
export const FAILOVER_TRAFFIC_EDGE_DEPENDENCY = 'edge-traffic-control'

/** Concrete refusal shape a traffic capability/transport rejects with. */
export class FailoverCapabilityRefusal extends Error {
    readonly code: string
    readonly dependency: string
    readonly reason: string
    readonly manualPath: string

    constructor(input: {
        readonly code: string
        readonly dependency: string
        readonly reason: string
        readonly manualPath?: string
    }) {
        super(input.reason)
        this.name = 'FailoverCapabilityRefusal'
        this.code = input.code
        this.dependency = input.dependency
        this.reason = input.reason
        this.manualPath = input.manualPath ?? DNS_SWITCH_MANUAL_PATH
    }
}

export type FailoverTrafficMode = 'weighted' | 'flip'
export type FailoverTrafficKind = 'dns' | 'edge'

export type FailoverTrafficRoute = {
    readonly id: string
    readonly kind: FailoverTrafficKind
    readonly provider: string
    readonly accountId: string | null
    readonly zoneId: string | null
    readonly name: string
    readonly type: string
    readonly value: string
    readonly weight: number | null
    readonly ttl?: number | undefined
    readonly proxied?: boolean | undefined
    readonly comment?: string | null | undefined
    readonly tags?: readonly string[] | undefined
}

export type NewFailoverTrafficRoute = Omit<FailoverTrafficRoute, 'id'> & {
    readonly id?: string | undefined
}

export type FailoverTrafficEndpoint = {
    readonly region: string
    readonly kind: FailoverTrafficKind
    readonly value: string
    readonly weight?: number | undefined
}

export type FailoverTrafficEndpoints = {
    readonly from: readonly FailoverTrafficEndpoint[]
    readonly to: readonly FailoverTrafficEndpoint[]
}

export type FailoverTrafficAction =
    | {
          readonly type: 'create'
          readonly route: NewFailoverTrafficRoute
      }
    | {
          readonly type: 'update'
          readonly route: FailoverTrafficRoute
          readonly weight: number | null
      }
    | {
          readonly type: 'delete'
          readonly route: FailoverTrafficRoute
      }

export type FailoverTrafficPlan = {
    readonly mode: FailoverTrafficMode
    readonly already: boolean
    readonly previous: readonly FailoverTrafficRoute[]
    readonly actions: readonly FailoverTrafficAction[]
}

export type FailoverTrafficPlanFailure = {
    readonly code: string
    readonly dependency: string
    readonly reason: string
    readonly manualPath: string
}

export type FailoverTrafficPlanResult =
    | { readonly ok: true; readonly plan: FailoverTrafficPlan }
    | { readonly ok: false; readonly refusal: FailoverTrafficPlanFailure }

export type FailoverTrafficCapability =
    | {
          readonly available: true
          readonly dependency: string
          readonly mode: FailoverTrafficMode
          readonly targetWeight?: number | undefined
          readonly detail: string
      }
    | {
          readonly available: false
          readonly code: string
          readonly dependency: string
          readonly reason: string
          readonly manualPath: string
      }

export type FailoverTrafficEndpointInput = {
    readonly organizationId: string
    readonly environmentId?: string | null | undefined
    readonly projectId?: string | null | undefined
    readonly fromRegion: string
    readonly toRegion: string
    readonly executionId?: string | undefined
}

/**
 * Everything the live DNS transport leaves open in the Effect context: the
 * DNS provider registry (and its adapters), the node inventory and the
 * per-node network addresses. Tests inject fake transports without needing
 * any of these.
 */
export type FailoverTrafficTransportEnv =
    | DnsProviderRegistryServices
    | NodeInventoryPort
    | NodeNetworkConfigRepository

export type FailoverTrafficTransportShape = {
    readonly capability: () => Effect.Effect<
        FailoverTrafficCapability,
        never,
        FailoverTrafficTransportEnv
    >
    readonly endpoints: (
        input: FailoverTrafficEndpointInput
    ) => Effect.Effect<
        FailoverTrafficEndpoints,
        FailoverCapabilityRefusal,
        FailoverTrafficTransportEnv
    >
    readonly listRoutes: () => Effect.Effect<
        readonly FailoverTrafficRoute[],
        FailoverCapabilityRefusal,
        FailoverTrafficTransportEnv
    >
    readonly createRoute: (
        route: NewFailoverTrafficRoute
    ) => Effect.Effect<
        FailoverTrafficRoute,
        FailoverCapabilityRefusal,
        FailoverTrafficTransportEnv
    >
    readonly updateRoute: (
        route: FailoverTrafficRoute,
        update: { readonly weight: number | null }
    ) => Effect.Effect<
        FailoverTrafficRoute,
        FailoverCapabilityRefusal,
        FailoverTrafficTransportEnv
    >
    readonly deleteRoute: (
        route: FailoverTrafficRoute
    ) => Effect.Effect<
        void,
        FailoverCapabilityRefusal,
        FailoverTrafficTransportEnv
    >
}

/** Normalize an address/content/value for equality checks (not for writes). */
export function normalizeTrafficValue(value: string): string {
    const trimmed = value.trim().toLowerCase()
    if (trimmed === '') return ''
    if (trimmed.startsWith('http://') || trimmed.startsWith('https://')) {
        try {
            return new URL(trimmed).hostname.toLowerCase().replace(/\.$/, '')
        } catch {
            // fall through to manual parsing
        }
    }
    const withoutPath = trimmed.split('/')[0] ?? trimmed
    const parts = withoutPath.replace(/^\[(.*)\](?::\d+)?$/, '$1')
    const colonCount = (parts.match(/:/g) ?? []).length
    const withoutPort = colonCount === 1 ? parts.replace(/:\d+$/, '') : parts
    return withoutPort.replace(/\.$/, '')
}

export function isSwitchableTrafficRoute(route: {
    readonly type: string
}): boolean {
    const type = route.type.trim().toUpperCase()
    return (FAILOVER_TRAFFIC_RECORD_TYPES as readonly string[]).includes(type)
}

/**
 * Routes that carry the same name/type/provider, used to keep weighted
 * records grouped (one group becomes one weighted route set).
 */
export function routeGroupKey(route: {
    readonly kind: string
    readonly provider: string
    readonly accountId: string | null
    readonly zoneId: string | null
    readonly name: string
    readonly type: string
}): string {
    return [
        route.kind,
        route.provider,
        route.accountId ?? '',
        route.zoneId ?? '',
        route.name.trim().toLowerCase(),
        route.type.trim().toUpperCase(),
    ].join('|')
}

/** Identity of a route value within its group, ignoring weight/id. */
export function routeIdentity(route: {
    readonly kind: string
    readonly provider: string
    readonly accountId: string | null
    readonly zoneId: string | null
    readonly name: string
    readonly type: string
    readonly value: string
}): string {
    return `${routeGroupKey(route)}|${normalizeTrafficValue(route.value)}`
}

export function routeMatchesEndpoint(
    route: FailoverTrafficRoute,
    endpoint: FailoverTrafficEndpoint
): boolean {
    return (
        route.kind === endpoint.kind &&
        normalizeTrafficValue(route.value) ===
            normalizeTrafficValue(endpoint.value)
    )
}

export function matchingTrafficRoutes(
    routes: readonly FailoverTrafficRoute[],
    endpoints: readonly FailoverTrafficEndpoint[]
): FailoverTrafficRoute[] {
    const seen = new Set<string>()
    const matched: FailoverTrafficRoute[] = []
    for (const route of routes) {
        if (
            !endpoints.some((endpoint) => routeMatchesEndpoint(route, endpoint))
        ) {
            continue
        }
        if (seen.has(route.id)) continue
        seen.add(route.id)
        matched.push(route)
    }
    return matched
}

function routeWithoutId(route: FailoverTrafficRoute): NewFailoverTrafficRoute {
    return {
        id: undefined,
        kind: route.kind,
        provider: route.provider,
        accountId: route.accountId,
        zoneId: route.zoneId,
        name: route.name,
        type: route.type,
        value: route.value,
        weight: route.weight,
        ttl: route.ttl,
        proxied: route.proxied,
        comment: route.comment,
        tags: route.tags,
    }
}

function clampTargetWeight(value: number | undefined): number {
    if (typeof value !== 'number' || !Number.isFinite(value)) return 100
    return Math.min(100, Math.max(1, Math.round(value)))
}

function distributeTargetWeight(
    endpoints: readonly FailoverTrafficEndpoint[],
    totalWeight: number
): Array<{ readonly value: string; readonly weight: number }> {
    if (endpoints.length === 0) return []
    if (endpoints.length === 1) {
        const only = endpoints[0]
        return only === undefined
            ? []
            : [{ value: only.value, weight: totalWeight }]
    }
    const explicit = endpoints.every(
        (endpoint) =>
            typeof endpoint.weight === 'number' &&
            Number.isFinite(endpoint.weight) &&
            endpoint.weight > 0
    )
    if (explicit) {
        const sum = endpoints.reduce(
            (total, endpoint) => total + (endpoint.weight ?? 0),
            0
        )
        if (sum > 0) {
            return endpoints.map((endpoint) => ({
                value: endpoint.value,
                weight: Math.max(
                    1,
                    Math.round(((endpoint.weight ?? 0) / sum) * totalWeight)
                ),
            }))
        }
    }
    const base = Math.floor(totalWeight / endpoints.length)
    const remainder = totalWeight - base * endpoints.length
    return endpoints
        .map((endpoint, index) => ({
            value: endpoint.value,
            weight: Math.max(0, base + (index < remainder ? 1 : 0)),
        }))
        .filter((entry) => entry.weight > 0)
}

function refusal(
    code: string,
    dependency: string,
    reason: string,
    manualPath: string = DNS_SWITCH_MANUAL_PATH
): FailoverTrafficPlanFailure {
    return { code, dependency, reason, manualPath }
}

/**
 * Plan a switch from `fromRegion` endpoints to `toRegion` endpoints.
 *
 * `flip` creates target records first, then deletes source records. `weighted`
 * creates/updates target records and moves the source records' weight to
 * `100 - targetWeight`. Routes already pointing at the target region with no
 * source routes left are treated as an idempotent replay (no actions).
 */
export function planTrafficSwitch(input: {
    readonly executionId: string
    readonly mode: FailoverTrafficMode
    readonly targetWeight?: number | undefined
    readonly fromRegion: string
    readonly toRegion: string
    readonly endpoints: FailoverTrafficEndpoints
    readonly routes: readonly FailoverTrafficRoute[]
}): FailoverTrafficPlanResult {
    const sourceMatches = matchingTrafficRoutes(
        input.routes,
        input.endpoints.from
    )
    const targetMatches = matchingTrafficRoutes(
        input.routes,
        input.endpoints.to
    )
    if (sourceMatches.length === 0) {
        if (targetMatches.length > 0) {
            return {
                ok: true,
                plan: {
                    mode: input.mode,
                    already: true,
                    previous: [],
                    actions: [],
                },
            }
        }
        return {
            ok: false,
            refusal: refusal(
                'traffic_route_not_found',
                FAILOVER_TRAFFIC_RECORD_DEPENDENCY,
                `No DNS or edge traffic route resolves to source region '${input.fromRegion}' or target region '${input.toRegion}'. Configure the region routing records or switch the traffic manually using the runbook.`
            ),
        }
    }

    const creates: FailoverTrafficAction[] = []
    const updates: FailoverTrafficAction[] = []
    const deletes: FailoverTrafficAction[] = []
    const createdKeys = new Set<string>()
    const deletedIds = new Set<string>()
    const updatedRouteIds = new Set<string>()

    const pushDelete = (route: FailoverTrafficRoute) => {
        if (deletedIds.has(route.id)) return
        deletedIds.add(route.id)
        deletes.push({ type: 'delete', route })
    }
    const pushUpdate = (route: FailoverTrafficRoute, weight: number | null) => {
        if (updatedRouteIds.has(route.id)) return
        if (route.weight === weight) return
        updatedRouteIds.add(route.id)
        updates.push({ type: 'update', route, weight })
    }
    const pushCreate = (route: NewFailoverTrafficRoute) => {
        const identity = routeIdentity(route)
        if (createdKeys.has(identity)) return
        if (
            input.routes.some((current) => routeIdentity(current) === identity)
        ) {
            return
        }
        createdKeys.add(identity)
        creates.push({ type: 'create', route })
    }

    if (input.mode === 'flip') {
        const targetEndpoints = input.endpoints.to
        sourceMatches.forEach((sourceRoute, index) => {
            const endpoint =
                targetEndpoints[index % Math.max(1, targetEndpoints.length)] ??
                targetEndpoints[0]
            if (endpoint === undefined) return
            const desired: NewFailoverTrafficRoute = {
                ...routeWithoutId(sourceRoute),
                value: endpoint.value,
                weight: null,
            }
            pushCreate(desired)
            pushDelete(sourceRoute)
        })
    } else {
        const targetWeight = clampTargetWeight(input.targetWeight)
        const sourceWeight = 100 - targetWeight
        const groups = new Map<string, FailoverTrafficRoute[]>()
        for (const route of sourceMatches) {
            const key = routeGroupKey(route)
            const list = groups.get(key) ?? []
            list.push(route)
            groups.set(key, list)
        }
        for (const group of groups.values()) {
            const template = group[0]
            if (template === undefined) continue
            const targetRoutes = distributeTargetWeight(
                input.endpoints.to,
                targetWeight
            )
            for (const target of targetRoutes) {
                const desired: NewFailoverTrafficRoute = {
                    ...routeWithoutId(template),
                    value: target.value,
                    weight: target.weight,
                }
                pushCreate(desired)
                const existing = input.routes.find(
                    (route) => routeIdentity(route) === routeIdentity(desired)
                )
                if (existing !== undefined) {
                    if (existing.weight !== target.weight) {
                        const existingIdentity = routeIdentity(existing)
                        const alreadyCreated = creates.some(
                            (action) =>
                                action.type === 'create' &&
                                routeIdentity(action.route) === existingIdentity
                        )
                        if (!alreadyCreated) {
                            pushUpdate(existing, target.weight)
                        }
                    }
                }
            }
            for (const route of group) {
                if (sourceWeight > 0) {
                    pushUpdate(route, sourceWeight)
                } else {
                    pushDelete(route)
                }
            }
        }
    }

    const actions = [...creates, ...updates, ...deletes]
    return {
        ok: true,
        plan: {
            mode: input.mode,
            already: actions.length === 0,
            previous: sourceMatches,
            actions,
        },
    }
}

/**
 * Plan a rollback/relinquish.
 *
 * With `snapshot` (the routes captured before the switch, persisted in the
 * switch step output) the transport converges back to that exact route set.
 * Without it, target-region routes are restored symmetrically to the source
 * region endpoints. Both paths are idempotent.
 */
export function planTrafficRestore(input: {
    readonly fromRegion: string
    readonly toRegion: string
    readonly mode?: FailoverTrafficMode | undefined
    readonly endpoints: FailoverTrafficEndpoints
    readonly routes: readonly FailoverTrafficRoute[]
    readonly snapshot?: readonly FailoverTrafficRoute[] | undefined
}): FailoverTrafficPlanResult {
    const creates: FailoverTrafficAction[] = []
    const updates: FailoverTrafficAction[] = []
    const deletes: FailoverTrafficAction[] = []
    const createdKeys = new Set<string>()
    const deletedIds = new Set<string>()
    const updatedRouteIds = new Set<string>()

    const pushDelete = (route: FailoverTrafficRoute) => {
        if (deletedIds.has(route.id)) return
        deletedIds.add(route.id)
        deletes.push({ type: 'delete', route })
    }
    const pushUpdate = (route: FailoverTrafficRoute, weight: number | null) => {
        if (updatedRouteIds.has(route.id)) return
        if (route.weight === weight) return
        updatedRouteIds.add(route.id)
        updates.push({ type: 'update', route, weight })
    }
    const pushCreate = (route: NewFailoverTrafficRoute) => {
        const identity = routeIdentity(route)
        if (createdKeys.has(identity)) return
        createdKeys.add(identity)
        creates.push({ type: 'create', route })
    }

    const snapshot =
        input.snapshot !== undefined && input.snapshot.length > 0
            ? input.snapshot
            : null

    if (snapshot !== null) {
        const desiredIdentities = new Set(
            snapshot.map((route) => routeIdentity(route))
        )
        const desiredGroups = new Set(
            snapshot.map((route) => routeGroupKey(route))
        )
        const relevantIds = new Set<string>()
        const relevant = input.routes.filter((route) => {
            const matchesRegion =
                matchingTrafficRoutes([route], input.endpoints.from).length >
                    0 ||
                matchingTrafficRoutes([route], input.endpoints.to).length > 0
            const matchesGroup = desiredGroups.has(routeGroupKey(route))
            if (!matchesRegion && !matchesGroup) return false
            if (relevantIds.has(route.id)) return false
            relevantIds.add(route.id)
            return true
        })
        for (const desired of snapshot) {
            const existing = input.routes.find(
                (route) => routeIdentity(route) === routeIdentity(desired)
            )
            if (existing === undefined) {
                pushCreate(routeWithoutId(desired))
                continue
            }
            if (existing.weight !== desired.weight) {
                pushUpdate(existing, desired.weight)
            }
        }
        for (const route of relevant) {
            if (!desiredIdentities.has(routeIdentity(route))) {
                pushDelete(route)
            }
        }
        const actions = [...creates, ...updates, ...deletes]
        return {
            ok: true,
            plan: {
                mode:
                    input.mode ??
                    (snapshot.some((route) => route.weight !== null)
                        ? 'weighted'
                        : 'flip'),
                already: actions.length === 0,
                previous: snapshot,
                actions,
            },
        }
    }

    const targetMatches = matchingTrafficRoutes(
        input.routes,
        input.endpoints.to
    )
    const sourceMatches = matchingTrafficRoutes(
        input.routes,
        input.endpoints.from
    )
    if (targetMatches.length === 0) {
        if (sourceMatches.length > 0) {
            return {
                ok: true,
                plan: {
                    mode: input.mode ?? 'flip',
                    already: true,
                    previous: sourceMatches,
                    actions: [],
                },
            }
        }
        return {
            ok: false,
            refusal: refusal(
                'traffic_route_not_found',
                FAILOVER_TRAFFIC_RECORD_DEPENDENCY,
                `No DNS or edge traffic route resolves to source region '${input.fromRegion}' or target region '${input.toRegion}'; there is nothing to restore.`
            ),
        }
    }

    const sourceEndpoints = input.endpoints.from
    for (let index = 0; index < targetMatches.length; index += 1) {
        const targetRoute = targetMatches[index]
        if (targetRoute === undefined) continue
        const endpoint =
            sourceEndpoints[index % Math.max(1, sourceEndpoints.length)] ??
            sourceEndpoints[0]
        if (endpoint === undefined) continue
        const desiredWeight = targetRoute.weight === null ? null : 100
        const desired: NewFailoverTrafficRoute = {
            ...routeWithoutId(targetRoute),
            value: endpoint.value,
            weight: desiredWeight,
        }
        const identity = routeIdentity(desired)
        const existing = input.routes.find(
            (route) => routeIdentity(route) === identity
        )
        if (existing === undefined) {
            pushCreate(desired)
        } else if (existing.weight !== desiredWeight) {
            pushUpdate(existing, desiredWeight)
        }
        if (routeIdentity(targetRoute) !== identity) {
            pushDelete(targetRoute)
        }
    }

    const actions = [...creates, ...updates, ...deletes]
    return {
        ok: true,
        plan: {
            mode:
                input.mode ??
                (targetMatches.some((route) => route.weight !== null)
                    ? 'weighted'
                    : 'flip'),
            already: actions.length === 0,
            previous: sourceMatches,
            actions,
        },
    }
}

/** A direct DNS-provider capability refusal used when no transport is wired. */
export function missingTrafficTransportRefusal(): FailoverCapabilityRefusal {
    return new FailoverCapabilityRefusal({
        code: DNS_SWITCH_UNAVAILABLE_CODE,
        dependency: DNS_SWITCH_DEPENDENCY,
        reason: 'No real global DNS/entry traffic switch capability is configured for live failover; the platform cannot redirect traffic between regions.',
        manualPath: DNS_SWITCH_MANUAL_PATH,
    })
}

export function refusalFromCapability(
    capability: Extract<FailoverTrafficCapability, { available: false }>
): FailoverCapabilityRefusal {
    return new FailoverCapabilityRefusal({
        code: capability.code,
        dependency: capability.dependency,
        reason: capability.reason,
        manualPath: capability.manualPath,
    })
}

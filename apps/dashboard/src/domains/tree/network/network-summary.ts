import { boundaryOf } from './exposure'
import { crossings } from './network'
import { groupById, pathOfNode, servicesBelow } from '../core/path'
import { resolveSetting } from '../settings-previews/settings'
import { generatedRoutes } from '../routing-policy/traefik'

import type { TreeState } from '../core/types'

/**
 * What the Network tab says about one group, read from the tree: how many routes, rules, bindings
 * and crossings it has, the group's stance in words, and the problems worth a look. Pure: no
 * network, clock or storage, so the tab, its badge and the spec all read the same answer.
 *
 * "Below" always means the group itself and everything under it.
 */

export interface NetworkSummaryContext {
    /** Whether a DNS provider is connected. Missing: unknown, which never blocks. */
    dnsProviderConnected?: boolean | undefined
}

export type Stance = 'allow-inside' | 'deny-all'

export interface StanceParts {
    /** `here`: this group is a boundary. `above`: it sits inside one. `none`: no boundary applies. */
    boundary: 'here' | 'above' | 'none'
    boundaryName: string | null
    stance: Stance
    mutualTls: boolean
    /** The domain public routes are built on, or null. */
    domain: string | null
}

export type StanceClauseKey = 'boundary' | 'stance' | 'tls' | 'domain'

export interface StanceClause {
    key: StanceClauseKey
    text: string
}

export interface NetworkFinding {
    /** Stable: the binding id, prefixed for the second kind. */
    id: string
    kind: 'crossing' | 'unreachable'
    title: string
    detail: string
}

export interface NetworkSummary {
    /** Services below the group. */
    services: number
    /** Ports opened by those services. */
    ports: number
    /** Public routes generated below the group. */
    publicRoutes: number
    /** Allow and deny rules declared on this group. */
    rules: number
    /** Bindings that start or end at a service below the group. */
    bindings: number
    /** Of those bindings, the ones that leave a boundary or join two environments. */
    crossings: number
    findings: NetworkFinding[]
    findingsCount: number
    stance: StanceParts
    /** A domain is set and no DNS provider is known to be missing. */
    publicRoutesPossible: boolean
}

function stanceOf(state: TreeState, groupId: string): StanceParts {
    const boundary = boundaryOf(state, groupId)
    const stance =
        boundary === null
            ? undefined
            : resolveSetting(state, boundary.id, 'network.stance')?.value
    const domain = resolveSetting(state, groupId, 'domains.domain')?.value
    return {
        boundary:
            boundary === null
                ? 'none'
                : boundary.id === groupId
                  ? 'here'
                  : 'above',
        boundaryName: boundary?.name ?? null,
        stance: stance === 'deny-all' ? 'deny-all' : 'allow-inside',
        mutualTls:
            resolveSetting(state, groupId, 'network.mutualTls')?.value === true,
        domain:
            typeof domain === 'string' && domain.trim() !== ''
                ? domain.trim()
                : null,
    }
}

/** The stance as short clauses, one per thing a person can change, so each can carry its own link. */
export function stanceClauses(parts: StanceParts): StanceClause[] {
    const out: StanceClause[] = []
    if (parts.boundary === 'none')
        out.push({
            key: 'boundary',
            text: 'This group is not inside a network boundary.',
        })
    else if (parts.boundary === 'here')
        out.push({ key: 'boundary', text: 'This group is a network boundary.' })
    else
        out.push({
            key: 'boundary',
            text: `This group sits inside the ${parts.boundaryName ?? 'parent'} boundary.`,
        })
    if (parts.boundary !== 'none') {
        out.push({
            key: 'stance',
            text:
                parts.stance === 'deny-all'
                    ? 'Calls are denied unless a rule or a binding allows them.'
                    : 'Calls inside are allowed unless a rule denies them.',
        })
        out.push({
            key: 'tls',
            text: parts.mutualTls
                ? 'Both sides of a call prove who they are.'
                : 'Calls are not mutually authenticated.',
        })
    }
    out.push({
        key: 'domain',
        text:
            parts.domain === null
                ? 'No domain is set, so public routes are not possible yet.'
                : `Public routes use ${parts.domain}.`,
    })
    return out
}

const EMPTY_STANCE: StanceParts = {
    boundary: 'none',
    boundaryName: null,
    stance: 'allow-inside',
    mutualTls: false,
    domain: null,
}

/** Counts, the stance and the problems for one group. An unknown group gives zeros. */
export function networkSummary(
    state: TreeState,
    groupId: string,
    ctx: NetworkSummaryContext = {}
): NetworkSummary {
    if (groupById(state, groupId) === undefined) {
        return {
            services: 0,
            ports: 0,
            publicRoutes: 0,
            rules: 0,
            bindings: 0,
            crossings: 0,
            findings: [],
            findingsCount: 0,
            stance: EMPTY_STANCE,
            publicRoutesPossible: false,
        }
    }
    const below = servicesBelow(state, groupId)
    const belowIds = new Set(below.map((service) => service.id))
    const ports = state.ports.filter((port) => belowIds.has(port.serviceId))
    const portById = new Map(state.ports.map((port) => [port.id, port]))

    const bindings = state.bindings.filter((binding) => {
        const port = portById.get(binding.providerPortId)
        return (
            belowIds.has(binding.consumerId) ||
            (port !== undefined && belowIds.has(port.serviceId))
        )
    })
    const bindingIds = new Set(bindings.map((binding) => binding.id))
    const crossing = crossings(state).filter((entry) =>
        bindingIds.has(entry.bindingId)
    )

    const findings: NetworkFinding[] = crossing.map((entry) => ({
        id: entry.bindingId,
        kind: 'crossing',
        title: 'A binding crosses a boundary',
        detail: `${entry.consumerPath} → ${entry.providerPath}. ${entry.detail}`,
    }))
    for (const binding of bindings) {
        const port = portById.get(binding.providerPortId)
        if (port === undefined || port.serviceId === binding.consumerId)
            continue
        if (
            port.exposure.kind !== 'process' &&
            port.exposure.kind !== 'service'
        )
            continue
        findings.push({
            id: `unreachable:${binding.id}`,
            kind: 'unreachable',
            title: 'A binding points at a port that does not reach it',
            detail: `${binding.alias} is bound, but ${pathOfNode(state, port.serviceId)}:${String(port.number)} is only reachable inside its own ${port.exposure.kind === 'process' ? 'process' : 'service'}.`,
        })
    }

    const stance = stanceOf(state, groupId)
    return {
        services: below.length,
        ports: ports.length,
        publicRoutes: generatedRoutes(state, groupId).length,
        rules: state.policies.filter((policy) => policy.groupId === groupId)
            .length,
        bindings: bindings.length,
        crossings: crossing.length,
        findings,
        findingsCount: findings.length,
        stance,
        publicRoutesPossible:
            stance.domain !== null && ctx.dnsProviderConnected !== false,
    }
}

import type { NetworkHostnameCheck } from '@deployer/bff-contracts'

import {
    groupById,
    groupPathOfService,
    pathOfGroup,
    pathOfService,
    serviceById,
} from '../../tree/core/path'
import {
    hasValue,
    resolveSetting,
    validateWrite,
} from '../../tree/settings-previews/settings'
import {
    groupDomainsHref,
    isWithinZone,
    normalizeHost,
    zoneStatus,
    type ZoneStatusModel,
    type ZoneTone,
} from '../zones/models/zone-model'

import type { TreeState } from '../../tree/core/types'

/**
 * Which domains the platform and the groups use, and whether ONE DNS account answers for them.
 *
 * Pure: no React, no network. From the tree and the account's zone list alone this can say whether
 * the account has a zone for a name. It cannot say whether ANOTHER account has one, so "no zone in
 * this account" never claims more than that.
 */

// ─── Which domains are in use ─────────────────────────────────────────────

export interface DomainUser {
    /** The group or service id, or `platform` for the platform's own public domain. */
    nodeId: string
    kind: 'platform' | 'group' | 'service'
    name: string
    /** The node's path, `northwind/shop`; empty for the platform. */
    path: string
    /** The domain settings of the node (of its group, for a service); null for the platform. */
    href: string | null
    /** The DNS account this node writes the domain to, as the tree resolves it; null when none is chosen. */
    dnsProvider: string | null
}

export interface DomainInUse {
    /** Normalised: lowercase, no trailing dot. */
    domain: string
    /** The platform's public domain is this one. */
    platform: boolean
    /** The platform first, then groups and services by path. */
    users: DomainUser[]
}

export const PLATFORM_USER_ID = 'platform'

function stringValue(value: unknown): string {
    return typeof value === 'string' ? normalizeHost(value) : ''
}

/**
 * One row per distinct domain: the platform's public domain, and every `domains.domain` set on a
 * group or a service. A node is listed under the domain it ENDS UP with: when a group above enforces
 * a domain, a node that set another one is listed under the enforced one. A setting that only
 * narrows (no value) names no domain. Platform domain first, then by name.
 */
export function domainsInUse(
    state: TreeState,
    publicDomain: string | null
): DomainInUse[] {
    const byDomain = new Map<string, DomainInUse>()
    const take = (domain: string): DomainInUse => {
        const found = byDomain.get(domain)
        if (found !== undefined) return found
        const created: DomainInUse = { domain, platform: false, users: [] }
        byDomain.set(domain, created)
        return created
    }

    const platformDomain =
        publicDomain === null ? '' : normalizeHost(publicDomain)
    if (platformDomain !== '') {
        const row = take(platformDomain)
        row.platform = true
        row.users.push({
            nodeId: PLATFORM_USER_ID,
            kind: 'platform',
            name: 'The platform',
            path: '',
            href: null,
            dnsProvider: null,
        })
    }

    const seen = new Set<string>()
    for (const entry of state.settings) {
        if (entry.key !== 'domains.domain' || !hasValue(entry)) continue
        const own = stringValue(entry.value)
        if (own === '') continue
        const group = groupById(state, entry.nodeId)
        const service =
            group === undefined ? serviceById(state, entry.nodeId) : undefined
        if (group === undefined && service === undefined) continue
        const resolved = resolveSetting(state, entry.nodeId, 'domains.domain')
        const effective =
            resolved === null ? own : stringValue(resolved.value) || own
        if (seen.has(entry.nodeId)) continue
        seen.add(entry.nodeId)
        const path =
            group !== undefined
                ? pathOfGroup(state, group.id)
                : pathOfService(state, entry.nodeId)
        if (path === '') continue
        const groupPath =
            group !== undefined ? path : groupPathOfService(state, entry.nodeId)
        const provider = resolveSetting(
            state,
            entry.nodeId,
            'domains.dnsProvider'
        )
        const providerValue =
            provider !== null && typeof provider.value === 'string'
                ? provider.value.trim()
                : ''
        take(effective).users.push({
            nodeId: entry.nodeId,
            kind: group !== undefined ? 'group' : 'service',
            name: group?.name ?? service?.name ?? path,
            path,
            href: groupPath === '' ? null : groupDomainsHref(groupPath),
            dnsProvider: providerValue === '' ? null : providerValue,
        })
    }

    const rows = [...byDomain.values()]
    for (const row of rows) {
        row.users.sort((a, b) => {
            if (a.kind === 'platform') return b.kind === 'platform' ? 0 : -1
            if (b.kind === 'platform') return 1
            return a.path.localeCompare(b.path)
        })
    }
    return rows.sort((a, b) => {
        if (a.platform !== b.platform) return a.platform ? -1 : 1
        return a.domain.localeCompare(b.domain)
    })
}

// ─── Zones ────────────────────────────────────────────────────────────────

export interface ZoneLite {
    id: string
    name: string
    status: string
}

/** The zone a name belongs to: the one with the longest name that is the domain or above it. */
export function zoneFor<T extends { name: string }>(
    domain: string,
    zones: readonly T[]
): T | undefined {
    let best: T | undefined
    for (const zone of zones) {
        if (!isWithinZone(domain, zone.name)) continue
        if (
            best === undefined ||
            normalizeHost(zone.name).length > normalizeHost(best.name).length
        )
            best = zone
    }
    return best
}

/** Why a DNS account cannot be written to a node, or null when it can (the same check every tree writer uses). */
export function dnsProviderProblem(
    state: TreeState,
    nodeId: string,
    providerId: string
): string | null {
    return validateWrite(state, nodeId, 'domains.dnsProvider', providerId)
}

// ─── What this account does for a domain ──────────────────────────────────

/**
 * `own-zone` this account has the zone of this very name · `inside-zone` the name sits in a zone of
 * this account, so its records can be written there · `no-zone` this account has no zone for it
 * (another account may).
 */
export type Relation = 'own-zone' | 'inside-zone' | 'no-zone'

export interface Assessment {
    relation: Relation
    zone: ZoneLite | null
    zoneStatus: ZoneStatusModel | null
    /** Users that write this domain to another account, or to none. Only counted when this account has a zone. */
    gaps: DomainUser[]
    /** This account has an active zone for it. */
    answered: boolean
    /** This account has no zone for it. */
    unresolved: boolean
    needsAction: boolean
}

export function assessDomain(
    row: DomainInUse,
    zones: readonly ZoneLite[],
    providerId: string
): Assessment {
    const zone = zoneFor(row.domain, zones) ?? null
    if (zone === null) {
        return {
            relation: 'no-zone',
            zone: null,
            zoneStatus: null,
            gaps: [],
            answered: false,
            unresolved: true,
            needsAction: true,
        }
    }
    const status = zoneStatus(zone.status)
    const relation: Relation =
        normalizeHost(zone.name) === normalizeHost(row.domain)
            ? 'own-zone'
            : 'inside-zone'
    const gaps = row.users.filter(
        (user) => user.kind !== 'platform' && user.dnsProvider !== providerId
    )
    const answered = status.tone === 'live'
    return {
        relation,
        zone,
        zoneStatus: status,
        gaps,
        answered,
        unresolved: false,
        needsAction: !answered || gaps.length > 0,
    }
}

export interface DomainState {
    tone: ZoneTone
    word: string
    /** One plain sentence under the word. */
    detail: string
}

/** The state of a domain in this account, in a word and a sentence. Tone and word always travel together. */
export function stateOf(
    assessment: Assessment,
    providerLabel: string
): DomainState {
    const { zone } = assessment
    if (assessment.relation === 'no-zone' || zone === null) {
        return {
            tone: 'idle',
            word: 'No zone in this account',
            detail: `${providerLabel} has no zone for this name. Another account may serve it; that cannot be seen from here.`,
        }
    }
    const status = assessment.zoneStatus ?? zoneStatus(zone.status)
    if (!assessment.answered) {
        return {
            tone: status.tone,
            word: `Zone ${status.word.toLowerCase()}`,
            detail:
                status.hint ??
                `The zone ${zone.name} is not active, so it may not answer yet.`,
        }
    }
    return assessment.relation === 'own-zone'
        ? {
              tone: 'live',
              word: 'This account answers',
              detail: `It has the zone ${zone.name}.`,
          }
        : {
              tone: 'live',
              word: 'Answered by a parent zone',
              detail: `Its records can be written in the zone ${zone.name} of this account.`,
          }
}

// ─── Summary, filter, search ──────────────────────────────────────────────

export type DomainFilter = 'all' | 'answered' | 'unresolved' | 'action'

export interface DomainEntry {
    row: DomainInUse
    assessment: Assessment
}

export interface DomainSummary {
    total: number
    answered: number
    unresolved: number
    action: number
}

export function assessAll(
    rows: readonly DomainInUse[],
    zones: readonly ZoneLite[],
    providerId: string
): DomainEntry[] {
    return rows.map((row) => ({
        row,
        assessment: assessDomain(row, zones, providerId),
    }))
}

export function summarise(entries: readonly DomainEntry[]): DomainSummary {
    return {
        total: entries.length,
        answered: entries.filter((entry) => entry.assessment.answered).length,
        unresolved: entries.filter((entry) => entry.assessment.unresolved)
            .length,
        action: entries.filter((entry) => entry.assessment.needsAction).length,
    }
}

/** Entries matching the filter and whose domain, or whose users' names and paths, contain the text. */
export function filterDomains(
    entries: readonly DomainEntry[],
    filter: DomainFilter,
    query: string
): DomainEntry[] {
    const text = query.trim().toLowerCase()
    return entries.filter((entry) => {
        if (filter === 'answered' && !entry.assessment.answered) return false
        if (filter === 'unresolved' && !entry.assessment.unresolved)
            return false
        if (filter === 'action' && !entry.assessment.needsAction) return false
        if (text === '') return true
        return (
            entry.row.domain.includes(text) ||
            entry.row.users.some(
                (user) =>
                    user.name.toLowerCase().includes(text) ||
                    user.path.toLowerCase().includes(text)
            )
        )
    })
}

// ─── The resolution check, in words ───────────────────────────────────────

export interface CheckModel {
    tone: ZoneTone
    word: string
    detail: string
}

/**
 * What a hostname check found. A check that could not run is "Not checked", never "does not
 * resolve"; HTTP is only reported when the check ran.
 */
export function describeCheck(
    check: Pick<
        NetworkHostnameCheck,
        | 'outcome'
        | 'resolvedIps'
        | 'httpReachable'
        | 'httpStatusCode'
        | 'dnsMatch'
        | 'expectedIp'
        | 'detail'
    >
): CheckModel {
    if (check.outcome === 'notChecked') {
        return {
            tone: 'idle',
            word: 'Not checked',
            detail:
                check.detail === null || check.detail === ''
                    ? 'The check could not run.'
                    : check.detail,
        }
    }
    const http =
        check.httpReachable === null
            ? 'Web access not checked.'
            : check.httpReachable
              ? `Answers over HTTP${check.httpStatusCode === null ? '' : ` (${String(check.httpStatusCode)})`}.`
              : 'Does not answer over HTTP.'
    if (check.resolvedIps.length === 0) {
        return {
            tone: 'fault',
            word: 'Does not resolve',
            detail: `No address was found for this name. ${http}`,
        }
    }
    const ips = check.resolvedIps.join(', ')
    if (check.dnsMatch === false) {
        return {
            tone: 'fault',
            word: 'Resolves elsewhere',
            detail: `Resolves to ${ips}${check.expectedIp === null ? '' : `, not ${check.expectedIp}`}. ${http}`,
        }
    }
    return {
        tone: check.httpReachable === false ? 'idle' : 'live',
        word: check.dnsMatch === true ? 'Resolves as expected' : 'Resolves',
        detail: `Resolves to ${ips}. ${http}`,
    }
}

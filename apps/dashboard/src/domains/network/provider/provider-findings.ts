import type {
    NetworkDnsProvider,
    NetworkDnsZones,
    NetworkOverview,
    NetworkTunnel,
    NetworkTunnels,
} from '@deployer/bff-contracts'

import {
    capabilitiesOf,
    kindOf,
    type ProviderCapability,
} from '../provider-model'

/**
 * What is worth a look on a provider account, computed only from data the dashboard already reads
 * (the account, its tunnels, its zones, the lane records). Pure: no React, no network.
 *
 * A source that did not answer is its own finding ("Could not check X"), never silence: silence
 * reads as healthy. The one exception is `quiet`: when the token is rejected or the account is
 * switched off, the reads fail for a reason already stated, so their failures are not repeated.
 */

export type Source<T> =
    | { state: 'loading' }
    | { state: 'error'; message: string | null }
    | { state: 'ready'; data: T }

export type FindingSeverity = 'problem' | 'warning' | 'unchecked'

export type FindingAction =
    | { kind: 'verify'; label: string }
    | { kind: 'replaceToken'; label: string }
    | { kind: 'activate'; label: string }
    | { kind: 'retry'; label: string }
    | { kind: 'open'; label: string; page: 'zones' | 'domains' | 'tunnels' }

export interface Finding {
    id: string
    severity: FindingSeverity
    sentence: string
    action: FindingAction | null
}

export type ProviderFacts = Pick<
    NetworkDnsProvider,
    | 'id'
    | 'name'
    | 'providerType'
    | 'isActive'
    | 'status'
    | 'tokenState'
    | 'error'
    | 'dnsManagement'
    | 'tunnelManagement'
    | 'zoneBrowsable'
>

const RANK: Record<FindingSeverity, number> = {
    problem: 0,
    warning: 1,
    unchecked: 2,
}

const SHOWN = 3

/** "a, b, c and 2 more". */
export function listNames(
    names: readonly string[],
    shown: number = SHOWN
): string {
    if (names.length <= shown) return names.join(', ')
    return `${names.slice(0, shown).join(', ')} and ${String(names.length - shown)} more`
}

function plural(count: number, one: string, many: string): string {
    return `${String(count)} ${count === 1 ? one : many}`
}

/** Reads are quiet when the account itself explains why they fail. */
export function isQuiet(
    provider: Pick<NetworkDnsProvider, 'tokenState' | 'isActive'>
): boolean {
    return provider.tokenState === 'rejected' || !provider.isActive
}

export function accountFindings(provider: ProviderFacts): Finding[] {
    const out: Finding[] = []
    if (provider.tokenState === 'rejected') {
        out.push({
            id: 'token-rejected',
            severity: 'problem',
            sentence: `The provider rejected the token, so nothing can be read or written through this account.${provider.error === null ? '' : ` It said: ${provider.error}`}`,
            action: { kind: 'replaceToken', label: 'Replace the token' },
        })
    } else if (provider.status === 'error') {
        out.push({
            id: 'check-failed',
            severity: 'problem',
            sentence: `The last check of this account failed${provider.error === null ? '' : `: ${provider.error}`}.`,
            action: { kind: 'verify', label: 'Verify now' },
        })
    } else if (provider.tokenState === 'notChecked') {
        out.push({
            id: 'token-not-checked',
            severity: 'warning',
            sentence:
                'The token has not been checked yet, so it is not known whether it works.',
            action: { kind: 'verify', label: 'Verify now' },
        })
    }
    if (!provider.isActive) {
        out.push({
            id: 'inactive',
            severity: 'warning',
            sentence:
                'This account is switched off. Nothing is written through it.',
            action: { kind: 'activate', label: 'Switch it on' },
        })
    }
    return out
}

function tunnelFinding(tunnel: NetworkTunnel): Finding | null {
    const name = tunnel.name ?? 'Unnamed tunnel'
    const lane = tunnel.usedByStack ? ' It carries the public lane.' : ''
    const action: FindingAction = {
        kind: 'open',
        label: 'Open the tunnels',
        page: 'tunnels',
    }
    if (tunnel.usedByStack && tunnel.connections === 0) {
        return {
            id: `tunnel:${tunnel.id}`,
            severity: 'problem',
            sentence: `Tunnel “${name}” carries the public lane and has no connections, so the public lane cannot be reached through it.`,
            action,
        }
    }
    if (tunnel.status === 'down') {
        return {
            id: `tunnel:${tunnel.id}`,
            severity: 'problem',
            sentence: `Tunnel “${name}” is down.${lane}`,
            action,
        }
    }
    if (tunnel.status === 'degraded') {
        return {
            id: `tunnel:${tunnel.id}`,
            severity: 'warning',
            sentence: `Tunnel “${name}” is degraded, with ${plural(tunnel.connections, 'connection', 'connections')}.${lane}`,
            action,
        }
    }
    if (tunnel.connections === 0 && tunnel.status !== 'unknown') {
        return {
            id: `tunnel:${tunnel.id}`,
            severity: 'warning',
            sentence: `Tunnel “${name}” has no connections.${lane}`,
            action,
        }
    }
    return null
}

export function tunnelFindings(
    provider: ProviderFacts,
    tunnels: Source<NetworkTunnels>,
    quiet: boolean = isQuiet(provider)
): Finding[] {
    if (!provider.tunnelManagement) return []
    const retry: FindingAction = { kind: 'retry', label: 'Try again' }
    const open: FindingAction = {
        kind: 'open',
        label: 'Open the tunnels',
        page: 'tunnels',
    }
    if (tunnels.state === 'loading') return []
    if (tunnels.state === 'error') {
        if (quiet) return []
        return [
            {
                id: 'tunnels-unread',
                severity: 'unchecked',
                sentence: `Could not check the tunnels${tunnels.message === null ? '' : `: ${tunnels.message}`}.`,
                action: retry,
            },
        ]
    }
    const account = tunnels.data.accounts.find(
        (entry) => entry.providerId === provider.id
    )
    if (account === undefined) {
        const excluded = tunnels.data.excluded.find(
            (entry) => entry.providerId === provider.id
        )
        if (excluded !== undefined) {
            return [
                {
                    id: 'tunnels-excluded',
                    severity: 'warning',
                    sentence: `Tunnels are not available on this account: ${excluded.reason}`,
                    action: open,
                },
            ]
        }
        if (quiet) return []
        return [
            {
                id: 'tunnels-unread',
                severity: 'unchecked',
                sentence:
                    tunnels.data.notChecked.length > 0
                        ? 'Could not check the tunnels: not every source answered.'
                        : 'Could not check the tunnels: this account is not in the list the platform read.',
                action: retry,
            },
        ]
    }
    if (account.readError !== null) {
        if (quiet) return []
        return [
            {
                id: 'tunnels-unread',
                severity: 'unchecked',
                sentence: `Could not check the tunnels: ${account.readError}`,
                action: retry,
            },
        ]
    }
    const out: Finding[] = []
    for (const tunnel of account.tunnels) {
        const found = tunnelFinding(tunnel)
        if (found !== null) out.push(found)
    }
    return out
}

export function zoneFindings(
    provider: ProviderFacts,
    zones: Source<NetworkDnsZones>,
    quiet: boolean = isQuiet(provider)
): Finding[] {
    if (!capabilitiesOf(provider).includes('zones')) return []
    const retry: FindingAction = { kind: 'retry', label: 'Try again' }
    if (zones.state === 'loading') return []
    if (zones.state === 'error') {
        if (quiet) return []
        return [
            {
                id: 'zones-unread',
                severity: 'unchecked',
                sentence: `Could not check the zones${zones.message === null ? '' : `: ${zones.message}`}.`,
                action: retry,
            },
        ]
    }
    if (zones.data.notChecked.length > 0) {
        if (quiet) return []
        return [
            {
                id: 'zones-unread',
                severity: 'unchecked',
                sentence: `Could not check the zones${zones.data.detail === null ? '' : `: ${zones.data.detail}`}.`,
                action: retry,
            },
        ]
    }
    const inactive = zones.data.zones.filter(
        (zone) => zone.status.toLowerCase() !== 'active'
    )
    if (inactive.length === 0) return []
    return [
        {
            id: 'zones-inactive',
            severity: 'warning',
            sentence: `${plural(inactive.length, 'zone is', 'zones are')} not active: ${listNames(inactive.map((zone) => `${zone.name} (${zone.status})`))}.`,
            action: { kind: 'open', label: 'Open the zones', page: 'zones' },
        },
    ]
}

/** A lane record belongs to this account when its name is a zone of the account or under one. */
export function recordIsInZones(
    recordName: string,
    zoneNames: readonly string[]
): boolean {
    const name = recordName.toLowerCase().replace(/\.$/, '')
    return zoneNames.some((zone) => {
        const wanted = zone.toLowerCase().replace(/\.$/, '')
        return name === wanted || name.endsWith(`.${wanted}`)
    })
}

export function laneRecordFindings(
    provider: ProviderFacts,
    zones: Source<NetworkDnsZones>,
    overview: Source<NetworkOverview>
): Finding[] {
    if (!capabilitiesOf(provider).includes('zones')) return []
    // Which records are this account's is only known once its zones were read.
    if (zones.state !== 'ready' || zones.data.notChecked.length > 0) return []
    const retry: FindingAction = { kind: 'retry', label: 'Try again' }
    if (overview.state === 'loading') return []
    if (overview.state === 'error') {
        return [
            {
                id: 'records-unread',
                severity: 'unchecked',
                sentence: `Could not check the lane records${overview.message === null ? '' : `: ${overview.message}`}.`,
                action: retry,
            },
        ]
    }
    if (overview.data.notChecked.includes('ingress')) {
        return [
            {
                id: 'records-unread',
                severity: 'unchecked',
                sentence:
                    'Could not check the lane records: the lanes could not be read.',
                action: retry,
            },
        ]
    }
    const zoneNames = zones.data.zones.map((zone) => zone.name)
    const owned = overview.data.laneRecords.filter((record) =>
        recordIsInZones(record.name, zoneNames)
    )
    const open: FindingAction = {
        kind: 'open',
        label: 'Open the domains',
        page: 'domains',
    }
    const out: Finding[] = []
    const failed = owned.filter((record) => record.status === 'error')
    if (failed.length > 0) {
        const first = failed[0]
        const why = first?.detail ?? null
        out.push({
            id: 'records-error',
            severity: 'problem',
            sentence: `${plural(failed.length, 'record the platform needs was', 'records the platform needs were')} not written: ${listNames(failed.map((record) => record.name))}.${why === null ? '' : ` ${why}`}`,
            action: open,
        })
    }
    const manual = owned.filter((record) => record.status === 'manual')
    if (manual.length > 0) {
        out.push({
            id: 'records-manual',
            severity: 'warning',
            sentence: `${plural(manual.length, 'record in this account’s zones has', 'records in this account’s zones have')} to be created by hand: ${listNames(manual.map((record) => record.name))}.`,
            action: open,
        })
    }
    return out
}

export interface FindingsInput {
    provider: ProviderFacts
    tunnels: Source<NetworkTunnels>
    zones: Source<NetworkDnsZones>
    overview: Source<NetworkOverview>
}

/** Every finding, worst first (problems, then warnings, then what could not be checked). */
export function findingsOf(input: FindingsInput): Finding[] {
    const quiet = isQuiet(input.provider)
    const all = [
        ...accountFindings(input.provider),
        ...tunnelFindings(input.provider, input.tunnels, quiet),
        ...zoneFindings(input.provider, input.zones, quiet),
        ...laneRecordFindings(input.provider, input.zones, input.overview),
    ]
    return all
        .map((finding, index) => ({ finding, index }))
        .sort(
            (a, b) =>
                RANK[a.finding.severity] - RANK[b.finding.severity] ||
                a.index - b.index
        )
        .map((entry) => entry.finding)
}

// ─── Capability check ─────────────────────────────────────────────────────

export type CapabilityState = 'working' | 'cannot' | 'notChecked'

export interface CapabilityCheck {
    capability: Extract<ProviderCapability, 'zones' | 'tunnels'>
    label: string
    state: CapabilityState
    /** One sentence: "Working", "Cannot read zones: <reason>" or "Not checked". */
    summary: string
    /** What was read, when it worked ("12 zones read"). */
    detail: string | null
    /** What the token must allow for this capability. */
    needs: readonly string[]
}

export function capabilityChecks(
    input: Pick<FindingsInput, 'provider' | 'tunnels' | 'zones'>
): CapabilityCheck[] {
    const { provider } = input
    const needs = kindOf(provider).tokenNeedsBy
    const out: CapabilityCheck[] = []

    if (capabilitiesOf(provider).includes('zones')) {
        const base = {
            capability: 'zones' as const,
            label: 'Read DNS zones and records',
            needs: needs.zones ?? [],
        }
        const { zones } = input
        if (zones.state === 'loading')
            out.push({
                ...base,
                state: 'notChecked',
                summary: 'Not checked yet',
                detail: null,
            })
        else if (zones.state === 'error')
            out.push({
                ...base,
                state: 'cannot',
                summary: `Cannot read zones: ${zones.message ?? 'the request failed'}`,
                detail: null,
            })
        else if (zones.data.notChecked.length > 0) {
            out.push({
                ...base,
                state: 'cannot',
                summary: `Cannot read zones: ${zones.data.detail ?? 'the provider did not answer'}`,
                detail: null,
            })
        } else
            out.push({
                ...base,
                state: 'working',
                summary: 'Working',
                detail: `${plural(zones.data.zones.length, 'zone', 'zones')} read`,
            })
    }

    if (provider.tunnelManagement) {
        const base = {
            capability: 'tunnels' as const,
            label: 'List and run tunnels',
            needs: needs.tunnels ?? [],
        }
        const { tunnels } = input
        if (tunnels.state === 'loading')
            out.push({
                ...base,
                state: 'notChecked',
                summary: 'Not checked yet',
                detail: null,
            })
        else if (tunnels.state === 'error')
            out.push({
                ...base,
                state: 'cannot',
                summary: `Cannot read tunnels: ${tunnels.message ?? 'the request failed'}`,
                detail: null,
            })
        else {
            const account = tunnels.data.accounts.find(
                (entry) => entry.providerId === provider.id
            )
            const excluded = tunnels.data.excluded.find(
                (entry) => entry.providerId === provider.id
            )
            if (account === undefined) {
                if (excluded !== undefined)
                    out.push({
                        ...base,
                        state: 'cannot',
                        summary: `Cannot read tunnels: ${excluded.reason}`,
                        detail: null,
                    })
                else
                    out.push({
                        ...base,
                        state: 'notChecked',
                        summary: 'Not checked',
                        detail:
                            tunnels.data.notChecked.length > 0
                                ? 'Not every source answered.'
                                : 'This account is not in the tunnel list.',
                    })
            } else if (account.readError !== null) {
                out.push({
                    ...base,
                    state: 'cannot',
                    summary: `Cannot read tunnels: ${account.readError}`,
                    detail: null,
                })
            } else
                out.push({
                    ...base,
                    state: 'working',
                    summary: 'Working',
                    detail: `${plural(account.tunnels.length, 'tunnel', 'tunnels')} listed`,
                })
        }
    }
    return out
}

// ─── The list ─────────────────────────────────────────────────────────────

export type Attention = FindingSeverity | 'ok'

const ATTENTION_RANK: Record<Attention, number> = {
    problem: 0,
    warning: 1,
    unchecked: 2,
    ok: 3,
}

export function attentionRank(level: Attention): number {
    return ATTENTION_RANK[level]
}

/**
 * How one account looks from the list: its own state and its tunnels, the two things the list
 * already reads. `needsAttention` is a problem or a warning; something that could not be checked
 * is shown as such on the card but is not counted as a problem.
 */
export function attentionOf(
    provider: ProviderFacts,
    tunnels: Source<NetworkTunnels>
): { level: Attention; needsAttention: boolean; reasons: string[] } {
    const findings = [
        ...accountFindings(provider),
        ...tunnelFindings(provider, tunnels),
    ]
    let level: Attention = 'ok'
    for (const finding of findings)
        if (ATTENTION_RANK[finding.severity] < ATTENTION_RANK[level])
            level = finding.severity
    const needsAttention = level === 'problem' || level === 'warning'
    return {
        level,
        needsAttention,
        reasons: findings
            .filter(
                (finding) =>
                    finding.severity === 'problem' ||
                    finding.severity === 'warning'
            )
            .map((finding) => finding.sentence),
    }
}

/** "3 accounts, 1 needs attention". */
export function providersSummary(
    total: number,
    needingAttention: number
): string {
    if (total === 0) return 'No accounts'
    const accounts = plural(total, 'account', 'accounts')
    if (needingAttention === 0) return `${accounts}, nothing needs attention`
    return `${accounts}, ${needingAttention === 1 ? '1 needs' : `${String(needingAttention)} need`} attention`
}

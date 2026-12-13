import type {
    NetworkTunnelAccount,
    NetworkTunnels,
} from '@deployer/bff-contracts'

import { GroupsPath } from '@/routes'

import {
    pathOfGroup,
    pathOfService,
    serviceById,
} from '../../../tree/core/path'
import {
    hasValue,
    resolveSetting,
} from '../../../tree/settings-previews/settings'

import type { TreeState } from '../../../tree/core/types'

/**
 * What a provider account is used for, said from the data the dashboard already holds. Pure: no
 * React, no network. The tree decides which groups point at an account (the `domains.dnsProvider`
 * setting, resolved down the tree the same way the settings screens resolve it); the tunnel list
 * decides whether the account carries the public lane.
 */

export const DNS_PROVIDER_KEY = 'domains.dnsProvider'

export interface GroupUse {
    groupId: string
    groupName: string
    path: string
    /** The setting is on this very group. */
    setHere: boolean
    /** When it is inherited: the path of the group that sets it. Null when `setHere`. */
    fromPath: string | null
}

export interface ServiceUse {
    serviceId: string
    name: string
    path: string
}

export interface ProviderUsage {
    /** Every group whose effective DNS provider is this account, sorted by path. Reserved groups are left out. */
    groups: GroupUse[]
    /** Services that carry the setting themselves (a group that merely inherits it is in `groups`). */
    services: ServiceUse[]
}

export function providerUsage(
    state: TreeState,
    providerId: string
): ProviderUsage {
    const groups: GroupUse[] = []
    const services: ServiceUse[] = []
    if (providerId === '') return { groups, services }

    for (const group of state.groups) {
        if (group.reserved) continue
        const resolved = resolveSetting(state, group.id, DNS_PROVIDER_KEY)
        if (resolved?.value !== providerId) continue
        const path = pathOfGroup(state, group.id)
        if (path === '') continue
        const setHere = resolved.fromNodeId === group.id
        groups.push({
            groupId: group.id,
            groupName: group.name,
            path,
            setHere,
            fromPath: setHere ? null : pathOfGroup(state, resolved.fromNodeId),
        })
    }
    groups.sort((a, b) => a.path.localeCompare(b.path))

    const seen = new Set<string>()
    for (const entry of state.settings) {
        if (
            entry.key !== DNS_PROVIDER_KEY ||
            !hasValue(entry) ||
            entry.value !== providerId
        )
            continue
        if (seen.has(entry.nodeId)) continue
        const service = serviceById(state, entry.nodeId)
        if (service === undefined) continue
        const path = pathOfService(state, service.id)
        if (path === '') continue
        seen.add(entry.nodeId)
        services.push({ serviceId: service.id, name: service.name, path })
    }
    services.sort((a, b) => a.path.localeCompare(b.path))

    return { groups, services }
}

/** "Used by 2 groups and 1 service" — and "Not used by any group" when nothing points at the account. */
export function usageLine(usage: ProviderUsage): string {
    const g = usage.groups.length
    const s = usage.services.length
    if (g === 0 && s === 0) return 'Not used by any group'
    const groups = `${String(g)} ${g === 1 ? 'group' : 'groups'}`
    const services = `${String(s)} ${s === 1 ? 'service' : 'services'}`
    if (s === 0) return `Used by ${groups}`
    if (g === 0) return `Used by ${services}`
    return `Used by ${groups} and ${services}`
}

/** Where a group's Domains settings are. The path keeps its slashes. */
export function groupSettingsHref(path: string): string {
    return GroupsPath(
        { path: path.split('/').filter((part) => part !== '') },
        { tab: 'settings', section: 'domains' }
    )
}

/**
 * Whether the public lane's edge runs on a tunnel of this account. `null` when that cannot be
 * told: a source did not answer, so "no" would be a guess. A tunnel marked as carrying the lane is
 * a positive fact and wins over a source that failed elsewhere.
 */
export function carriesPublicEdge(
    tunnels: Pick<NetworkTunnels, 'accounts' | 'notChecked'>,
    providerId: string
): boolean | null {
    const account = tunnels.accounts.find(
        (entry) => entry.providerId === providerId
    )
    if (account?.tunnels.some((tunnel) => tunnel.usedByStack) === true)
        return true
    if (tunnels.notChecked.length > 0) return null
    if (account?.readError !== null && account?.readError !== undefined)
        return null
    return false
}

/** The tunnel of this account that carries the public lane, when there is one. */
export function carryingTunnel(
    account: NetworkTunnelAccount | undefined
): NetworkTunnelAccount['tunnels'][number] | undefined {
    return account?.tunnels.find((tunnel) => tunnel.usedByStack)
}

/** One line about an account's tunnels; null when they could not be listed (the caller says "not checked"). */
export function tunnelSummary(
    account: Pick<NetworkTunnelAccount, 'tunnels' | 'readError'>
): string | null {
    if (account.readError !== null) return null
    const n = account.tunnels.length
    if (n === 0) return 'No tunnels'
    const k = account.tunnels.filter((tunnel) => tunnel.usedByStack).length
    const base = `${String(n)} ${n === 1 ? 'tunnel' : 'tunnels'}`
    if (k === 0) return base
    if (n === 1) return `${base}, and it carries the public lane`
    return `${base}, ${String(k)} ${k === 1 ? 'carries' : 'carry'} the public lane`
}

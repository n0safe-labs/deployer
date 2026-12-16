import type { NetworkLaneRecord, NetworkTunnel } from '@deployer/bff-contracts'

import { Groups, GroupsPath } from '@/routes'

/**
 * What the tunnels page decides, kept pure: the order tunnels are listed in, the sentence that
 * explains a state, which routes and DNS records sit behind a tunnel, how a name is validated and
 * what deleting a tunnel stops. No React, no network.
 */

type Status = NetworkTunnel['status']

/** The part of a generated route this model needs (`GeneratedRoute` of the tree has more). */
export interface RouteLike {
    serviceId: string
    path: string
    host: string
    port: number
}

/** The part of the public lane this model needs (`NetworkLane`). */
export interface LaneLike {
    hostname: string | null
}

export const TUNNEL_NAME_MAX = 63

/** A name for a tunnel to show: its name, or the start of its id when it has none. */
export function tunnelLabel(
    tunnel: Pick<NetworkTunnel, 'id' | 'name'>
): string {
    const name = tunnel.name?.trim() ?? ''
    return name === '' ? `Unnamed tunnel ${tunnel.id.slice(0, 8)}` : name
}

/** What the person has to type to confirm a delete: the name, or the id when there is no name. */
export function tunnelPhrase(
    tunnel: Pick<NetworkTunnel, 'id' | 'name'>
): string {
    const name = tunnel.name?.trim() ?? ''
    return name === '' ? tunnel.id : name
}

const RANK: Record<Status, number> = {
    healthy: 0,
    degraded: 1,
    unknown: 2,
    down: 3,
    inactive: 4,
}

/** A tunnel that has live connectors. */
export function isRunning(
    tunnel: Pick<NetworkTunnel, 'status' | 'connections'>
): boolean {
    return tunnel.status === 'healthy' || tunnel.status === 'degraded'
}

/**
 * Running tunnels first (healthy, then degraded), then the ones with no answer, then down, then
 * inactive. Within a state the tunnel that carries the public edge comes first, then by name, then
 * by id so the order never flickers between refreshes. Returns a new array.
 */
export function orderTunnels<
    T extends Pick<NetworkTunnel, 'id' | 'name' | 'status' | 'usedByStack'>,
>(tunnels: readonly T[]): T[] {
    return [...tunnels].sort((a, b) => {
        const byState = RANK[a.status] - RANK[b.status]
        if (byState !== 0) return byState
        if (a.usedByStack !== b.usedByStack) return a.usedByStack ? -1 : 1
        const byName = tunnelLabel(a).localeCompare(tunnelLabel(b))
        if (byName !== 0) return byName
        return a.id.localeCompare(b.id)
    })
}

export function connectionsLabel(count: number): string {
    return `${String(count)} ${count === 1 ? 'connection' : 'connections'}`
}

/** One plain sentence for a state and its connection count. */
export function healthSentence(
    tunnel: Pick<NetworkTunnel, 'status' | 'connections'>
): string {
    const count = connectionsLabel(tunnel.connections)
    switch (tunnel.status) {
        case 'healthy':
            return `Healthy: ${count}. Traffic reaches the platform through this tunnel. A tunnel with 0 connections is not receiving traffic.`
        case 'degraded':
            return `Degraded: ${count}. The tunnel still answers, but a connector is missing or unstable. A tunnel with 0 connections is not receiving traffic.`
        case 'down':
            return `Down: ${count}. No connector is running, so the tunnel is not receiving traffic.`
        case 'inactive':
            return `Inactive: ${count}. The tunnel exists but no connector has run it yet, so it is not receiving traffic.`
        case 'unknown':
            return `Not checked: the provider did not report a state. The connections shown (${String(tunnel.connections)}) may be out of date.`
    }
}

function normalise(value: string): string {
    return value.trim().toLowerCase().replace(/\.$/, '')
}

/** Whether a host falls under the lane hostname: `*.apps.example.com` covers `web.apps.example.com`, not the bare domain. */
export function hostUnderLane(
    host: string,
    laneHostname: string | null
): boolean {
    if (laneHostname === null) return false
    const lane = normalise(laneHostname)
    const candidate = normalise(host)
    if (lane === '' || candidate === '') return false
    if (lane.startsWith('*.')) return candidate.endsWith(lane.slice(1))
    return candidate === lane || candidate.endsWith(`.${lane}`)
}

/**
 * The public routes a tunnel serves: only a tunnel that carries the public edge serves anything the
 * platform knows about, and only the routes whose host falls under the lane hostname. Sorted by
 * host, then path. A tunnel that does not carry the edge, or a lane with no hostname, gives [].
 */
export function routesBehind<R extends RouteLike>(
    tunnel: Pick<NetworkTunnel, 'usedByStack'>,
    lane: LaneLike | null | undefined,
    routes: readonly R[]
): R[] {
    if (!tunnel.usedByStack || lane === null || lane === undefined) return []
    return routes
        .filter((route) => hostUnderLane(route.host, lane.hostname))
        .sort(
            (a, b) =>
                a.host.localeCompare(b.host) || a.path.localeCompare(b.path)
        )
}

/** The DNS records a tunnel owns: the public lane's records, for the tunnel that carries it. */
export function recordsOwned(
    tunnel: Pick<NetworkTunnel, 'usedByStack'>,
    records: readonly NetworkLaneRecord[]
): NetworkLaneRecord[] {
    if (!tunnel.usedByStack) return []
    return records.filter((record) => record.lane === 'public')
}

/** Where a lane record points, as one string ("CNAME abc.cfargotunnel.com"). */
export function recordTarget(
    record: Pick<NetworkLaneRecord, 'type' | 'contents'>
): string {
    return record.contents.length === 0
        ? '—'
        : `${record.type} ${record.contents.join(', ')}`
}

/** The group a route belongs to: the route's path without its last segment (the service). */
export function groupPathOfRoute(route: Pick<RouteLike, 'path'>): string {
    const parts = route.path.split('/').filter((part) => part !== '')
    return parts.slice(0, -1).join('/')
}

/** Link to the Network tab of a route's group, on its routes view. A route with no group goes to the groups list. */
export function routeHref(route: Pick<RouteLike, 'path'>): string {
    const group = groupPathOfRoute(route)
    return group === ''
        ? Groups()
        : GroupsPath(
              { path: group.split('/').filter((part) => part !== '') },
              { tab: 'network', net: 'routes' }
          )
}

const NAME = /^[a-z0-9]+(-[a-z0-9]+)*$/

/**
 * Why a tunnel name cannot be used, or undefined when it can. Lowercase letters, digits and dashes,
 * 1 to 63 characters, no dash at either end or doubled. `taken` are the names already on the account.
 */
export function validateTunnelName(
    value: string,
    taken: readonly string[] = []
): string | undefined {
    if (value === '') return 'Enter a name for the tunnel'
    if (value.length > TUNNEL_NAME_MAX)
        return `Use ${String(TUNNEL_NAME_MAX)} characters or fewer`
    if (!NAME.test(value))
        return 'Use lowercase letters, digits and single dashes, and start and end with a letter or digit'
    if (taken.includes(value))
        return 'A tunnel with this name already exists on this account'
    return undefined
}

export interface TunnelConnectorLike {
    id: string | null
    clientId: string | null
    coloName: string | null
    clientVersion: string | null
    isPendingReconnect: boolean | null
    openedAt: string | null
    originIp: string | null
}

export interface TunnelRouteLike {
    hostname: string | null
    path: string | null
    service: string
}

/** One connector row's identity in words, or its start id when the provider omits the client id. */
export function connectorLabel(connector: TunnelConnectorLike): string {
    const clientId = connector.clientId?.trim() ?? ''
    if (clientId !== '') return clientId
    const id = connector.id?.trim() ?? ''
    return id !== '' ? id : 'Unnamed connector'
}

/** "1 connector" / "3 connectors", with pending reconnects called out. */
export function connectorsSummary(
    connectors: readonly TunnelConnectorLike[]
): string {
    if (connectors.length === 0) return 'No connector reported'
    const reconnecting = connectors.filter(
        (connector) => connector.isPendingReconnect === true
    ).length
    const base = `${String(connectors.length)} ${connectors.length === 1 ? 'connector' : 'connectors'}`
    return reconnecting === 0
        ? base
        : `${base} (${String(reconnecting)} reconnecting)`
}

/** A configured ingress route: hostname+path or catch-all, pointing at its service. */
export function tunnelRouteLabel(route: TunnelRouteLike): string {
    const host = route.hostname?.trim() ?? ''
    const path = route.path?.trim() ?? ''
    if (host === '' && path === '') return `All traffic → ${route.service}`
    return `${host === '' ? '*' : host}${path} → ${route.service}`
}

/** The sources that did not answer, in words, for the detail panel's "not checked" note. */
export function tunnelNotCheckedLabels(
    sources: readonly ('routes' | 'connections' | 'traffic')[]
): string[] {
    return sources.map((source) =>
        source === 'routes'
            ? 'Ingress routes could not be read from the provider'
            : source === 'connections'
              ? 'Connector connections could not be read from the provider'
              : 'Traffic byte counters are not reported by the provider API'
    )
}

/** The legal mutation phrase for a network name removal confirmation. */
export const NETWORK_DRIVERS = ['bridge', 'overlay'] as const

export interface RemovalImpact<R extends RouteLike = RouteLike> {
    /** The public lane stops answering. */
    takesLaneDown: boolean
    records: NetworkLaneRecord[]
    routes: R[]
    /** The text to type before the button unlocks; null for a plain confirm. */
    phrase: string | null
    /** The consequence, before the lists. */
    sentence: string
}

/**
 * What deleting a tunnel stops. A tunnel that carries the public edge takes the whole lane down:
 * its DNS records and every route under the lane hostname stop answering, and the person must type
 * the tunnel's name. Any other tunnel needs a plain confirm.
 */
export function removalImpact<R extends RouteLike>(
    tunnel: Pick<NetworkTunnel, 'id' | 'name' | 'usedByStack' | 'connections'>,
    lane: LaneLike | null | undefined,
    records: readonly NetworkLaneRecord[],
    routes: readonly R[]
): RemovalImpact<R> {
    if (!tunnel.usedByStack) {
        return {
            takesLaneDown: false,
            records: [],
            routes: [],
            phrase: null,
            sentence:
                tunnel.connections > 0
                    ? `The tunnel is deleted in Cloudflare and its ${connectionsLabel(tunnel.connections)} are cut. The platform does not use it. This cannot be undone.`
                    : 'The tunnel is deleted in Cloudflare. It has no connection and the platform does not use it. This cannot be undone.',
        }
    }
    return {
        takesLaneDown: true,
        records: recordsOwned(tunnel, records),
        routes: routesBehind(tunnel, lane, routes),
        phrase: tunnelPhrase(tunnel),
        sentence:
            'This tunnel carries the public edge. Deleting it takes the public lane down: nothing is reachable from the internet until the lane is served again on another tunnel. This cannot be undone.',
    }
}

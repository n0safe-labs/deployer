/**
 * Pure helpers for the routes screen: text ↔ matcher, the split's weight rule, and the update
 * body.
 *
 * The screen edits the same values the contract validates, so these only translate shapes; the
 * server still decides. Keeping them here makes the rules testable without a browser.
 */

import type {
    IngressEnvKind,
    IngressRoute,
    IngressRouteMatcher,
    IngressUpdateRoute,
} from '@deployer/bff-contracts'

const ENV_KIND_LABELS: Readonly<Record<IngressEnvKind, string>> = {
    production: 'Production',
    staging: 'Staging',
    development: 'Development',
    custom: 'Custom',
}

const ENV_KIND_VALUES: readonly IngressEnvKind[] = [
    'production',
    'staging',
    'development',
    'custom',
]

export const INGRESS_ENV_KIND_OPTIONS: readonly {
    value: IngressEnvKind
    label: string
}[] = ENV_KIND_VALUES.map((value) => ({
    value,
    label: ENV_KIND_LABELS[value],
}))

export function parseIngressEnvKind(value: string): IngressEnvKind | null {
    return ENV_KIND_VALUES.find((kind) => kind === value) ?? null
}

export const ROUTE_METHODS = [
    'GET',
    'HEAD',
    'POST',
    'PUT',
    'PATCH',
    'DELETE',
    'OPTIONS',
] as const

export type RouteMethod = (typeof ROUTE_METHODS)[number]

export interface SplitBackend {
    serviceId: string
    port: number
    weight: number
}

/** One host per line; blank lines are dropped. */
export const parseHosts = (text: string): string[] =>
    text
        .split('\n')
        .map((line) => line.trim())
        .filter((line) => line.length > 0)

export const hostsText = (hosts: readonly string[]): string => hosts.join('\n')

/** One `name: value` per line; a line with no name before the colon is skipped. */
export const parseHeaders = (text: string): Record<string, string> => {
    const headers: Record<string, string> = {}
    for (const line of text.split('\n')) {
        const separator = line.indexOf(':')
        if (separator <= 0) continue
        const name = line.slice(0, separator).trim()
        if (name.length === 0) continue
        headers[name] = line.slice(separator + 1).trim()
    }
    return headers
}

export const headersText = (headers: Record<string, string>): string =>
    Object.entries(headers)
        .map(([name, value]) => `${name}: ${value}`)
        .join('\n')

export const splitTotal = (backends: readonly { weight: number }[]): number =>
    backends.reduce((sum, backend) => sum + backend.weight, 0)

/** The contract's rule: 2–8 backends, weights summing to 100. */
export const splitIsValid = (backends: readonly SplitBackend[]): boolean =>
    backends.length >= 2 && backends.length <= 8 && splitTotal(backends) === 100

export const routeNameIsValid = (name: string): boolean =>
    /^[a-z0-9][a-z0-9-]*$/.test(name) && name.length <= 63

export type RouteProtocol = IngressRoute['protocol']

export interface RouteProtocolOption {
    value: RouteProtocol
    label: string
    disabled?: boolean
}

const TCP_PROTOCOLS: readonly RouteProtocolOption[] = [
    { value: 'http', label: 'HTTP' },
    { value: 'https', label: 'HTTPS' },
]

/**
 * The protocol choices the editor offers. UDP is never offered for a new route: the lane
 * dataplane has no UDP entrypoint, so `publish` refuses it. An existing UDP route keeps a
 * disabled option so the select shows its stored value instead of an empty placeholder, and the
 * operator can still switch it to HTTP or HTTPS.
 */
export const routeProtocolOptions = (
    current: RouteProtocol | undefined
): RouteProtocolOption[] =>
    current === 'udp'
        ? [
              ...TCP_PROTOCOLS,
              {
                  value: 'udp',
                  label: 'UDP (not publishable)',
                  disabled: true,
              },
          ]
        : [...TCP_PROTOCOLS]

export interface RouteUpdateDraft {
    rowVersion: number
    name: string
    port: number | null
    matcher: IngressRouteMatcher
    priority: number | null
    split: IngressRoute['split']
    visibility: IngressRoute['visibility']
    enabled: boolean
    /** The protocol the operator chose; `udp` means the route keeps its stored protocol. */
    protocol: RouteProtocol
    chains: readonly string[]
    tls: IngressRoute['tls']
}

/**
 * Build the body of a route update. The BFF update schema accepts only http/https, so a TCP pick
 * sends `protocol` together with the route's chains and TLS. A route that stays UDP omits all
 * three: the BFF rejects UDP on update, and the server keeps the stored protocol, chains and TLS.
 */
export function routeUpdatePayload(
    draft: RouteUpdateDraft
): IngressUpdateRoute {
    const body: IngressUpdateRoute = {
        rowVersion: draft.rowVersion,
        name: draft.name,
        port: draft.port,
        matcher: draft.matcher,
        priority: draft.priority,
        split: draft.split,
        visibility: draft.visibility,
        enabled: draft.enabled,
    }
    if (draft.protocol === 'udp') return body
    return {
        ...body,
        protocol: draft.protocol,
        chains: [...draft.chains],
        tls: draft.tls,
    }
}

/** The router names the active published document contains (`<route>-<lane>`). */
export function publishedRouterNames(
    content: Record<string, unknown> | null | undefined
): ReadonlySet<string> {
    if (content === null || content === undefined) return new Set()
    const http = content.http
    if (typeof http !== 'object' || http === null) return new Set()
    const routers = (http as Record<string, unknown>).routers
    if (typeof routers !== 'object' || routers === null) return new Set()
    return new Set(Object.keys(routers))
}

export type RoutePublicationState = 'live' | 'draft' | 'not-published'

/**
 * A route is LIVE when the active document has any of its lane routers, DRAFT when a document
 * exists but this route is not in it (enabled for the next publish, or still awaiting one), and
 * NOT PUBLISHED when nothing has ever been published for the environment.
 */
export function routePublicationState(
    name: string,
    published: ReadonlySet<string> | null
): RoutePublicationState {
    if (published === null) return 'not-published'
    const lanes = ['local', 'private', 'public'] as const
    return lanes.some((lane) => published.has(`${name}-${lane}`))
        ? 'live'
        : 'draft'
}

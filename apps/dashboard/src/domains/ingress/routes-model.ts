/**
 * Pure helpers for the routes screen: text ↔ matcher, and the split's weight rule.
 *
 * The screen edits the same values the contract validates, so these only translate shapes; the
 * server still decides. Keeping them here makes the rules testable without a browser.
 */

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

export const splitTotal = (
    backends: readonly { weight: number }[]
): number => backends.reduce((sum, backend) => sum + backend.weight, 0)

/** The contract's rule: 2–8 backends, weights summing to 100. */
export const splitIsValid = (backends: readonly SplitBackend[]): boolean =>
    backends.length >= 2 &&
    backends.length <= 8 &&
    splitTotal(backends) === 100

export const routeNameIsValid = (name: string): boolean =>
    /^[a-z0-9][a-z0-9-]*$/.test(name) && name.length <= 63

/**
 * Reserved platform hosts (NET-006) — the names the platform itself owns.
 *
 * The console answers on `api.`, `web.` and `setup.` of every lane domain, and
 * `console.` is held for the day it gets a hostname of its own. A project route
 * that claims one of those names would produce an equal-length `Host()` rule with
 * undefined precedence, so the platform route could lose to a tenant. The check
 * lives here (pure, one source) and the ingress applies it to every route it did
 * not build itself; add-time rejection in the domain flow calls the same helper.
 */

export const RESERVED_HOST_LABELS = ['api', 'web', 'setup', 'console'] as const

/** Lowercase, no trailing dot — the form `Host()` compares. */
export function normalizeHost(host: string): string {
    return host.trim().toLowerCase().replace(/\.$/, '')
}

/** Every reserved name: the apex of each lane domain plus its reserved labels. */
export function reservedHosts(
    domains: readonly (string | null | undefined)[]
): ReadonlySet<string> {
    const reserved = new Set<string>()
    for (const domain of domains) {
        const base =
            domain === null || domain === undefined ? '' : normalizeHost(domain)
        if (base === '') continue
        // The apex is the platform's own name: a tenant may not claim it either.
        reserved.add(base)
        for (const label of RESERVED_HOST_LABELS)
            reserved.add(`${label}.${base}`)
    }
    return reserved
}

export function isReservedHost(
    host: string,
    reserved: ReadonlySet<string>
): boolean {
    return reserved.has(normalizeHost(host))
}

/** A generated-lane label (`api` → `api.<domain>`) may not be reserved either. */
export function isReservedLabel(label: string): boolean {
    return (RESERVED_HOST_LABELS as readonly string[]).includes(
        label.trim().toLowerCase()
    )
}

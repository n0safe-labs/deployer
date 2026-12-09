import type {
    RegistryCheck,
    RegistryKind,
    RegistryRow,
} from '@deployer/bff-contracts'

/**
 * The registries screen's vocabulary, and the only helpers that turn a stored credential into a
 * row. The stored facts are fleet's: a host, a username, a token and an enabled flag. There is no
 * stored type, no "last used" and no persisted connectivity verdict, so nothing here invents one.
 */

export type RegistryType = RegistryKind
export type Registry = RegistryRow

/** The answer of a live probe; the enabled flag is a separate fact. */
export type RegistryStatus = 'reachable' | 'unauthorized'

export type RegistryProbe = RegistryCheck

/** The picker's presets. `host` is what fleet stores; the address field accepts either. */
export const REGISTRY_TYPES: readonly {
    value: RegistryType
    label: string
    host: string
    name: string
}[] = [
    {
        value: 'dockerhub',
        label: 'Docker Hub',
        host: 'docker.io',
        name: 'Docker Hub',
    },
    {
        value: 'ghcr',
        label: 'GitHub Container Registry',
        host: 'ghcr.io',
        name: 'GitHub',
    },
    {
        value: 'gitlab',
        label: 'GitLab Container Registry',
        host: 'registry.gitlab.com',
        name: 'GitLab',
    },
    { value: 'quay', label: 'Quay', host: 'quay.io', name: 'Quay' },
    { value: 'custom', label: 'Private registry', host: '', name: '' },
]

export function typeLabel(type: RegistryType): string {
    return (
        REGISTRY_TYPES.find((entry) => entry.value === type)?.label ??
        'Registry'
    )
}

/**
 * A registry host as fleet stores it: lower-case, no scheme, no path, no trailing slash.
 *
 * The address field accepts `https://ghcr.io` and a bare `123….dkr.ecr….amazonaws.com` alike; both
 * become the host an image reference names.
 */
export function hostOf(value: string): string {
    const withoutScheme = value
        .trim()
        .toLowerCase()
        .replace(/^https?:\/\//, '')
    return (withoutScheme.split('/')[0] ?? '').replace(/\/+$/, '')
}

export function isValidHost(value: string): boolean {
    const host = hostOf(value)
    return host !== '' && !/\s/.test(host)
}

export interface RegistryValues {
    /** Only picks the address and name presets; fleet stores the host, not the type. */
    type: RegistryType
    name: string
    host: string
    username: string
    password: string
    /** A disabled credential is kept but never used for a pull. */
    isActive: boolean
}

/**
 * Was this failure a 401/403 refusal? A refusal is not an outage and must not
 * be rendered as "couldn't read the registries".
 */
export function isAccessDenied(error: unknown): boolean {
    if (typeof error !== 'object' || error === null) return false
    const candidate = error as {
        code?: unknown
        status?: unknown
        data?: { status?: unknown; code?: unknown } | null
    }
    const denied = (value: unknown): boolean =>
        value === 401 ||
        value === 403 ||
        value === 'UNAUTHORIZED' ||
        value === 'FORBIDDEN'
    return (
        denied(candidate.code) ||
        denied(candidate.status) ||
        denied(candidate.data?.status) ||
        denied(candidate.data?.code)
    )
}

/**
 * How many of the node's images came from this registry. An image name starts with its registry
 * host ("ghcr.io/acme/api"); a name with no host means Docker Hub.
 */
export function countImages(
    names: readonly string[],
    registry: Pick<Registry, 'kind' | 'host'>
): number {
    return names.filter((name) => {
        const first = name.split('/')[0] ?? ''
        const hasHost =
            name.includes('/') &&
            (first.includes('.') ||
                first.includes(':') ||
                first === 'localhost')
        if (registry.kind === 'dockerhub') {
            return (
                !hasHost ||
                first === 'docker.io' ||
                first === 'registry-1.docker.io'
            )
        }
        return hasHost && first === registry.host
    }).length
}

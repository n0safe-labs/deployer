/**
 * Sample container registries. The docker registry procedures were removed from the BFF, so the
 * list, the connection test and the saved credentials are kept in the browser (see `./store.ts`)
 * and start from these samples the first time. A token is never kept: only whether the last one
 * was accepted (`credential`).
 */

export type RegistryType = 'dockerhub' | 'ghcr' | 'gitlab' | 'quay' | 'custom'
export type RegistryStatus = 'reachable' | 'unauthorized' | 'unchecked'

export interface Registry {
    id: string
    type: RegistryType
    name: string
    url: string
    username: string
    /** Whether the saved token was accepted the last time it was entered. */
    credential: 'valid' | 'rejected' | 'none'
    status: RegistryStatus
    lastCheckedAt: string | null
    lastUsedAt: string | null
}

export const REGISTRY_TYPES: readonly { value: RegistryType; label: string; url: string; name: string }[] = [
    { value: 'dockerhub', label: 'Docker Hub', url: 'https://registry-1.docker.io', name: 'Docker Hub' },
    { value: 'ghcr', label: 'GitHub Container Registry', url: 'https://ghcr.io', name: 'GitHub' },
    { value: 'gitlab', label: 'GitLab Container Registry', url: 'https://registry.gitlab.com', name: 'GitLab' },
    { value: 'quay', label: 'Quay', url: 'https://quay.io', name: 'Quay' },
    { value: 'custom', label: 'Private registry', url: '', name: '' },
]

export function typeLabel(type: RegistryType): string {
    return REGISTRY_TYPES.find((entry) => entry.value === type)?.label ?? 'Registry'
}

/** The host of a registry URL ("ghcr.io"), or the input unchanged when it is not a URL. */
export function hostOf(url: string): string {
    try {
        return new URL(url).host
    } catch {
        return url
    }
}

/**
 * A registry address as stored: a bare host (`123…dkr.ecr…amazonaws.com`, `ghcr.io`) gets
 * `https://`, which is what ECR, GAR and ACR accounts are usually pasted as.
 */
export function normalizeUrl(input: string): string {
    const trimmed = input.trim()
    if (trimmed === '' || /^https?:\/\//i.test(trimmed)) return trimmed
    return `https://${trimmed.replace(/^\/+/, '')}`
}

export function isValidUrl(url: string): boolean {
    const normalized = normalizeUrl(url)
    if (normalized === '') return false
    try {
        const parsed = new URL(normalized)
        return parsed.protocol === 'https:' || parsed.protocol === 'http:'
    } catch {
        return false
    }
}

/**
 * How many of the node's images came from this registry. An image name starts with its registry
 * host ("ghcr.io/acme/api"); a name with no host means Docker Hub.
 */
export function countImages(names: readonly string[], registry: Pick<Registry, 'type' | 'url'>): number {
    const host = hostOf(registry.url)
    return names.filter((name) => {
        const first = name.split('/')[0] ?? ''
        const hasHost = name.includes('/') && (first.includes('.') || first.includes(':') || first === 'localhost')
        if (registry.type === 'dockerhub') return !hasHost || first === 'docker.io' || first === 'registry-1.docker.io'
        return hasHost && first === host
    }).length
}

export interface ProbeInput {
    url: string
    username: string
    /** Empty means "use the saved credential" (or none). */
    token: string
    saved: Registry['credential']
}

export interface ProbeResult {
    ok: boolean
    credential: Registry['credential']
    detail: string
}

/** A stand-in for asking the registry. Short or obviously wrong tokens are refused. */
export function probe(input: ProbeInput): ProbeResult {
    const host = hostOf(input.url)
    if (input.token === '') {
        if (input.saved === 'rejected') {
            return { ok: false, credential: 'rejected', detail: `${host} refused the saved token. Enter a new one.` }
        }
        if (input.saved === 'none' && input.username !== '') {
            return { ok: false, credential: 'none', detail: `${host} needs a token for ${input.username}.` }
        }
        return {
            ok: true,
            credential: input.saved,
            detail: input.saved === 'none' ? `${host} answered. Only public images can be pulled.` : `${host} accepted the saved token.`,
        }
    }
    if (input.token.length < 8 || /invalid|wrong|expired/i.test(input.token)) {
        return { ok: false, credential: 'rejected', detail: `${host} refused this token. Check the username and token.` }
    }
    return { ok: true, credential: 'valid', detail: `${host} accepted the credentials.` }
}

const MINUTE = 60_000
const HOUR = 3_600_000
const DAY = 86_400_000

/** The accounts a fresh browser starts with. Edited and deleted ones never come back from here. */
export function seedRegistries(): Registry[] {
    const now = Date.now()
    const at = (ago: number) => new Date(now - ago).toISOString()
    return [
        {
            id: 'reg-hub',
            type: 'dockerhub',
            name: 'Docker Hub',
            url: 'https://registry-1.docker.io',
            username: 'deployer-bot',
            credential: 'valid',
            status: 'reachable',
            lastCheckedAt: at(3 * HOUR),
            lastUsedAt: at(2 * HOUR),
        },
        {
            id: 'reg-ghcr',
            type: 'ghcr',
            name: 'GitHub',
            url: 'https://ghcr.io',
            username: 'acme-ci',
            credential: 'valid',
            status: 'reachable',
            lastCheckedAt: at(40 * MINUTE),
            lastUsedAt: at(25 * MINUTE),
        },
        {
            id: 'reg-private',
            type: 'custom',
            name: 'Internal registry',
            url: 'https://registry.internal.example',
            username: 'ci-pull',
            credential: 'rejected',
            status: 'unauthorized',
            lastCheckedAt: at(DAY),
            lastUsedAt: at(9 * DAY),
        },
        {
            id: 'reg-ecr',
            type: 'custom',
            name: 'Production ECR',
            url: 'https://123456789012.dkr.ecr.eu-west-1.amazonaws.com',
            username: 'AWS',
            credential: 'valid',
            status: 'reachable',
            lastCheckedAt: at(6 * HOUR),
            lastUsedAt: at(5 * HOUR),
        },
    ]
}

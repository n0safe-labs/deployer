import type Docker from 'dockerode'

/**
 * A credential the platform holds for one registry host.
 *
 * Kept framework- and storage-free: the caller owns persistence and scope, the engine only needs the
 * auth header built from it.
 */
export type RegistryCredential = {
    /** Registry host as it appears in an image reference, e.g. `ghcr.io` or `registry.example:5000`. */
    readonly host: string
    readonly username: string
    readonly password: string
}

/** The registry an image reference pulls from — `docker.io` when the reference names none. */
export function imageRegistryHost(image: string): string {
    const [first = '', ...rest] = image.split('/')
    // A lone `name:tag` is an image on Docker Hub, not a registry named `name:tag`.
    if (rest.length === 0) return 'docker.io'
    const host = first.trim().toLowerCase()
    const named =
        host.length > 0 &&
        (host.includes('.') || host.includes(':') || host === 'localhost')
    return named ? host : 'docker.io'
}

const DOCKER_HUB_ALIASES = new Set([
    'docker.io',
    'index.docker.io',
    'registry-1.docker.io',
])

function normalizeHost(host: string): string {
    const value = host.trim().toLowerCase().replace(/\/+$/, '')
    return DOCKER_HUB_ALIASES.has(value) ? 'docker.io' : value
}

/** The credential whose host serves `image`, or null when the image is public. */
export function findRegistryCredential(
    image: string,
    credentials: readonly RegistryCredential[]
): RegistryCredential | null {
    const host = normalizeHost(imageRegistryHost(image))
    return (
        credentials.find(
            (credential) => normalizeHost(credential.host) === host
        ) ?? null
    )
}

/**
 * The `X-Registry-Auth` / `authconfig` payload for a credential.
 *
 * Docker Hub answers to its index URL; every other registry uses its own host.
 */
export function toRegistryAuthConfig(
    credential: RegistryCredential
): Docker.AuthConfig {
    const host = normalizeHost(credential.host)
    return {
        username: credential.username,
        password: credential.password,
        serveraddress:
            host === 'docker.io' ? 'https://index.docker.io/v1/' : host,
    }
}

/** Resolve the auth payload for an image in one step; null means an anonymous pull. */
export function resolveRegistryAuth(
    image: string,
    credentials: readonly RegistryCredential[]
): Docker.AuthConfig | null {
    const credential = findRegistryCredential(image, credentials)
    return credential === null ? null : toRegistryAuthConfig(credential)
}

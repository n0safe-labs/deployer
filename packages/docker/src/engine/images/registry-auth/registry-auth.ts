import { trimTrailingSlash } from '@deployer/shared-utils/strings'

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

/** The `serveraddress` Docker Hub answers to: its index URL, not the image host. */
const DOCKER_HUB_SERVER_ADDRESS = 'https://index.docker.io/v1/'

/**
 * A registry host as it is compared: lower-case, no scheme, no trailing slash, no Hub `v1` path, and
 * every Docker Hub alias spelled `docker.io` (the host an image reference names).
 */
export function normalizeRegistryHost(host: string): string {
    const value = trimTrailingSlash(
        host
            .trim()
            .toLowerCase()
            .replace(/^https?:\/\//, '')
            .replace(/\/v1\/?$/, '')
    )
    return DOCKER_HUB_ALIASES.has(value) ? 'docker.io' : value
}

/** True when both spellings name the same registry. */
export function sameRegistryHost(a: string, b: string): boolean {
    return normalizeRegistryHost(a) === normalizeRegistryHost(b)
}

/** The credential whose host serves `image`, or null when the image is public. */
export function findRegistryCredential(
    image: string,
    credentials: readonly RegistryCredential[]
): RegistryCredential | null {
    const host = normalizeRegistryHost(imageRegistryHost(image))
    return (
        credentials.find(
            (credential) => normalizeRegistryHost(credential.host) === host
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
    const host = normalizeRegistryHost(credential.host)
    return {
        username: credential.username,
        password: credential.password,
        serveraddress: host === 'docker.io' ? DOCKER_HUB_SERVER_ADDRESS : host,
    }
}

/**
 * The build's `registryconfig`: every credential keyed by the address the engine sends it to.
 *
 * A build has no single image reference to resolve — its base images are named inside the
 * Dockerfile — so the engine gets them all and picks the matching one per `FROM`.
 */
export function toRegistryConfig(
    credentials: readonly RegistryCredential[]
): Docker.RegistryConfig {
    // Built from the credential, not from `toRegistryAuthConfig`'s return: that
    // type is a UNION (`{key}` | `{base64}` | `{username,…}`), so reading
    // `serveraddress` off it does not type-check.
    return Object.fromEntries(
        credentials.map((credential) => {
            const host = normalizeRegistryHost(credential.host)
            return [
                host === 'docker.io' ? DOCKER_HUB_SERVER_ADDRESS : host,
                {
                    username: credential.username,
                    password: credential.password,
                },
            ]
        })
    )
}

/** Resolve the auth payload for an image in one step; null means an anonymous pull. */
export function resolveRegistryAuth(
    image: string,
    credentials: readonly RegistryCredential[]
): Docker.AuthConfig | null {
    const credential = findRegistryCredential(image, credentials)
    return credential === null ? null : toRegistryAuthConfig(credential)
}

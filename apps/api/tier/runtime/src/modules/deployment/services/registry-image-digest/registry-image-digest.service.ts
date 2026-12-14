import { createHash } from 'node:crypto'

import { Context, Effect } from 'effect'

import { isRecord } from '@n0safe-labs/type-guards'

import {
    imageDigestFromReference,
    imageRegistryHost,
    splitImageReference,
} from '@deployer/docker'

import { RuntimeInvalid } from '../../../../core/runtime.errors'
import {
    RegistryCredentials,
    type RegistryCredentialsRequirements,
} from '../../../runners/registry-credentials.service'

/**
 * FEAT-069: resolve the digest a configured image TAG currently names.
 *
 * The runtime already holds the registry credentials the engine pulls with;
 * this service reuses that exact source (`RegistryCredentials.authForImage`),
 * so auto-update introduces no second auth mechanism. It reads the Docker
 * Registry HTTP API v2 manifest headers — `Docker-Content-Digest` when the
 * registry provides it, otherwise the sha256 of the manifest body — and never
 * pulls the image.
 *
 * A failure is explicit: no digest is invented and a missing header is not
 * reported as unchanged. The caller records `failed` with the reason.
 */

const MANIFEST_ACCEPT = [
    'application/vnd.oci.image.index.v1+json',
    'application/vnd.docker.distribution.manifest.list.v2+json',
    'application/vnd.oci.image.manifest.v1+json',
    'application/vnd.docker.distribution.manifest.v2+json',
].join(', ')

const REGISTRY_TIMEOUT_MS = 10_000
const DIGEST_PATTERN = /^sha256:[0-9a-f]{64}$/i

type ManifestLocation = {
    host: string
    repository: string
    reference: string
}

function apiHost(host: string): string {
    return host === 'docker.io' ? 'registry-1.docker.io' : host
}

/** `ghcr.io/acme/app:v1` → host/repository/reference, with Docker Hub's `library/` rule. */
function manifestLocationOf(image: string): ManifestLocation {
    const host = imageRegistryHost(image)
    const withoutHost =
        image === host
            ? image
            : image.startsWith(`${host}/`)
              ? image.slice(host.length + 1)
              : image
    const { repository, tag } = splitImageReference(withoutHost)
    return {
        host,
        repository:
            host === 'docker.io' && !repository.includes('/')
                ? `library/${repository}`
                : repository,
        reference: tag,
    }
}

/** The `Authorization` header for one registry payload; credentials never reach a log. */
function authorizationHeader(auth: unknown): string | null {
    if (!isRecord(auth)) return null
    const bearer =
        typeof auth.identitytoken === 'string' && auth.identitytoken.length > 0
            ? auth.identitytoken
            : typeof auth.registrytoken === 'string' &&
                auth.registrytoken.length > 0
              ? auth.registrytoken
              : null
    if (bearer !== null) return `Bearer ${bearer}`
    if (typeof auth.auth === 'string' && auth.auth.length > 0) {
        return `Basic ${auth.auth}`
    }
    if (
        typeof auth.username === 'string' &&
        typeof auth.password === 'string'
    ) {
        return `Basic ${Buffer.from(`${auth.username}:${auth.password}`).toString('base64')}`
    }
    return null
}

function parseChallenge(header: string | null): {
    scheme: string
    params: Record<string, string>
} | null {
    if (header === null) return null
    const [scheme = '', ...parts] = header.trim().split(/\s+/)
    if (scheme.length === 0) return null
    const params: Record<string, string> = {}
    for (const match of parts.join(' ').matchAll(/(\w+)="([^"]*)"/g)) {
        const [, key, value] = match
        if (key !== undefined && value !== undefined) params[key] = value
    }
    return { scheme: scheme.toLowerCase(), params }
}

async function requestToken(input: {
    fetchImpl: typeof fetch
    challenge: { scheme: string; params: Record<string, string> }
    repository: string
    authorization: string | null
}): Promise<string> {
    const realm = input.challenge.params.realm
    if (realm === undefined) {
        throw new Error(
            'the registry requires a bearer token but named no realm'
        )
    }
    const url = new URL(realm)
    if (input.challenge.params.service !== undefined) {
        url.searchParams.set('service', input.challenge.params.service)
    }
    url.searchParams.set(
        'scope',
        input.challenge.params.scope ?? `repository:${input.repository}:pull`
    )
    const response = await input.fetchImpl(url, {
        headers: input.authorization
            ? { authorization: input.authorization }
            : {},
        signal: AbortSignal.timeout(REGISTRY_TIMEOUT_MS),
    })
    if (!response.ok) {
        throw new Error(
            `the registry token endpoint answered ${String(response.status)}`
        )
    }
    const body: unknown = await response.json()
    const token = isRecord(body) ? (body.token ?? body.access_token) : undefined
    if (typeof token !== 'string' || token.length === 0) {
        throw new Error('the registry token endpoint returned no token')
    }
    return token
}

async function requestManifest(input: {
    fetchImpl: typeof fetch
    location: ManifestLocation
    authorization: string | null
}): Promise<{ digest: string; body: ArrayBuffer | null }> {
    const { location } = input
    const url = `https://${apiHost(location.host)}/v2/${location.repository}/manifests/${encodeURIComponent(location.reference)}`
    const send = (method: 'HEAD' | 'GET', authorization: string | null) =>
        input.fetchImpl(url, {
            method,
            headers: {
                accept: MANIFEST_ACCEPT,
                ...(authorization ? { authorization } : {}),
            },
            signal: AbortSignal.timeout(REGISTRY_TIMEOUT_MS),
        })

    let authorization = input.authorization
    let response = await send('HEAD', authorization)
    if (response.status === 401) {
        const challenge = parseChallenge(
            response.headers.get('www-authenticate')
        )
        if (challenge?.scheme === 'bearer') {
            const token = await requestToken({
                fetchImpl: input.fetchImpl,
                challenge,
                repository: location.repository,
                authorization,
            })
            authorization = `Bearer ${token}`
            response = await send('HEAD', authorization)
        }
    }
    if (response.status === 401) {
        // An anonymous read of a private image: say so, rather than retrying forever.
        throw new Error('the registry rejected the request (401)')
    }

    if (response.status === 404) {
        throw new Error(
            `the registry does not know '${location.repository}:${location.reference}' (404)`
        )
    }
    if (
        response.status === 405 ||
        (response.ok && !response.headers.get('docker-content-digest'))
    ) {
        // Some registries do not answer HEAD (or omit the header); read the body once
        // and hash exactly what they returned.
        response = await send('GET', authorization)
    }
    if (!response.ok) {
        throw new Error(`the registry answered ${String(response.status)}`)
    }

    const header = response.headers.get('docker-content-digest')?.trim()
    if (header !== undefined && DIGEST_PATTERN.test(header)) {
        return { digest: header.toLowerCase(), body: null }
    }
    const body = await response.arrayBuffer()
    const digest = `sha256:${createHash('sha256')
        .update(Buffer.from(body))
        .digest('hex')}`
    return { digest, body }
}

export type RegistryImageDigestRequirements =
    RegistryCredentials | RegistryCredentialsRequirements

export type RegistryImageDigestShape = {
    /**
     * The digest the image reference currently names. A digest-pinned reference
     * answers itself without contacting a registry; a mutable tag is resolved
     * against its registry. A registry that cannot answer is a typed failure.
     */
    readonly resolveDigest: (
        image: string
    ) => Effect.Effect<
        { digest: string; source: 'reference' | 'registry' },
        RuntimeInvalid,
        RegistryImageDigestRequirements
    >
}

export class RegistryImageDigest extends Context.Service<
    RegistryImageDigest,
    RegistryImageDigestShape
>()('runtime/RegistryImageDigest') {
    static readonly live = class RegistryImageDigestImpl implements RegistryImageDigestShape {
        constructor(
            private readonly fetchImpl: typeof fetch = globalThis.fetch
        ) {}

        resolveDigest(
            image: string
        ): ReturnType<RegistryImageDigestShape['resolveDigest']> {
            return Effect.gen({ self: this }, function* () {
                const pinned = imageDigestFromReference(image)
                if (pinned !== null) {
                    return { digest: pinned.toLowerCase(), source: 'reference' }
                }

                const credentials = yield* RegistryCredentials
                const auth = yield* credentials.authForImage(image)
                const location = manifestLocationOf(image)
                const authorization = authorizationHeader(auth)
                const result = yield* Effect.tryPromise({
                    try: () =>
                        requestManifest({
                            fetchImpl: this.fetchImpl,
                            location,
                            authorization,
                        }),
                    catch: (cause) =>
                        new RuntimeInvalid({
                            reason: `Could not resolve the digest of '${image}': ${
                                cause instanceof Error
                                    ? cause.message
                                    : String(cause)
                            }`,
                        }),
                })
                return { digest: result.digest, source: 'registry' as const }
            })
        }
    }
}

import { Context, Effect } from 'effect'

import { fromAbortable } from '@n0safe-labs/effect-core'

import { type RegistryCredential } from '@deployer/docker'

import { RuntimeInvalid } from '../../../core/runtime.errors'

/**
 * C05 / FEAT-041 — the real OCI distribution client for a project registry.
 *
 * ── WHY THIS IS NOT `RegistryClient` ───────────────────────────────────────
 * `RegistryClient` (embedded-registry.service) always dials the platform's own
 * registry and reads its one sealed row. A project credential points at an
 * arbitrary host, so the target travels with the call. The protocol handling is
 * the same subset: `tags/list`, `manifests/<ref>`, `DELETE manifests/<digest>`.
 *
 * ── AUTH ───────────────────────────────────────────────────────────────────
 * The request starts with Basic auth (what GHCR, Harbor and the embedded
 * registry accept). A `401` carrying a `Bearer` challenge is answered by
 * fetching the token the registry names — that is Docker Hub's real flow — and
 * retrying once. No credential means the request is anonymous; a private
 * registry then answers `401`, which becomes a sentence, not a leaked status.
 *
 * HTTP outcomes are results, not exceptions: `deleteManifest` says `deleted:
 * false` with the registry's status, because a registry that forbids deletion
 * (the default for Docker Hub) is a normal answer. Only transport failures fail.
 */
export type ProjectRegistryOciTarget = {
    /** Registry host as an image reference names it (`ghcr.io`, `127.0.0.1:5000`). */
    readonly host: string
    /** Repository path WITHOUT the host (`deployer/svc`). */
    readonly repository: string
    /** The resolved project-or-platform credential; null for an anonymous pull. */
    readonly credential: RegistryCredential | null
}

export type ProjectRegistryManifest = {
    readonly digest: string
    readonly mediaType: string | null
    readonly sizeBytes: number
    readonly createdAt: string | null
    readonly body: Record<string, unknown>
}

export type ProjectRegistryDeleteOutcome = {
    readonly deleted: boolean
    /** The registry's HTTP status; null when the request never completed. */
    readonly status: number | null
    readonly reason: string | null
}

export type ProjectRegistryOciClientShape = {
    readonly tags: (
        target: ProjectRegistryOciTarget
    ) => Effect.Effect<readonly string[], RuntimeInvalid>
    readonly manifest: (
        target: ProjectRegistryOciTarget,
        reference: string
    ) => Effect.Effect<ProjectRegistryManifest | null, RuntimeInvalid>
    readonly deleteManifest: (
        target: ProjectRegistryOciTarget,
        digest: string
    ) => Effect.Effect<ProjectRegistryDeleteOutcome, RuntimeInvalid>
}

const MANIFEST_ACCEPT = [
    'application/vnd.docker.distribution.manifest.v2+json',
    'application/vnd.oci.image.manifest.v1+json',
    'application/vnd.docker.distribution.manifest.list.v2+json',
    'application/vnd.oci.image.index.v1+json',
].join(', ')

const REQUEST_TIMEOUT_MS = 15_000

function repositoryPath(repository: string): string {
    return repository
        .split('/')
        .filter((segment) => segment.length > 0)
        .map(encodeURIComponent)
        .join('/')
}

/**
 * Docker Hub's API answers on `registry-1.docker.io` (the image host `docker.io`
 * is a convenience alias), and an official image (`nginx`) is `library/nginx`
 * in the API. Every other registry is addressed by its own host.
 */
function apiHost(host: string): string {
    return host === 'docker.io' ? 'registry-1.docker.io' : host
}

function apiRepository(target: ProjectRegistryOciTarget): string {
    return target.host === 'docker.io' && !target.repository.includes('/')
        ? `library/${target.repository}`
        : target.repository
}

/** The embedded/local registry is plain HTTP; a remote host is HTTPS. */
function registryOrigin(host: string): string {
    const local =
        host === 'localhost' ||
        host.startsWith('127.') ||
        host.startsWith('[::1]') ||
        host === '::1'
    return `${local ? 'http' : 'https'}://${apiHost(host)}`
}

function recordOf(value: unknown): Record<string, unknown> | null {
    return typeof value === 'object' && value !== null
        ? (value as Record<string, unknown>)
        : null
}

function textOf(value: unknown): string | null {
    return typeof value === 'string' && value.trim().length > 0
        ? value.trim()
        : null
}

function numberOrZero(value: unknown): number {
    return typeof value === 'number' && Number.isFinite(value) && value > 0
        ? Math.floor(value)
        : 0
}

function basicAuthorization(credential: RegistryCredential): string {
    return `Basic ${Buffer.from(
        `${credential.username}:${credential.password}`
    ).toString('base64')}`
}

/** `realm="…",service="…",scope="…"` from a `WWW-Authenticate: Bearer` header. */
function bearerChallenge(
    header: string | null
): { realm: string; service: string | null; scope: string | null } | null {
    if (header === null) return null
    const match = /^Bearer\s+(.+)$/i.exec(header.trim())
    if (match === null) return null
    const parameters = new Map<string, string>()
    const body = match[1] ?? ''
    for (const part of body.split(',')) {
        const separator = part.indexOf('=')
        if (separator === -1) continue
        const key = part.slice(0, separator).trim().toLowerCase()
        const value = part
            .slice(separator + 1)
            .trim()
            .replace(/^"(.*)"$/, '$1')
        if (key.length > 0) parameters.set(key, value)
    }
    const realm = parameters.get('realm')
    if (realm === undefined || realm.length === 0) return null
    return {
        realm,
        service: parameters.get('service') ?? null,
        scope: parameters.get('scope') ?? null,
    }
}

function manifestSize(body: Record<string, unknown>): number {
    const declared = numberOrZero(body.size)
    if (declared > 0) return declared
    const config = recordOf(body.config)
    const layers = Array.isArray(body.layers) ? body.layers : []
    return (
        (config === null ? 0 : numberOrZero(config.size)) +
        layers.reduce<number>(
            (total, layer) =>
                total +
                (recordOf(layer) === null
                    ? 0
                    : numberOrZero(
                          (recordOf(layer) as { size?: unknown }).size
                      )),
            0
        )
    )
}

function manifestCreatedAt(body: Record<string, unknown>): string | null {
    const annotations = recordOf(body.annotations)
    return annotations === null
        ? null
        : textOf(annotations['org.opencontainers.image.created'])
}

class ProjectRegistryOciClientImpl implements ProjectRegistryOciClientShape {
    constructor(private readonly fetchImpl: typeof fetch = globalThis.fetch) {}

    tags(
        target: ProjectRegistryOciTarget
    ): ReturnType<ProjectRegistryOciClientShape['tags']> {
        return Effect.gen({ self: this }, function* () {
            const response = yield* this.request(
                target,
                `/v2/${repositoryPath(apiRepository(target))}/tags/list`,
                { method: 'GET' },
                true
            )
            if (response === null) return []
            const body = yield* this.readJson(response)
            const tags = body?.tags
            return Array.isArray(tags)
                ? tags.filter(
                      (entry): entry is string =>
                          typeof entry === 'string' && entry.length > 0
                  )
                : []
        })
    }

    manifest(
        target: ProjectRegistryOciTarget,
        reference: string
    ): ReturnType<ProjectRegistryOciClientShape['manifest']> {
        return Effect.gen({ self: this }, function* () {
            const response = yield* this.request(
                target,
                `/v2/${repositoryPath(apiRepository(target))}/manifests/${encodeURIComponent(reference)}`,
                { method: 'GET', headers: { accept: MANIFEST_ACCEPT } },
                true
            )
            if (response === null) return null
            const body = yield* this.readJson(response)
            if (body === null) return null
            const digest =
                textOf(response.headers.get('docker-content-digest')) ??
                textOf(body.digest) ??
                reference
            return {
                digest,
                mediaType:
                    textOf(response.headers.get('content-type')) ??
                    textOf(body.mediaType),
                sizeBytes: manifestSize(body),
                createdAt: manifestCreatedAt(body),
                body,
            }
        })
    }

    deleteManifest(
        target: ProjectRegistryOciTarget,
        digest: string
    ): ReturnType<ProjectRegistryOciClientShape['deleteManifest']> {
        return Effect.gen({ self: this }, function* () {
            const response = yield* this.rawRequest(
                target,
                `/v2/${repositoryPath(apiRepository(target))}/manifests/${digest}`,
                { method: 'DELETE' }
            )
            if (response.status >= 200 && response.status < 300) {
                return { deleted: true, status: response.status, reason: null }
            }
            if (response.status === 401 || response.status === 403) {
                return {
                    deleted: false,
                    status: response.status,
                    reason: `The registry refused the delete (${String(response.status)}); the credential cannot delete manifests.`,
                }
            }
            if (response.status === 405) {
                return {
                    deleted: false,
                    status: response.status,
                    reason: 'This registry does not permit manifest deletion (405 Method Not Allowed).',
                }
            }
            return {
                deleted: false,
                status: response.status,
                reason: `The registry answered ${String(response.status)} to the manifest delete.`,
            }
        })
    }

    private request(
        target: ProjectRegistryOciTarget,
        path: string,
        init: RequestInit,
        allowNotFound: boolean
    ): Effect.Effect<Response | null, RuntimeInvalid> {
        return Effect.gen({ self: this }, function* () {
            const response = yield* this.rawRequest(target, path, init)
            if (response.status === 404 && allowNotFound) return null
            if (!response.ok) {
                return yield* new RuntimeInvalid({
                    reason:
                        response.status === 401
                            ? `The registry '${target.host}' requires authentication for '${target.repository}'. Add a project credential for this host.`
                            : `The registry '${target.host}' answered ${String(response.status)} for '${target.repository}'.`,
                })
            }
            return response
        })
    }

    private rawRequest(
        target: ProjectRegistryOciTarget,
        path: string,
        init: RequestInit
    ): Effect.Effect<Response, RuntimeInvalid> {
        return Effect.gen({ self: this }, function* () {
            const url = `${registryOrigin(target.host)}${path}`
            const send = (authorization: string | null) => {
                const headers = new Headers(init.headers)
                if (authorization !== null) {
                    headers.set('authorization', authorization)
                }
                return this.fetchImpl(url, {
                    ...init,
                    headers,
                    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
                })
            }

            const credential = target.credential
            let response = yield* this.fetch(() => send(null), target, path)
            if (response.status === 401 && credential !== null) {
                const token = yield* this.bearerToken(
                    target,
                    response,
                    credential
                )
                if (token !== null) {
                    response = yield* this.fetch(
                        () => send(`Bearer ${token}`),
                        target,
                        path
                    )
                }
            }
            return response
        })
    }

    private fetch(
        run: () => Promise<Response>,
        target: ProjectRegistryOciTarget,
        path: string
    ): Effect.Effect<Response, RuntimeInvalid> {
        return fromAbortable(
            run,
            () =>
                new RuntimeInvalid({
                    reason: `The registry '${target.host}' did not answer ${path}. Check that the host is reachable from the runtime and that its TLS certificate is trusted.`,
                })
        )
    }

    private bearerToken(
        target: ProjectRegistryOciTarget,
        response: Response,
        credential: RegistryCredential
    ): Effect.Effect<string | null, RuntimeInvalid> {
        return Effect.gen({ self: this }, function* () {
            const challenge = bearerChallenge(
                response.headers.get('www-authenticate')
            )
            if (challenge === null) return null
            const tokenUrl = new URL(challenge.realm)
            if (challenge.service !== null) {
                tokenUrl.searchParams.set('service', challenge.service)
            }
            tokenUrl.searchParams.set(
                'scope',
                challenge.scope ?? `repository:${apiRepository(target)}:pull`
            )
            const tokenResponse = yield* this.fetch(
                () =>
                    this.fetchImpl(tokenUrl.toString(), {
                        method: 'GET',
                        headers: {
                            authorization: basicAuthorization(credential),
                        },
                        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
                    }),
                target,
                tokenUrl.toString()
            )
            if (!tokenResponse.ok) {
                return yield* new RuntimeInvalid({
                    reason: `The registry '${target.host}' refused the token request (${String(tokenResponse.status)}).`,
                })
            }
            const body = yield* this.readJson(tokenResponse)
            return textOf(body?.token) ?? textOf(body?.access_token)
        })
    }

    private readJson(
        response: Response
    ): Effect.Effect<Record<string, unknown> | null, RuntimeInvalid> {
        return fromAbortable(
            async () => {
                const text = await response.text()
                if (text.trim().length === 0) return null
                const parsed: unknown = JSON.parse(text)
                return recordOf(parsed)
            },
            () =>
                new RuntimeInvalid({
                    reason: 'The registry returned a body that is not JSON.',
                })
        )
    }
}

export class ProjectRegistryOciClient extends Context.Service<
    ProjectRegistryOciClient,
    ProjectRegistryOciClientShape
>()('runtime/ProjectRegistryOciClient') {
    static readonly live = ProjectRegistryOciClientImpl
}

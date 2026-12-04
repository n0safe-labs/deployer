import { Context, Effect } from 'effect'

import type { RequirementsOf } from '@n0safe-labs/effect-core'

import {
    imageRegistryHost,
    normalizeRegistryHost,
    sameRegistryHost,
    toRegistryAuthConfig,
} from '@deployer/docker'
import type {
    CreateRegistryInput,
    RegistryConnectionResult,
    RegistryManifest,
    RegistryRepositories,
    RegistryTag,
    RegistryTags,
    RegistryView,
    UpdateRegistryInput,
} from '@deployer/fleet-contracts'

import { describeFailure } from '@/core/effects'
import {
    FleetConflict,
    FleetInvalid,
    FleetNotFound,
    FleetUnauthorized,
    FleetUpstreamFailed,
} from '@/core/fleet.errors'

import {
    RegistriesStore,
    type RegistriesStoreShape,
} from '../repositories/registries.repository'

import {
    RegistryApiClient,
    RegistryApiError,
    registryRepositoryName,
} from './registry-api.client'

/**
 * Registry credentials as a use case (CLUSTER-050).
 *
 * The read model (`RegistryView`) has no password field, and `toView` is the ONLY way a row leaves
 * this service, so the decrypted column cannot reach a response. `authForImage` is the pull/push seam:
 * it answers the `X-Registry-Auth` payload for an image reference, or null for a public image.
 */

/**
 * Registry hosts are stored and compared through the engine's one normalizer: lower-case, no scheme,
 * no trailing slash, Docker Hub aliases folded to `docker.io`.
 */
export { normalizeRegistryHost }

/** The engine's `authconfig` payload, inferred so this service does not import dockerode. */
type RegistryAuth = ReturnType<typeof toRegistryAuthConfig> | null

/** The store, plus whatever its implementation yields (`FleetDb`). */
type RegistryRequirements =
    RegistriesStore | RequirementsOf<RegistriesStoreShape>

const toView = (row: {
    id: string
    name: string
    host: string
    username: string
    isActive: boolean
    createdAt: Date
    updatedAt: Date
}): RegistryView => ({
    id: row.id,
    name: row.name,
    host: row.host,
    username: row.username,
    isActive: row.isActive,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
})

/** The registry's Docker API endpoint, used for the live credential probe. */
function apiHost(host: string): string {
    return host === 'docker.io' ? 'registry-1.docker.io' : host
}

const PROBE_TIMEOUT_MS = 5_000

/** One `WWW-Authenticate` challenge: `Bearer realm="…",service="…"`. */
function parseChallenge(
    header: string | null
): { scheme: string; params: Record<string, string> } | null {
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

/**
 * Proves the stored credential authenticates, the way the engine does it: `/v2/` answers `401` with a
 * `Bearer` challenge, the challenge's realm issues a token for those credentials, and only a token
 * request is what validates them. A preemptive `Basic` header alone cannot: a token registry rejects
 * it on `/v2/` even when the credential is right, which is why the old probe reported every private
 * registry as unreachable.
 */
async function probeRegistry(
    host: string,
    username: string,
    password: string
): Promise<RegistryConnectionResult> {
    const base = `https://${apiHost(host)}`
    const basic = `Basic ${Buffer.from(`${username}:${password}`).toString('base64')}`
    const signal = () => AbortSignal.timeout(PROBE_TIMEOUT_MS)
    try {
        const challengeResponse = await fetch(`${base}/v2/`, {
            headers: { authorization: basic },
            signal: signal(),
        })
        if (challengeResponse.ok) {
            return {
                reachable: true,
                status: challengeResponse.status,
                detail: null,
            }
        }
        if (challengeResponse.status !== 401) {
            return {
                reachable: false,
                status: challengeResponse.status,
                detail: `registry answered ${String(challengeResponse.status)}`,
            }
        }

        const challenge = parseChallenge(
            challengeResponse.headers.get('www-authenticate')
        )
        if (
            challenge?.scheme !== 'bearer' ||
            challenge.params.realm === undefined
        ) {
            return {
                reachable: false,
                status: 401,
                detail: 'registry rejected the credential (401)',
            }
        }
        const tokenUrl = new URL(challenge.params.realm)
        if (challenge.params.service !== undefined) {
            tokenUrl.searchParams.set('service', challenge.params.service)
        }
        if (challenge.params.scope !== undefined) {
            tokenUrl.searchParams.set('scope', challenge.params.scope)
        }
        const tokenResponse = await fetch(tokenUrl, {
            headers: { authorization: basic },
            signal: signal(),
        })
        if (!tokenResponse.ok) {
            return {
                reachable: false,
                status: tokenResponse.status,
                detail: `registry token endpoint rejected the credential (${String(tokenResponse.status)})`,
            }
        }
        const body: unknown = await tokenResponse.json()
        const token =
            typeof body === 'object' && body !== null
                ? ((body as { token?: unknown }).token ??
                  (body as { access_token?: unknown }).access_token)
                : undefined
        if (typeof token !== 'string' || token.length === 0) {
            return {
                reachable: false,
                status: tokenResponse.status,
                detail: 'registry token endpoint returned no token',
            }
        }
        const authorized = await fetch(`${base}/v2/`, {
            headers: { authorization: `Bearer ${token}` },
            signal: signal(),
        })
        return authorized.ok
            ? { reachable: true, status: authorized.status, detail: null }
            : {
                  reachable: false,
                  status: authorized.status,
                  detail: `registry rejected the token (${String(authorized.status)})`,
              }
    } catch (error) {
        // Only the failure, never the request: the header carries the credential.
        return {
            reachable: false,
            status: null,
            detail: describeFailure(error),
        }
    }
}

/** A tag-pinned image reference, with Docker Hub's host left implicit as image names spell it. */
function imageReference(
    host: string,
    repository: string,
    reference: string
): string {
    const prefix = host === 'docker.io' ? '' : `${host}/`
    return reference.includes(':')
        ? `${prefix}${repository}@${reference}`
        : `${prefix}${repository}:${reference}`
}

/** Map the registry client's typed failure onto fleet's public error vocabulary. */
function browseFailure(
    cause: unknown
): FleetUnauthorized | FleetNotFound | FleetInvalid | FleetUpstreamFailed {
    if (cause instanceof RegistryApiError) {
        switch (cause.kind) {
            case 'unauthorized':
                return new FleetUnauthorized({ reason: cause.message })
            case 'not_found':
                return new FleetNotFound({ reason: cause.message })
            case 'invalid':
                return new FleetInvalid({ reason: cause.message })
            case 'unavailable':
                return new FleetUpstreamFailed({ reason: cause.message })
        }
    }
    return new FleetUpstreamFailed({
        reason:
            cause instanceof Error
                ? cause.message
                : 'The registry did not answer.',
    })
}

type BrowseCredentialRow = {
    host: string
    username: string
    password: string
    isActive: boolean
}

/**
 * A read-only client for one stored credential. A disabled or credential-less registry is a
 * failure, exactly as it is for a pull: browsing anonymously would show a different registry.
 */
function browseClient(
    row: BrowseCredentialRow,
    fetchImpl: typeof fetch
):
    | { readonly client: RegistryApiClient; readonly failure: null }
    | { readonly client: null; readonly failure: FleetInvalid } {
    if (!row.isActive) {
        return {
            client: null,
            failure: new FleetInvalid({
                reason: `The registry credential for '${row.host}' is disabled, so its images cannot be browsed. Enable it or remove it.`,
            }),
        }
    }
    if (row.password.length === 0) {
        return {
            client: null,
            failure: new FleetInvalid({
                reason: `The registry credential for '${row.host}' has no password or token. Set a new credential.`,
            }),
        }
    }
    return {
        client: new RegistryApiClient({
            host: row.host,
            credential: { username: row.username, password: row.password },
            fetchImpl,
        }),
        failure: null,
    }
}

/** Resolve tag metadata with a small concurrency bound; one unreadable tag does not hide the rest. */
async function resolveTagDetails(
    client: RegistryApiClient,
    repository: string,
    tags: readonly string[]
): Promise<RegistryTag[]> {
    const out = new Array<RegistryTag | undefined>(tags.length)
    let next = 0
    const worker = async (): Promise<void> => {
        for (;;) {
            const index = next
            next += 1
            const name = tags[index]
            if (name === undefined) return
            try {
                const manifest = await client.resolveManifest(repository, name)
                out[index] = {
                    name,
                    digest: manifest.digest,
                    mediaType: manifest.mediaType,
                    sizeBytes: manifest.sizeBytes,
                    updatedAt: manifest.updatedAt,
                    resolved: true,
                }
            } catch (cause) {
                // A refused token or password is not a tag-level fact: report it for the page.
                if (
                    cause instanceof RegistryApiError &&
                    cause.kind === 'unauthorized'
                ) {
                    throw cause
                }
                out[index] = {
                    name,
                    digest: null,
                    mediaType: null,
                    sizeBytes: null,
                    updatedAt: null,
                    resolved: false,
                }
            }
        }
    }
    await Promise.all(
        Array.from({ length: Math.min(5, tags.length) }, () => worker())
    )
    return out.map(
        (entry, index) =>
            entry ?? {
                name: tags[index] ?? '',
                digest: null,
                mediaType: null,
                sizeBytes: null,
                updatedAt: null,
                resolved: false,
            }
    )
}

export type RegistriesServiceShape = {
    readonly list: () => Effect.Effect<
        RegistryView[],
        unknown,
        RegistryRequirements
    >
    readonly create: (
        input: CreateRegistryInput
    ) => Effect.Effect<RegistryView, unknown, RegistryRequirements>
    readonly update: (
        id: string,
        input: UpdateRegistryInput
    ) => Effect.Effect<RegistryView, unknown, RegistryRequirements>
    readonly remove: (
        id: string
    ) => Effect.Effect<{ success: boolean }, unknown, RegistryRequirements>
    /** Live `GET /v2/` with the stored credential; reports, never raises an upstream failure. */
    readonly checkConnection: (
        id: string
    ) => Effect.Effect<RegistryConnectionResult, unknown, RegistryRequirements>
    /** Auth for pulling/pushing `image`; null only when no credential is stored for its host. */
    readonly authForImage: (
        image: string
    ) => Effect.Effect<RegistryAuth, unknown, RegistryRequirements>
    /** FEAT-042: repositories the credential can list, or an explicit unsupported answer. */
    readonly repositories: (
        id: string,
        input: {
            q?: string | undefined
            cursor?: string | undefined
            limit?: number | undefined
        }
    ) => Effect.Effect<RegistryRepositories, unknown, RegistryRequirements>
    /** FEAT-042: one bounded tag page, with digest/size where the registry reports them. */
    readonly tags: (
        id: string,
        input: {
            repository: string
            cursor?: string | undefined
            limit?: number | undefined
        }
    ) => Effect.Effect<RegistryTags, unknown, RegistryRequirements>
    /** FEAT-042: resolve one manifest without pulling the image. */
    readonly manifest: (
        id: string,
        input: { repository: string; reference: string }
    ) => Effect.Effect<RegistryManifest, unknown, RegistryRequirements>
}

export class RegistriesService extends Context.Service<
    RegistriesService,
    RegistriesServiceShape
>()('fleet/RegistriesService') {
    static readonly live = class RegistriesServiceImpl implements RegistriesServiceShape {
        constructor(
            private readonly fetchImpl: typeof fetch = globalThis.fetch
        ) {}

        list(): ReturnType<RegistriesServiceShape['list']> {
            return Effect.gen(function* () {
                const store = yield* RegistriesStore
                const rows = yield* store.list()
                return rows.map(toView)
            })
        }

        create(
            input: CreateRegistryInput
        ): ReturnType<RegistriesServiceShape['create']> {
            return Effect.gen(function* () {
                const store = yield* RegistriesStore
                const host = normalizeRegistryHost(input.host)
                if (host.length === 0) {
                    return yield* Effect.fail(
                        new FleetInvalid({
                            reason: `'${input.host}' is not a registry host`,
                        })
                    )
                }
                if ((yield* store.findByHost(host)) !== null) {
                    return yield* Effect.fail(
                        new FleetConflict({
                            reason: `A registry for '${host}' already exists`,
                        })
                    )
                }
                const row = yield* store
                    .create({
                        name: input.name,
                        host,
                        username: input.username,
                        password: input.password,
                        isActive: input.isActive ?? true,
                    })
                    // A concurrent create still hits the unique index; report it as the conflict it is.
                    .pipe(
                        Effect.catchIf(
                            (error) =>
                                describeFailure(error).includes(
                                    'registries_host_unique'
                                ),
                            () =>
                                Effect.fail(
                                    new FleetConflict({
                                        reason: `A registry for '${host}' already exists`,
                                    })
                                )
                        )
                    )
                return toView(row)
            })
        }

        update(
            id: string,
            input: UpdateRegistryInput
        ): ReturnType<RegistriesServiceShape['update']> {
            return Effect.gen(function* () {
                const store = yield* RegistriesStore
                const current = yield* store.findById(id)
                if (current === null) {
                    return yield* Effect.fail(
                        new FleetNotFound({ reason: `No registry ${id}` })
                    )
                }
                const host =
                    input.host === undefined
                        ? undefined
                        : normalizeRegistryHost(input.host)
                if (host !== undefined && host !== current.host) {
                    const clash = yield* store.findByHost(host)
                    if (clash !== null && clash.id !== id) {
                        return yield* Effect.fail(
                            new FleetConflict({
                                reason: `A registry for '${host}' already exists`,
                            })
                        )
                    }
                }
                const row = yield* store.updateById(id, {
                    name: input.name,
                    host,
                    username: input.username,
                    password: input.password,
                    isActive: input.isActive,
                })
                if (row === null) {
                    return yield* Effect.fail(
                        new FleetNotFound({ reason: `No registry ${id}` })
                    )
                }
                return toView(row)
            })
        }

        remove(id: string): ReturnType<RegistriesServiceShape['remove']> {
            return Effect.gen(function* () {
                const store = yield* RegistriesStore
                const deleted = yield* store.deleteById(id)
                if (deleted === 0) {
                    return yield* Effect.fail(
                        new FleetNotFound({ reason: `No registry ${id}` })
                    )
                }
                return { success: true }
            })
        }

        checkConnection(
            id: string
        ): ReturnType<RegistriesServiceShape['checkConnection']> {
            return Effect.gen(function* () {
                const store = yield* RegistriesStore
                const row = yield* store.findById(id)
                if (row === null) {
                    return yield* Effect.fail(
                        new FleetNotFound({ reason: `No registry ${id}` })
                    )
                }
                // A probe reports; an unreachable registry is a result, not an exception.
                return yield* Effect.promise(() =>
                    probeRegistry(row.host, row.username, row.password)
                )
            })
        }

        authForImage(
            image: string
        ): ReturnType<RegistriesServiceShape['authForImage']> {
            return Effect.gen(function* () {
                const store = yield* RegistriesStore
                const rows = yield* store.list()
                const host = imageRegistryHost(image)
                const row = rows.find((entry) =>
                    sameRegistryHost(entry.host, host)
                )
                // No row means no credential the platform holds: a public image pulls anonymously.
                if (row === undefined) return null
                // A row that exists but cannot be used is never downgraded to an anonymous pull — that
                // pull is exactly what fails with an opaque `unauthorized` at the daemon.
                if (!row.isActive) {
                    return yield* Effect.fail(
                        new FleetInvalid({
                            reason: `The registry credential for '${row.host}' is disabled, so ${image} would be pulled anonymously. Enable it or remove it.`,
                        })
                    )
                }
                if (row.password.length === 0) {
                    return yield* Effect.fail(
                        new FleetInvalid({
                            reason: `The registry credential for '${row.host}' has no password or token, so ${image} cannot be pulled. Set a new credential.`,
                        })
                    )
                }
                return toRegistryAuthConfig({
                    host: row.host,
                    username: row.username,
                    password: row.password,
                })
            })
        }

        repositories(
            id: string,
            input: {
                q?: string | undefined
                cursor?: string | undefined
                limit?: number | undefined
            }
        ): ReturnType<RegistriesServiceShape['repositories']> {
            return Effect.gen({ self: this }, function* () {
                const store = yield* RegistriesStore
                const row = yield* store.findById(id)
                if (row === null) {
                    return yield* Effect.fail(
                        new FleetNotFound({ reason: `No registry ${id}` })
                    )
                }
                const opened = browseClient(row, this.fetchImpl)
                if (opened.failure !== null) {
                    return yield* Effect.fail(opened.failure)
                }
                const scan = yield* Effect.tryPromise({
                    try: () => opened.client.searchRepositories(input),
                    catch: (cause) => browseFailure(cause),
                })
                if (!scan.supported) {
                    return {
                        registryId: row.id,
                        host: row.host,
                        supported: false as const,
                        reason: scan.reason,
                        repositories: [],
                        nextCursor: null,
                        scanned: scan.scanned,
                        truncated: false as const,
                    }
                }
                return {
                    registryId: row.id,
                    host: row.host,
                    supported: true as const,
                    reason: null,
                    repositories: scan.repositories,
                    nextCursor: scan.nextCursor,
                    scanned: scan.scanned,
                    truncated: scan.truncated,
                }
            })
        }

        tags(
            id: string,
            input: {
                repository: string
                cursor?: string | undefined
                limit?: number | undefined
            }
        ): ReturnType<RegistriesServiceShape['tags']> {
            return Effect.gen({ self: this }, function* () {
                const store = yield* RegistriesStore
                const row = yield* store.findById(id)
                if (row === null) {
                    return yield* Effect.fail(
                        new FleetNotFound({ reason: `No registry ${id}` })
                    )
                }
                const opened = browseClient(row, this.fetchImpl)
                if (opened.failure !== null) {
                    return yield* Effect.fail(opened.failure)
                }
                const result = yield* Effect.tryPromise({
                    try: async () => {
                        const repository = registryRepositoryName(
                            row.host,
                            input.repository
                        )
                        const page = await opened.client.listTags({
                            repository,
                            ...(input.cursor === undefined
                                ? {}
                                : { cursor: input.cursor }),
                            ...(input.limit === undefined
                                ? {}
                                : { limit: input.limit }),
                        })
                        const tags = await resolveTagDetails(
                            opened.client,
                            repository,
                            page.tags
                        )
                        return {
                            registryId: row.id,
                            host: row.host,
                            repository,
                            tags,
                            nextCursor: page.nextCursor,
                        }
                    },
                    catch: (cause) => browseFailure(cause),
                })
                return result
            })
        }

        manifest(
            id: string,
            input: { repository: string; reference: string }
        ): ReturnType<RegistriesServiceShape['manifest']> {
            return Effect.gen({ self: this }, function* () {
                const store = yield* RegistriesStore
                const row = yield* store.findById(id)
                if (row === null) {
                    return yield* Effect.fail(
                        new FleetNotFound({ reason: `No registry ${id}` })
                    )
                }
                const opened = browseClient(row, this.fetchImpl)
                if (opened.failure !== null) {
                    return yield* Effect.fail(opened.failure)
                }
                const result = yield* Effect.tryPromise({
                    try: async () => {
                        const repository = registryRepositoryName(
                            row.host,
                            input.repository
                        )
                        const manifest = await opened.client.resolveManifest(
                            repository,
                            input.reference
                        )
                        return {
                            registryId: row.id,
                            host: row.host,
                            repository,
                            reference: input.reference,
                            ...manifest,
                            image: imageReference(
                                row.host,
                                repository,
                                input.reference
                            ),
                        }
                    },
                    catch: (cause) => browseFailure(cause),
                })
                return result
            })
        }
    }
}

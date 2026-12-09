import { Context, Effect } from 'effect'

import { fromAbortable } from '@n0safe-labs/effect-core'

import { RuntimeInvalid } from '../../../core/runtime.errors'
import {
    EMBEDDED_REGISTRY_INTERNAL_PORT,
    EMBEDDED_REGISTRY_PUBLISHED_PORT,
    embeddedRegistryMeshHost,
    embeddedRegistryPullHost,
} from '../embedded-registry.rules'
import {
    EmbeddedRegistryStore,
    type EmbeddedRegistryCredential,
    type EmbeddedRegistryStoreRequirements,
} from '../repositories/embedded-registry.store'

/**
 * The subset of the OCI distribution API the GC needs.
 *
 * Kept separate from `EmbeddedRegistry` (which manages the Swarm service) so the
 * sweep can be tested with a fake fetch and so a failure to authenticate is a
 * `RuntimeInvalid` with a sentence, not a 401 leaking through the engine.
 */
export type RegistryManifestDocument = {
    readonly mediaType: string | null
    readonly digest: string
    readonly body: Record<string, unknown>
}

export type RegistryClientRequirements =
    EmbeddedRegistryStore | EmbeddedRegistryStoreRequirements

export type RegistryClientShape = {
    readonly catalog: () => Effect.Effect<
        readonly string[],
        RuntimeInvalid,
        RegistryClientRequirements
    >
    readonly tags: (
        repository: string
    ) => Effect.Effect<
        readonly string[],
        RuntimeInvalid,
        RegistryClientRequirements
    >
    readonly manifest: (
        repository: string,
        reference: string
    ) => Effect.Effect<
        RegistryManifestDocument | null,
        RuntimeInvalid,
        RegistryClientRequirements
    >
    readonly blob: (
        repository: string,
        digest: string
    ) => Effect.Effect<
        Record<string, unknown> | null,
        RuntimeInvalid,
        RegistryClientRequirements
    >
    readonly deleteManifest: (
        repository: string,
        digest: string
    ) => Effect.Effect<void, RuntimeInvalid, RegistryClientRequirements>
    readonly deleteBlob: (
        repository: string,
        digest: string
    ) => Effect.Effect<void, RuntimeInvalid, RegistryClientRequirements>
}

const MANIFEST_ACCEPT = [
    'application/vnd.docker.distribution.manifest.v2+json',
    'application/vnd.oci.image.manifest.v1+json',
    'application/vnd.docker.distribution.manifest.list.v2+json',
    'application/vnd.oci.image.index.v1+json',
].join(', ')

/** Keep `/` separators in a repository name; encode each segment, not the whole path. */
function repositoryPath(repository: string): string {
    return repository.split('/').map(encodeURIComponent).join('/')
}

class RegistryClientImpl implements RegistryClientShape {
    constructor(private readonly fetchImpl: typeof fetch = globalThis.fetch) {}

    catalog(): ReturnType<RegistryClientShape['catalog']> {
        return Effect.gen({ self: this }, function* () {
            const response = yield* this.request('/v2/_catalog', {
                allowNotFound: true,
            })
            if (response === null) return []
            const repositories = response.repositories
            return Array.isArray(repositories)
                ? repositories.filter(
                      (entry): entry is string =>
                          typeof entry === 'string' && entry.length > 0
                  )
                : []
        })
    }

    tags(repository: string): ReturnType<RegistryClientShape['tags']> {
        return Effect.gen({ self: this }, function* () {
            const response = yield* this.request(
                `/v2/${repositoryPath(repository)}/tags/list`,
                { allowNotFound: true }
            )
            if (response === null) return []
            const tags = response.tags
            return Array.isArray(tags)
                ? tags.filter(
                      (entry): entry is string =>
                          typeof entry === 'string' && entry.length > 0
                  )
                : []
        })
    }

    manifest(
        repository: string,
        reference: string
    ): ReturnType<RegistryClientShape['manifest']> {
        return Effect.gen({ self: this }, function* () {
            const response = yield* this.fetchResponse(
                `/v2/${repositoryPath(repository)}/manifests/${encodeURIComponent(reference)}`,
                { method: 'GET', headers: { accept: MANIFEST_ACCEPT } },
                true
            )
            if (response === null) return null
            const body = yield* this.readJson(response)
            if (body === null) return null
            const digest =
                response.headers.get('docker-content-digest') ??
                (typeof body.digest === 'string' ? body.digest : null) ??
                reference
            return {
                mediaType:
                    response.headers.get('content-type') ??
                    (typeof body.mediaType === 'string'
                        ? body.mediaType
                        : null),
                digest,
                body,
            }
        })
    }

    blob(
        repository: string,
        digest: string
    ): ReturnType<RegistryClientShape['blob']> {
        return Effect.gen({ self: this }, function* () {
            const response = yield* this.fetchResponse(
                `/v2/${repositoryPath(repository)}/blobs/${digest}`,
                { method: 'GET' },
                true
            )
            if (response === null) return null
            return yield* this.readJson(response)
        })
    }

    deleteManifest(
        repository: string,
        digest: string
    ): ReturnType<RegistryClientShape['deleteManifest']> {
        return Effect.gen({ self: this }, function* () {
            yield* this.fetchResponse(
                `/v2/${repositoryPath(repository)}/manifests/${digest}`,
                { method: 'DELETE' },
                true
            )
        })
    }

    deleteBlob(
        repository: string,
        digest: string
    ): ReturnType<RegistryClientShape['deleteBlob']> {
        return Effect.gen({ self: this }, function* () {
            yield* this.fetchResponse(
                `/v2/${repositoryPath(repository)}/blobs/${digest}`,
                { method: 'DELETE' },
                true
            )
        })
    }

    private baseUrl(): string {
        return `http://${embeddedRegistryMeshHost(
            EMBEDDED_REGISTRY_INTERNAL_PORT
        )}`
    }

    private credential(): Effect.Effect<
        EmbeddedRegistryCredential,
        RuntimeInvalid,
        RegistryClientRequirements
    > {
        return Effect.gen(function* () {
            const store = yield* EmbeddedRegistryStore
            const credential = yield* store.findByHost(
                embeddedRegistryPullHost(EMBEDDED_REGISTRY_PUBLISHED_PORT)
            )
            if (!credential?.isActive) {
                return yield* new RuntimeInvalid({
                    reason: 'The embedded registry is not configured or disabled.',
                })
            }
            return credential
        })
    }

    private authorization(credential: EmbeddedRegistryCredential): string {
        return `Basic ${Buffer.from(
            `${credential.username}:${credential.password}`
        ).toString('base64')}`
    }

    private request(
        path: string,
        options: { readonly allowNotFound?: boolean } = {}
    ): Effect.Effect<
        Record<string, unknown> | null,
        RuntimeInvalid,
        RegistryClientRequirements
    > {
        return Effect.gen({ self: this }, function* () {
            const response = yield* this.fetchResponse(
                path,
                { method: 'GET' },
                options.allowNotFound === true
            )
            if (response === null) return null
            return yield* this.readJson(response)
        })
    }

    private fetchResponse(
        path: string,
        init: RequestInit,
        allowNotFound: boolean
    ): Effect.Effect<
        Response | null,
        RuntimeInvalid,
        RegistryClientRequirements
    > {
        return Effect.gen({ self: this }, function* () {
            const credential = yield* this.credential()
            const headers = new Headers(init.headers)
            headers.set('authorization', this.authorization(credential))
            const response = yield* fromAbortable(
                (signal) =>
                    this.fetchImpl(`${this.baseUrl()}${path}`, {
                        ...init,
                        headers,
                        signal: AbortSignal.any([
                            signal,
                            AbortSignal.timeout(10_000),
                        ]),
                    }),
                () =>
                    new RuntimeInvalid({
                        reason: 'The embedded registry did not answer the garbage-collection request.',
                    })
            )
            if (response.status === 404 && allowNotFound) return null
            if (!response.ok) {
                return yield* new RuntimeInvalid({
                    reason:
                        `The embedded registry answered ${String(response.status)} ` +
                        `for ${path}.`,
                })
            }
            return response
        })
    }

    private readJson(
        response: Response
    ): Effect.Effect<Record<string, unknown> | null, RuntimeInvalid> {
        return fromAbortable(
            async (signal) => {
                signal.throwIfAborted()
                const text = await response.text()
                signal.throwIfAborted()
                if (text.trim().length === 0) return null
                const parsed: unknown = JSON.parse(text)
                return typeof parsed === 'object' && parsed !== null
                    ? (parsed as Record<string, unknown>)
                    : null
            },
            () =>
                new RuntimeInvalid({
                    reason: 'The embedded registry returned a body that is not JSON.',
                })
        )
    }
}

export class RegistryClient extends Context.Service<
    RegistryClient,
    RegistryClientShape
>()('runtime/RegistryClient') {
    static readonly live = RegistryClientImpl
}

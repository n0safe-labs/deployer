import { Context, Duration, Effect, Schedule } from 'effect'
import z from 'zod/v4'

import {
    dockerodeImageSummarySchema,
    type DockerodeImageSummary,
} from '@deployer/contracts-entities'

import { engineMessage } from '../../errors/classify'
import {
    DockerInvalid,
    DockerUnavailable,
    type DockerError,
} from '../../errors/errors'
import { engineCall } from '../call'

import { followProgress } from './progress'

import type Docker from 'dockerode'

export type ImagePullPolicy = 'IfNotPresent' | 'Always' | 'Never'

/** What a prune actually freed, as the engine reported it. */
export type ImagePruneResult = {
    readonly reclaimedBytes: number
    /** Tags or image ids removed; the engine reports one entry per untag/delete. */
    readonly deleted: string[]
}

export type PullOptions = {
    readonly registryAuth?: Docker.AuthConfig
    /** Attempts before giving up. Default 3. */
    readonly retries?: number
    /** Wait before the second attempt; doubles each time. Default 2000. */
    readonly backoffMs?: number
    /** Receives each human-readable progress line the engine reports. */
    readonly onProgressLine?: (line: string) => void
}

export type PushOptions = {
    readonly registryAuth?: Docker.AuthConfig
    /** Receives each human-readable progress line the engine reports. */
    readonly onProgressLine?: (line: string) => void
    readonly signal?: AbortSignal
}

/** What a push left behind: the immutable reference a node must pull, and the bare digest. */
export type PushedImage = {
    readonly image: string
    readonly digest: string
}

/**
 * The digest that pins an image already on this engine: its repo digest when the image was
 * pulled or pushed (that is the manifest digest a registry also answers to), else the local
 * image id — which still names exactly these bytes, so a single-node build is pinned too.
 */
export function imageDigestOf(
    info: Pick<Docker.ImageInspectInfo, 'Id' | 'RepoDigests'>
): string {
    const repoDigest = info.RepoDigests[0]
    return repoDigest === undefined
        ? info.Id
        : repoDigest.slice(repoDigest.indexOf('@') + 1)
}

/**
 * The digest an image REFERENCE already pins (`repo@sha256:…`, or a bare image id): null for a
 * mutable tag, where only the registry can say which digest the tag resolves to.
 */
export function imageDigestFromReference(image: string): string | null {
    const at = image.lastIndexOf('@')
    if (at !== -1) {
        const digest = image.slice(at + 1)
        return /^sha256:[0-9a-f]{64}$/i.test(digest) ? digest : null
    }
    return /^sha256:[0-9a-f]{64}$/i.test(image) ? image : null
}

/** `repo:tag` split in one place: the last `:` AFTER the last `/` is a tag, never a registry port. */
export function splitImageReference(image: string): {
    repository: string
    tag: string
} {
    const slash = image.lastIndexOf('/')
    const colon = image.lastIndexOf(':')
    return colon > slash
        ? { repository: image.slice(0, colon), tag: image.slice(colon + 1) }
        : { repository: image, tag: 'latest' }
}

export type ImagesShape = {
    /** True when the image is present locally. */
    readonly exists: (image: string) => Effect.Effect<boolean>
    /** Removes an image, forced. One that is already gone counts as removed. */
    readonly remove: (imageTag: string) => Effect.Effect<void, DockerError>
    /** The image as the engine describes it, or `DockerNotFound`. */
    readonly inspect: (
        image: string
    ) => Effect.Effect<Docker.ImageInspectInfo, DockerError>
    /** Top-level images on this engine (`GET /images/json`). */
    readonly list: () => Effect.Effect<DockerodeImageSummary[], DockerError>
    /** Pulls `image`, retrying with exponential backoff. */
    readonly pull: (
        image: string,
        options?: PullOptions
    ) => Effect.Effect<void, DockerError>
    /**
     * Prunes unused images. `all` also removes images no container references (not only dangling
     * ones). Returns what the engine freed, so the caller reports the real number.
     */
    readonly prune: (options?: {
        readonly all?: boolean
    }) => Effect.Effect<ImagePruneResult, DockerError>
    /** Makes `image` present locally as `policy` allows: nothing when it is there, a pull when it is not. */
    readonly ensurePresent: (
        image: string,
        policy: ImagePullPolicy,
        registryAuth?: Docker.AuthConfig
    ) => Effect.Effect<void, DockerError>
    /** Tags `image` as `repository:tag` locally. Layers are shared, nothing is copied. */
    readonly tag: (
        image: string,
        target: { repository: string; tag: string }
    ) => Effect.Effect<void, DockerError>
    /**
     * Pushes `image` to its registry and returns the digest-pinned reference
     * (`repo@sha256:…`). Nodes pull THAT, so what runs is byte-identical to what
     * was built and pushed — a tag is mutable, a digest is not.
     */
    readonly push: (
        image: string,
        options?: PushOptions
    ) => Effect.Effect<PushedImage, DockerError>
}

/**
 * The one implementation of `ImagesShape`.
 *
 * Declared at module scope rather than as a class expression on the service: declaration emit
 * cannot describe the private members of an anonymous exported class (TS4094).
 */
class ImagesImpl implements ImagesShape {
    constructor(private readonly client: Docker) {}

    private pullOnce(image: string, options: PullOptions) {
        const client = this.client
        return engineCall(`pull image ${image}`, async (signal) => {
            const stream = await client.pull(image, {
                ...(options.registryAuth
                    ? { authconfig: options.registryAuth }
                    : {}),
                abortSignal: signal,
            })
            await followProgress(client, stream, options.onProgressLine)
        })
    }

    pull(
        image: string,
        options: PullOptions = {}
    ): Effect.Effect<void, DockerError> {
        const pullOnce = (i: string, o: PullOptions) => this.pullOnce(i, o)
        return Effect.fn('DockerImages.pull')(function* () {
            const retries = Math.max(1, options.retries ?? 3)
            const backoffMs = options.backoffMs ?? 2000
            let attempt = 0

            yield* Effect.suspend(() => {
                attempt += 1
                return pullOnce(image, options)
            }).pipe(
                Effect.tapError((failure) =>
                    Effect.logWarning(
                        `Pull attempt ${String(attempt)} failed for ${image}: ${engineMessage(failure)}`
                    )
                ),
                // `Schedule.exponential` owns the backoff; `times` bounds the
                // retries after the first attempt.
                Effect.retry({
                    schedule: Schedule.exponential(Duration.millis(backoffMs)),
                    times: retries - 1,
                }),
                Effect.tap(() =>
                    Effect.logInfo(
                        `Pulled ${image} on attempt ${String(attempt)}`
                    )
                ),
                Effect.mapError(
                    (failure) =>
                        new DockerUnavailable({
                            reason: `Failed to pull image ${image}: ${engineMessage(failure)}`,
                            cause: failure,
                        })
                )
            )
        })()
    }

    ensurePresent(
        image: string,
        policy: ImagePullPolicy,
        registryAuth?: Docker.AuthConfig
    ): Effect.Effect<void, DockerError> {
        const client = this.client
        const pull = (i: string, o: PullOptions) => this.pull(i, o)
        return Effect.fn('DockerImages.ensurePresent')(function* () {
            if (policy !== 'Always') {
                const present = yield* engineCall(
                    `inspect image ${image}`,
                    () => client.getImage(image).inspect()
                ).pipe(
                    Effect.as(true),
                    Effect.catch(() => Effect.succeed(false))
                )
                if (present) return
                if (policy === 'Never') {
                    return yield* Effect.fail(
                        new DockerInvalid({
                            reason: `Image ${image} not present locally and imagePullPolicy is 'Never'`,
                        })
                    )
                }
            }
            yield* pull(image, { registryAuth })
        })()
    }

    remove(imageTag: string): Effect.Effect<void, DockerError> {
        const client = this.client
        return Effect.fn('DockerImages.remove')(function* () {
            yield* engineCall(
                `remove image ${imageTag}`,
                () => client.getImage(imageTag).remove({ force: true }),
                `image '${imageTag}'`
            ).pipe(Effect.catchTag('DockerNotFound', () => Effect.void))
            yield* Effect.logInfo(`Removed image ${imageTag}`)
        })()
    }

    prune(
        options: { readonly all?: boolean } = {}
    ): Effect.Effect<ImagePruneResult, DockerError> {
        const client = this.client
        return Effect.fn('DockerImages.prune')(function* () {
            // The engine omits the unused key of each entry (`Untagged` or `Deleted`), which the
            // dockerode types mark as always present; model what the daemon actually sends.
            const result: {
                ImagesDeleted?: { Untagged?: string; Deleted?: string }[]
                SpaceReclaimed?: number
            } = yield* engineCall('prune images', () =>
                client.pruneImages(
                    options.all === true
                        ? { filters: { dangling: ['false'] } }
                        : {}
                )
            )
            const deleted = (result.ImagesDeleted ?? [])
                .flatMap((entry) => [entry.Untagged, entry.Deleted])
                .filter(
                    (value): value is string =>
                        value !== undefined && value.length > 0
                )
            const reclaimedBytes = result.SpaceReclaimed ?? 0
            yield* Effect.logInfo(
                `Pruned images: reclaimed ${String(reclaimedBytes)} bytes`
            )
            return { reclaimedBytes, deleted }
        })()
    }

    list(): Effect.Effect<
        z.infer<typeof dockerodeImageSummarySchema>[],
        DockerError
    > {
        const client = this.client
        return Effect.fn('DockerImages.list')(function* () {
            return yield* engineCall('list engine images', async () =>
                z
                    .array(dockerodeImageSummarySchema)
                    .parse(await client.listImages({ all: false }))
            )
        })()
    }

    exists(image: string): Effect.Effect<boolean> {
        const client = this.client
        return engineCall(`inspect image ${image}`, () =>
            client.getImage(image).inspect()
        ).pipe(
            Effect.as(true),
            Effect.catch(() => Effect.succeed(false))
        )
    }

    tag(
        image: string,
        target: { repository: string; tag: string }
    ): Effect.Effect<void, DockerError> {
        const client = this.client
        return Effect.fn('DockerImages.tag')(function* () {
            yield* engineCall(
                `tag image ${image} as ${target.repository}:${target.tag}`,
                () =>
                    client
                        .getImage(image)
                        .tag({ repo: target.repository, tag: target.tag }),
                `image '${image}'`
            )
        })()
    }

    push(
        image: string,
        options: PushOptions = {}
    ): Effect.Effect<PushedImage, DockerError> {
        const client = this.client
        const inspect = (name: string) => this.inspect(name)
        return Effect.fn('DockerImages.push')(function* () {
            yield* Effect.logInfo(`Pushing image ${image}`)
            yield* engineCall(
                `push image ${image}`,
                async (signal) => {
                    const stream = await client.getImage(image).push(
                        {
                            ...(options.registryAuth
                                ? { authconfig: options.registryAuth }
                                : {}),
                            abortSignal: options.signal ?? signal,
                        },
                        undefined
                    )
                    await followProgress(client, stream, options.onProgressLine)
                },
                `image '${image}'`
            )
            const info = yield* inspect(image)
            const { repository } = splitImageReference(image)
            const repoDigest = info.RepoDigests.find(
                (digest) =>
                    digest.startsWith(`${repository}@sha256:`) ||
                    digest.startsWith(
                        `${repository.replace(/^docker\.io\//, '')}@sha256:`
                    )
            )
            if (repoDigest === undefined) {
                return yield* Effect.fail(
                    new DockerUnavailable({
                        reason: `Push of ${image} succeeded but the engine reported no repo digest for ${repository}; a node could not pull it by digest`,
                    })
                )
            }
            const digest = repoDigest.slice(repoDigest.indexOf('@') + 1)
            yield* Effect.logInfo(`Pushed ${image} → ${repoDigest}`)
            return { image: repoDigest, digest }
        })()
    }

    inspect(
        image: string
    ): Effect.Effect<Docker.ImageInspectInfo, DockerError> {
        const client = this.client
        return engineCall(
            `inspect image ${image}`,
            () => client.getImage(image).inspect(),
            `image '${image}'`
        )
    }
}

/** Engine images, as an Effect service. */
export class Images extends Context.Service<Images, ImagesShape>()(
    'docker/Images'
) {
    /** The implementation: it owns every member body and takes the engine client. */
    static readonly live = ImagesImpl
}

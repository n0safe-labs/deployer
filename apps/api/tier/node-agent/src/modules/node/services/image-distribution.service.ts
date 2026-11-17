import { Buffer } from 'node:buffer'

import { Context, Effect } from 'effect'

import {
    meshImageBlobSchema,
    meshImagesHaveSchema,
    type MeshImagesHave,
} from '@deployer/node-agent-contracts'

import {
    ImageDigestInvalid,
    ImageDigestMismatch,
    ImageStoreUnavailable,
    ImageUnavailable,
} from '../image-distribution.errors'

import { ImageBlobStore } from './image-blob-store.service'

import { AgentLinkFactory } from '../../mesh/services/agent-link-factory.service'
import { NodeAgents } from '../../mesh/services/node-agents.service'
import { GossipSettings } from '../../mesh/services/roster-gossip.service'

const HAVE_PATH = ['images', 'have']
const BLOB_PATH = ['images', 'blob']

export type ImageDistributionShape = {
    /** The digests this node can serve. */
    readonly have: () => Effect.Effect<
        MeshImagesHave,
        ImageStoreUnavailable,
        ImageBlobStore
    >
    /** Store a blob the local runner built. Refuses bytes that do not hash to the digest. */
    readonly store: (
        digest: string,
        data: Uint8Array
    ) => Effect.Effect<
        { readonly digest: string; readonly size: number; readonly stored: boolean },
        ImageDigestInvalid | ImageDigestMismatch | ImageStoreUnavailable,
        ImageBlobStore
    >
    /**
     * Make a digest present locally, from the first reachable peer that has it. Bytes are hashed on arrival, so a
     * peer that serves a different image under the digest is refused and the next peer is tried.
     */
    readonly acquire: (digest: string) => Effect.Effect<
        { readonly digest: string; readonly source: string },
        | ImageUnavailable
        | ImageDigestInvalid
        | ImageDigestMismatch
        | ImageStoreUnavailable,
        | ImageBlobStore
        | NodeAgents
        | GossipSettings
        | AgentLinkFactory
    >
}

/**
 * Registry-less image distribution (NET-079), on the agent's digest-addressed store and the mesh peer door.
 *
 * There is no name to resolve and no registry to trust: the digest is the address and the integrity check. A node
 * that needs an image asks its peers what they `have`, pulls a blob from one, verifies the bytes against the digest
 * before storing them, and only then is the image present for the engine to load. A peer that is down or serves a
 * corrupt blob costs one attempt, not the acquisition.
 */
export class ImageDistribution extends Context.Service<
    ImageDistribution,
    ImageDistributionShape
>()('node-agent/ImageDistribution') {
    static readonly live = class ImageDistributionImpl implements ImageDistributionShape {
        have(): ReturnType<ImageDistributionShape['have']> {
            return Effect.gen(function* () {
                const store = yield* ImageBlobStore
                return { digests: [...(yield* store.list())] }
            })
        }

        store(
            digest: string,
            data: Uint8Array
        ): ReturnType<ImageDistributionShape['store']> {
            return Effect.gen(function* () {
                const blobs = yield* ImageBlobStore
                return yield* blobs.put(digest, data)
            })
        }

        acquire(
            digest: string
        ): ReturnType<ImageDistributionShape['acquire']> {
            return Effect.gen(function* () {
                const blobs = yield* ImageBlobStore
                const agents = yield* NodeAgents
                const settings = yield* GossipSettings

                if (yield* blobs.has(digest))
                    return { digest, source: 'local' }

                // Deterministic order: no metrics are trusted enough to prefer one peer over another yet.
                const peers = [...(yield* agents.known())].sort((a, b) =>
                    a.nodeId.localeCompare(b.nodeId)
                )
                for (const peer of peers) {
                    const fetched = yield* agents
                        .linkTo(peer.nodeId)
                        .pipe(
                            Effect.flatMap((link) =>
                                Effect.tryPromise(() =>
                                    link.call(HAVE_PATH, {}, { context: {} })
                                )
                            ),
                            Effect.timeout(settings.callTimeoutMs),
                            Effect.map((answer) => meshImagesHaveSchema.safeParse(answer)),
                            Effect.flatMap((parsed) =>
                                !parsed.success ||
                                !parsed.data.digests.includes(digest)
                                    ? Effect.succeed(null)
                                    : agents
                                          .linkTo(peer.nodeId)
                                          .pipe(
                                              Effect.flatMap((link) =>
                                                  Effect.tryPromise(() =>
                                                      link.call(
                                                          BLOB_PATH,
                                                          { digest },
                                                          { context: {} }
                                                      )
                                                  )
                                              ),
                                              Effect.timeout(
                                                  settings.callTimeoutMs
                                              ),
                                              Effect.map((answer) =>
                                                  meshImageBlobSchema.safeParse(
                                                      answer
                                                  )
                                              )
                                          )
                            ),
                            Effect.catch(() => Effect.succeed(null))
                        )
                    if (fetched === null || !fetched.success) continue
                    const stored = yield* blobs
                        .put(
                            digest,
                            new Uint8Array(
                                Buffer.from(fetched.data.data, 'base64')
                            )
                        )
                        .pipe(
                            // A corrupt or oversized answer is that peer's fault: try the next one.
                            Effect.catchTags({
                                ImageDigestInvalid: () => Effect.succeed(null),
                                ImageDigestMismatch: () => Effect.succeed(null),
                                ImageStoreUnavailable: () =>
                                    Effect.succeed(null),
                            })
                        )
                    if (stored !== null)
                        return { digest, source: peer.nodeId }
                }
                return yield* new ImageUnavailable({ digest })
            })
        }
    }
}

import { Buffer } from 'node:buffer'

import { Controller, UseInterceptors } from '@nestjs/common'
import { ImplementInterceptor } from '@orpc/nest'
import { Effect } from 'effect'

import { accessDelegated, procedure } from '@deployer/nest-effect'
import { declareProcedures, MeshController } from '@deployer/mesh-router'
import { nodeAgentContract } from '@deployer/node-agent-contracts'

import { serveMeshPeer } from '../../../core/orpc/serve'
import { ImageBlobNotFound } from '../../node/image-distribution.errors'
import { ImageBlobStore } from '../../node/services/image-blob-store.service'
import { ImageDistribution } from '../../node/services/image-distribution.service'

const images = nodeAgentContract.images

/**
 * The images this node holds, and the blobs themselves, served to peers over the peer door (NET-079).
 *
 * A peer asks by digest, which is the address AND the integrity check: `blob` returns the bytes and the receiver
 * hashes them again before storing. Writing a blob is not here — it is `node.putImage` on the admin door, because
 * only this node's own runner builds images for this node.
 */
const PEER_REASON =
    'peer websocket validates the swarm credential at upgrade before this handler; mesh peer guard serves it'

@Controller()
export class ImagesController extends MeshController {
    static readonly procedures = declareProcedures({
        have: { door: 'peer', group: 'images', contract: images.have },
        blob: { door: 'peer', group: 'images', contract: images.blob },
    })

    /** What this node can serve. */
    @UseInterceptors(ImplementInterceptor)
    have() {
        return procedure(images.have)
            .use(accessDelegated(PEER_REASON))
            .effect(function* ({ context }) {
                return yield* serveMeshPeer(context)(
                    Effect.gen(function* () {
                        const distribution = yield* ImageDistribution
                        return yield* distribution.have()
                    })
                )
            })
    }

    /** One blob by digest. */
    @UseInterceptors(ImplementInterceptor)
    blob() {
        return procedure(images.blob)
            .use(accessDelegated(PEER_REASON))
            .effect(function* ({ input, context }) {
                return yield* serveMeshPeer(context)(
                    Effect.gen(function* () {
                        const blobs = yield* ImageBlobStore
                        const blob = yield* blobs.get(input.digest)
                        if (blob === null)
                            return yield* new ImageBlobNotFound({
                                digest: input.digest,
                            })
                        return {
                            digest: blob.digest,
                            data: Buffer.from(blob.data).toString('base64'),
                        }
                    })
                )
            })
    }
}

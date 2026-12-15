import { Buffer } from 'node:buffer'

import { Controller } from '@nestjs/common'
import { Effect } from 'effect'

import { declareProcedures, MeshController } from '@deployer/mesh-router'
import { procedure } from '@deployer/nest-effect'
import { nodeAgentContract } from '@deployer/node-agent-contracts'

import { requireNodeDoor } from '../../core/orpc/node-door.guard'
import { serveMeshPeer } from '../../core/orpc/serve'
import { WireguardTick } from '../../network/wireguard-tick/wireguard-tick.service'
import { recordAudit } from '../mesh/services/audit-record'
import { NodeIdentity } from '../mesh/services/node-identity.service'

import { ImageDistribution } from './services/image-distribution.service'
import { NodeLabels } from './services/node-labels/node-labels.service'
import { NodeSettings } from './services/node-settings/node-settings.service'
import { NodeState } from './services/node-state/node-state.service'
import { NodeStatus } from './services/node-status/node-status.service'
import { SealedSecrets } from './services/sealed-secrets.service'

const node = nodeAgentContract.node

/**
 * The node door: this node's own record and its mesh, for the services of this node.
 *
 * A controller without the controller's HTTP surface — a method per procedure, `procedure(contract).effect(...)` and the
 * shared Effect context — and a `static procedures` map saying which method serves which node contract procedure. The
 * transport module's resolver builds the node router from that map (the requirement gate audits the methods because they
 * are controllers), and the guard is the second lock: the socket marks its context `nodeDoor`.
 */
@Controller()
export class NodeDoorController extends MeshController {
    static readonly procedures = declareProcedures({
        state: {
            door: 'node',
            group: 'node',
            key: 'state',
            contract: node.state,
        },
        statePublic: {
            door: 'node',
            group: 'node',
            key: 'statePublic',
            contract: node.statePublic,
        },
        configure: {
            door: 'node',
            group: 'node',
            key: 'configure',
            contract: node.configure,
        },
        status: {
            door: 'node',
            group: 'node',
            key: 'status',
            contract: node.status,
        },
        settings: {
            door: 'node',
            group: 'node',
            key: 'settings',
            contract: node.settings,
        },
        labels: {
            door: 'node',
            group: 'node',
            key: 'labels',
            contract: node.labels,
        },
        sealedSecret: {
            door: 'node',
            group: 'node',
            key: 'sealedSecret',
            contract: node.sealedSecret,
        },
        revokeSealedSecret: {
            door: 'node',
            group: 'node',
            key: 'revokeSealedSecret',
            contract: node.revokeSealedSecret,
        },
        putImage: {
            door: 'node',
            group: 'node',
            key: 'putImage',
            contract: node.putImage,
        },
        pullImage: {
            door: 'node',
            group: 'node',
            key: 'pullImage',
            contract: node.pullImage,
        },
        retryOverlayAdmission: {
            door: 'node',
            group: 'node',
            key: 'retryOverlayAdmission',
            contract: node.retryOverlayAdmission,
        },
    })

    state() {
        return procedure(node.state).effect(function* ({ context }) {
            return yield* serveMeshPeer(context)(
                Effect.gen(function* () {
                    yield* requireNodeDoor(context)
                    const service = yield* NodeState
                    return yield* service.state()
                })
            )
        })
    }

    statePublic() {
        return procedure(node.statePublic).effect(function* ({ context }) {
            return yield* serveMeshPeer(context)(
                Effect.gen(function* () {
                    yield* requireNodeDoor(context)
                    const service = yield* NodeState
                    return yield* service.statePublic()
                })
            )
        })
    }

    configure() {
        return procedure(node.configure).effect(function* ({ input, context }) {
            return yield* serveMeshPeer(context)(
                Effect.gen(function* () {
                    yield* requireNodeDoor(context)
                    const service = yield* NodeState
                    const state = yield* service.configure(input)
                    // F-15: the write that creates or changes this node's record is an audit entry like a membership
                    // change. The payload is the patch's KEY SET, never its values: `databaseUrl` is a credential.
                    yield* recordAudit({
                        kind: 'node.configure',
                        subject: (yield* NodeIdentity).nodeId,
                        payload: Object.keys(input).sort().join(','),
                    })
                    return state
                })
            )
        })
    }

    status() {
        return procedure(node.status).effect(function* ({ context }) {
            return yield* serveMeshPeer(context)(
                Effect.gen(function* () {
                    yield* requireNodeDoor(context)
                    const service = yield* NodeStatus
                    return yield* service.status()
                })
            )
        })
    }

    settings() {
        return procedure(node.settings).effect(function* ({ context }) {
            return yield* serveMeshPeer(context)(
                Effect.gen(function* () {
                    yield* requireNodeDoor(context)
                    const service = yield* NodeSettings
                    return yield* service.all()
                })
            )
        })
    }

    labels() {
        return procedure(node.labels).effect(function* ({ input, context }) {
            return yield* serveMeshPeer(context)(
                Effect.gen(function* () {
                    yield* requireNodeDoor(context)
                    const service = yield* NodeLabels
                    return yield* service.merge(input.labels)
                })
            )
        })
    }

    /** The sealed secret as this node can read it (NET-077). Admin door only: the value never rides the peer door. */
    sealedSecret() {
        return procedure(node.sealedSecret).effect(function* ({
            input,
            context,
        }) {
            return yield* serveMeshPeer(context)(
                Effect.gen(function* () {
                    yield* requireNodeDoor(context)
                    const sealed = yield* SealedSecrets
                    return yield* sealed.get(input.id)
                })
            )
        })
    }

    /** Drops one node's entitlement by re-sealing the secret without it. Admin door only. */
    revokeSealedSecret() {
        return procedure(node.revokeSealedSecret).effect(function* ({
            input,
            context,
        }) {
            return yield* serveMeshPeer(context)(
                Effect.gen(function* () {
                    yield* requireNodeDoor(context)
                    const sealed = yield* SealedSecrets
                    return yield* sealed.revoke(input.id, input.revokedNodeId)
                })
            )
        })
    }

    /** Stores an image blob the local runner built, after hashing it (NET-079). Admin door only. */
    putImage() {
        return procedure(node.putImage).effect(function* ({ input, context }) {
            return yield* serveMeshPeer(context)(
                Effect.gen(function* () {
                    yield* requireNodeDoor(context)
                    const distribution = yield* ImageDistribution
                    return yield* distribution.store(
                        input.digest,
                        new Uint8Array(Buffer.from(input.data, 'base64'))
                    )
                })
            )
        })
    }

    /** Fetches an image digest from a peer, verifying it before storing (NET-079). Admin door only. */
    pullImage() {
        return procedure(node.pullImage).effect(function* ({ input, context }) {
            return yield* serveMeshPeer(context)(
                Effect.gen(function* () {
                    yield* requireNodeDoor(context)
                    const distribution = yield* ImageDistribution
                    return yield* distribution.acquire(input.digest)
                })
            )
        })
    }

    /** Re-settles the overlay address from the next salt after an address collision (NET-059). Admin door only. */
    retryOverlayAdmission() {
        return procedure(node.retryOverlayAdmission).effect(function* ({
            context,
        }) {
            return yield* serveMeshPeer(context)(
                Effect.gen(function* () {
                    yield* requireNodeDoor(context)
                    const tick = yield* WireguardTick
                    return yield* tick.retryAdmission()
                })
            )
        })
    }
}

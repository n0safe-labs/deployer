import { Controller } from '@nestjs/common'
import { Effect } from 'effect'

import { procedure } from '@deployer/nest-effect'
import { declareProcedures, MeshController } from '@deployer/nest-mesh'
import { nodeAgentContract } from '@deployer/node-agent-contracts'

import { requireNodeDoor } from '../../../core/orpc/node-door.guard'
import { serveMeshPeer } from '../../../core/orpc/serve'
import { AgentStore } from '../../../local/agent-store'
import { ROTATION_GRACE_MS } from '../../../local/swarm-credential'
import {
    OVERLAY_SELF_SECRET,
    RELAY_FRESH_LINKS_SECRET,
    parseFreshLinks,
    parseOverlaySelf,
} from '../../../network/overlay'
import { NodeLabels } from '../../node/services/node-labels.service'
import { NodeState } from '../../node/services/node-state.service'
import { MeshNotAuthorized, MeshQuorumNotReached } from '../mesh.errors'
import { isSecretSettingKey } from '../rules/roster-settings'
import { CredentialRotation } from '../services/credential-rotation.service'
import { FleetSecrets } from '../services/fleet-secrets.service'
import { JoinTokens } from '../services/join-tokens.service'
import { NodeAgents } from '../services/node-agents.service'
import { NodeIdentity } from '../services/node-identity.service'
import { PlatformSecretOps } from '../services/platform-secret-ops.service'
import { RosterAuthority } from '../services/roster-authority.service'
import { AdvertisedAddress, RosterGossip } from '../services/roster-gossip.service'
import { RosterQuorum } from '../services/roster-quorum.service'

const roster = nodeAgentContract.roster

/** How far a clock may drift between the originator of a rotation and its adopter. */
const EPOCH_WINDOW_MS = 5 * 60 * 1_000
/** The shortest grace a rotation may grant: a peer that reads `validUntil` a moment late still gets through. */
const MIN_GRACE_MS = 1_000

/** A rotation's window, clamped to what this node will accept: a peer's payload never decides how long a secret lives. */
const clampRotation = (
    input: { readonly validUntil?: number; readonly epoch?: number },
    now: number
) => ({
    // A past or absent window would lock the peer out of its own swarm: both become the full grace. That is inside
    // `[now + MIN_GRACE_MS, now + ROTATION_GRACE_MS]`, and so is a window that survives the clamp below.
    validUntil:
        input.validUntil === undefined || input.validUntil <= now
            ? now + ROTATION_GRACE_MS
            : Math.min(
                  Math.max(input.validUntil, now + MIN_GRACE_MS),
                  now + ROTATION_GRACE_MS
              ),
    // A clock skewed by more than this is not this node's swarm: it adopts the rotation at its own time instead.
    epoch: Math.min(
        Math.max(input.epoch ?? now, now - EPOCH_WINDOW_MS),
        now + EPOCH_WINDOW_MS
    ),
})

/** The gossip between agents: a peer says what it knows and is answered with what this agent knows. */
@Controller()
export class RosterController extends MeshController {
    static readonly procedures = declareProcedures({
        exchange: { door: 'peer', group: 'roster', contract: roster.exchange },
        join: { door: 'peer', group: 'roster', contract: roster.join },
        check: { door: 'peer', group: 'roster', contract: roster.check },
        cosign: { door: 'peer', group: 'roster', contract: roster.cosign },
        token: { door: 'peer', group: 'roster', contract: roster.token },
        revoke: { door: 'peer', group: 'roster', contract: roster.revoke },
        rotate: { door: 'peer', group: 'roster', contract: roster.rotate },
        credential: {
            door: 'peer',
            group: 'roster',
            contract: roster.credential,
        },
        setting: { door: 'peer', group: 'roster', contract: roster.setting },
        view: { door: 'peer', group: 'roster', contract: roster.view },
        secrets: { door: 'peer', group: 'roster', contract: roster.secrets },
        platformSecret: {
            door: 'peer',
            group: 'roster',
            contract: roster.platformSecret,
        },
        retirePlatformSecret: {
            door: 'peer',
            group: 'roster',
            contract: roster.retirePlatformSecret,
        },
        rotatePlatformSecretOnNode: {
            door: 'node',
            group: 'node',
            key: 'rotatePlatformSecret',
            contract: nodeAgentContract.node.rotatePlatformSecret,
        },
        retirePlatformSecretOnNode: {
            door: 'node',
            group: 'node',
            key: 'retirePlatformSecret',
            contract: nodeAgentContract.node.retirePlatformSecret,
        },
        fleetSecrets: {
            door: 'node',
            group: 'node',
            key: 'fleetSecrets',
            contract: nodeAgentContract.node.fleetSecrets,
        },
        block: { door: 'peer', group: 'roster', contract: roster.block },
        unblock: { door: 'peer', group: 'roster', contract: roster.unblock },
    })

    /** What this node holds, by fingerprint: how a peer agent assembles the fleet's picture. */
    secrets() {
        return procedure(roster.secrets).effect(function* ({ context }) {
            return yield* serveMeshPeer(context)(
                Effect.gen(function* () {
                    const state = yield* NodeState
                    return yield* state.secrets()
                })
            )
        })
    }

    /** The platform secret ring this node holds, for a peer on an older generation. Values: peer door only, behind the credential. */
    platformSecret() {
        return procedure(roster.platformSecret).effect(function* ({ context }) {
            return yield* serveMeshPeer(context)(
                Effect.gen(function* () {
                    const state = yield* NodeState
                    const { config } = yield* state.state()
                    const value = config?.platformSecret
                    return {
                        ring:
                            config === null ||
                            value === null ||
                            value === undefined
                                ? null
                                : {
                                      generation:
                                          config.platformSecretGeneration,
                                      value,
                                      previous: config.platformSecretPrevious,
                                  },
                    }
                })
            )
        })
    }

    /** Stops accepting an earlier generation here: how a retirement ordered on another node reaches this one. Peer door. */
    retirePlatformSecret() {
        return procedure(roster.retirePlatformSecret).effect(function* ({
            input,
            context,
        }) {
            return yield* serveMeshPeer(context)(
                Effect.gen(function* () {
                    const state = yield* NodeState
                    return yield* state.retirePlatformSecret(input.generation)
                })
            )
        })
    }

    /** Makes a new generation current on this node; the others take it in from here. Node door only. */
    rotatePlatformSecretOnNode() {
        return procedure(nodeAgentContract.node.rotatePlatformSecret).effect(
            function* ({ context }) {
                return yield* serveMeshPeer(context)(
                    Effect.gen(function* () {
                        yield* requireNodeDoor(context)
                        const state = yield* NodeState
                        return yield* state.rotatePlatformSecret()
                    })
                )
            }
        )
    }

    /** Retires an earlier generation on every reachable node, once they have all taken in the current one. Node door only. */
    retirePlatformSecretOnNode() {
        return procedure(nodeAgentContract.node.retirePlatformSecret).effect(
            function* ({ input, context }) {
                return yield* serveMeshPeer(context)(
                    Effect.gen(function* () {
                        yield* requireNodeDoor(context)
                        const ops = yield* PlatformSecretOps
                        return yield* ops.retire(input.generation)
                    })
                )
            }
        )
    }

    /** The fleet's secrets and who is behind: the node door only, because it is this node's own services that ask. */
    fleetSecrets() {
        return procedure(nodeAgentContract.node.fleetSecrets).effect(
            function* ({ context }) {
                return yield* serveMeshPeer(context)(
                    Effect.gen(function* () {
                        yield* requireNodeDoor(context)
                        const fleet = yield* FleetSecrets
                        return yield* fleet.collect()
                    })
                )
            }
        )
    }

    exchange() {
        return procedure(roster.exchange).effect(function* ({
            input,
            context,
        }) {
            return yield* serveMeshPeer(context)(
                Effect.gen(function* () {
                    const gossip = yield* RosterGossip
                    return yield* gossip.exchange(input)
                })
            )
        })
    }

    /** Joins the swarm a token names. It can be called at any time: the agent works alone until it is. */
    join() {
        return procedure(roster.join).effect(function* ({ input, context }) {
            return yield* serveMeshPeer(context)(
                Effect.gen(function* () {
                    yield* requireNodeDoor(context)
                    const tokens = yield* JoinTokens
                    const { learned } = yield* tokens.redeem(input.token)
                    const known = yield* (yield* NodeAgents).known()
                    return {
                        learned,
                        agents: known.map(
                            ({
                                nodeId,
                                address,
                                overlay,
                                labels,
                                freshLinks,
                            }) => ({
                                nodeId,
                                address,
                                overlay,
                                labels,
                                freshLinks,
                            })
                        ),
                    }
                })
            )
        })
    }

    /** Whether a join token is this swarm's and still good. Asked by the services on this node, never answered with the credential. */
    check() {
        return procedure(roster.check).effect(function* ({ input, context }) {
            return yield* serveMeshPeer(context)(
                Effect.gen(function* () {
                    const tokens = yield* JoinTokens
                    return { valid: yield* tokens.check(input.token) }
                })
            )
        })
    }

    /** Issues a token for a new node to join this agent's swarm. */
    token() {
        return procedure(roster.token).effect(function* ({ input, context }) {
            return yield* serveMeshPeer(context)(
                Effect.gen(function* () {
                    const tokens = yield* JoinTokens
                    return yield* tokens.issue(input.ttlMs)
                })
            )
        })
    }

    /** Revokes a join token before it expires. */
    revoke() {
        return procedure(roster.revoke).effect(function* ({ input, context }) {
            return yield* serveMeshPeer(context)(
                Effect.gen(function* () {
                    const tokens = yield* JoinTokens
                    return yield* tokens.revoke(input.token)
                })
            )
        })
    }

    /**
     * Rotates the swarm's credential. Without a secret this agent mints one, tells every peer, then installs it; with
     * one it adopts the rotation a peer broadcast. The old secret stays accepted until `validUntil`.
     */
    rotate() {
        return procedure(roster.rotate).effect(function* ({ input, context }) {
            return yield* serveMeshPeer(context)(
                Effect.gen(function* () {
                    const rotation = yield* CredentialRotation
                    if (input.secret === undefined) {
                        const { validUntil, epoch } = yield* rotation.rotate()
                        return { rotated: true, validUntil, epoch }
                    }
                    const { validUntil, epoch } = clampRotation(
                        input,
                        Date.now()
                    )
                    const before = (yield* rotation.currentForPeer()).epoch
                    yield* rotation.adopt(input.secret, validUntil, epoch)
                    const after = yield* rotation.currentForPeer()
                    return {
                        rotated: after.epoch !== before,
                        validUntil: after.validUntil,
                        epoch: after.epoch,
                    }
                })
            )
        })
    }

    /** The credential in force here, for a peer that missed the rotation. Behind the credential itself, on the peer door. */
    credential() {
        return procedure(roster.credential).effect(function* ({ context }) {
            return yield* serveMeshPeer(context)(
                Effect.gen(function* () {
                    const rotation = yield* CredentialRotation
                    return yield* rotation.currentForPeer()
                })
            )
        })
    }

    /** Publishes one setting into this agent (the API writes `node.doors`); gossip carries it to the swarm. */
    setting() {
        return procedure(roster.setting).effect(function* ({ input, context }) {
            return yield* serveMeshPeer(context)(
                Effect.gen(function* () {
                    yield* requireNodeDoor(context)
                    // IDEA-004: when a policy exists, the node that writes a setting must hold its prefix capability.
                    const self = yield* NodeIdentity
                    const authority = yield* RosterAuthority
                    if (
                        !(yield* authority.mayWrite(self.nodeId, input.key))
                    ) {
                        return yield* Effect.fail(
                            new MeshNotAuthorized({
                                action: 'write setting',
                                subject: input.key,
                                reason: `${self.nodeId} holds no capability for that prefix`,
                            })
                        )
                    }
                    const store = yield* AgentStore
                    const updatedAt = Date.now()
                    yield* store.putSetting(input.key, input.value, updatedAt)
                    return { key: input.key, value: input.value, updatedAt }
                })
            )
        })
    }

    /** What this agent knows of the swarm, for the dashboard. Read-only. */
    view() {
        return procedure(roster.view).effect(function* ({ context }) {
            return yield* serveMeshPeer(context)(
                Effect.gen(function* () {
                    const self = yield* NodeIdentity
                    const advertised = yield* AdvertisedAddress
                    const store = yield* AgentStore
                    const overlay = parseOverlaySelf(
                        yield* store
                            .secret(OVERLAY_SELF_SECRET)
                            .pipe(Effect.catch(() => Effect.succeed(undefined)))
                    )
                    const labels = yield* (yield* NodeLabels)
                        .read()
                        .pipe(Effect.catch(() => Effect.succeed({})))
                    const freshLinks = parseFreshLinks(
                        yield* store
                            .secret(RELAY_FRESH_LINKS_SECRET)
                            .pipe(Effect.catch(() => Effect.succeed(undefined)))
                    )
                    const known = yield* (yield* NodeAgents).known()
                    return {
                        self: {
                            nodeId: self.nodeId,
                            address: advertised.address,
                            overlay,
                            labels,
                            freshLinks,
                        },
                        agents: known.map(
                            ({
                                nodeId,
                                address,
                                overlay: theirs,
                                labels: theirLabels,
                                freshLinks: theirFreshLinks,
                            }) => ({
                                nodeId,
                                address,
                                overlay: theirs,
                                labels: theirLabels,
                                freshLinks: theirFreshLinks,
                            })
                        ),
                    }
                })
            )
        })
    }

    /** One member's answer to a cosign request: its own roster authority decides, never the caller's claim. */
    cosign() {
        return procedure(roster.cosign).effect(function* ({ input, context }) {
            return yield* serveMeshPeer(context)(
                Effect.gen(function* () {
                    const self = yield* NodeIdentity
                    const authority = yield* RosterAuthority
                    const verdict = yield* authority.cosign(
                        self.nodeId,
                        input.requestedBy,
                        input.subject
                    )
                    return {
                        approve: verdict.approve,
                        nodeId: self.nodeId,
                        reason: verdict.reason,
                    }
                })
            )
        })
    }

    /**
     * Excludes a node from this agent: it is forgotten, and nothing it gossips is absorbed from now on.
     *
     * IDEA-004: a plain member is revoked by one capable member; an `admit`/`revoke` holder needs the policy's quorum of
     * distinct capable members, collected over the mesh. NET-007: a revoke also drops this node's local copy of the
     * credential-bearing settings and rotates the swarm credential, so a stolen node does not keep the old one.
     */
    block() {
        return procedure(roster.block).effect(function* ({ input, context }) {
            return yield* serveMeshPeer(context)(
                Effect.gen(function* () {
                    const self = yield* NodeIdentity
                    const authority = yield* RosterAuthority
                    if (
                        !(yield* authority.mayInitiateRevoke(
                            self.nodeId,
                            input.nodeId
                        ))
                    ) {
                        return yield* Effect.fail(
                            new MeshNotAuthorized({
                                action: 'revoke',
                                subject: input.nodeId,
                                reason: `${self.nodeId} holds no capability to revoke it`,
                            })
                        )
                    }
                    const required = yield* authority.revokeQuorum(
                        input.nodeId
                    )
                    if (required > 1) {
                        const outcome = yield* (yield* RosterQuorum).collect(
                            self.nodeId,
                            input.nodeId
                        )
                        if (!outcome.reached) {
                            return yield* Effect.fail(
                                new MeshQuorumNotReached({
                                    action: 'revoke',
                                    subject: input.nodeId,
                                    required: outcome.required,
                                    approved: [...outcome.approved],
                                })
                            )
                        }
                    }

                    const store = yield* AgentStore
                    yield* store.blockNode(input.nodeId)
                    yield* (yield* NodeAgents).forget(input.nodeId)
                    // NET-007 interim: the revoked node's token must not stay in this node's roster store.
                    for (const setting of yield* store.settings()) {
                        if (isSecretSettingKey(setting.key)) {
                            yield* store.deleteSetting(setting.key)
                        }
                    }
                    // NET-007: rotate what the revoked node still holds. Gossip carries the new epoch to every member
                    // still trusted; a rotation that cannot broadcast is logged and leaves the credential as it was.
                    yield* (yield* CredentialRotation).rotate().pipe(
                        Effect.catch((error) =>
                            Effect.sync(() => {
                                console.warn(
                                    `[node-agent] could not rotate the credential after revoking ${input.nodeId} (${error.operation})`
                                )
                            })
                        )
                    )
                    return { blocked: [...(yield* store.blockedNodes())] }
                })
            )
        })
    }

    /** Lifts a block: the node may be learned again the next time it gossips. */
    unblock() {
        return procedure(roster.unblock).effect(function* ({ input, context }) {
            return yield* serveMeshPeer(context)(
                Effect.gen(function* () {
                    const store = yield* AgentStore
                    yield* store.unblockNode(input.nodeId)
                    return { blocked: [...(yield* store.blockedNodes())] }
                })
            )
        })
    }
}

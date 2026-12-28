import { Controller, UseInterceptors } from '@nestjs/common'
import { ImplementInterceptor } from '@orpc/nest'
import { Effect } from 'effect'

import { accessDelegated, procedure } from '@deployer/nest-effect'
import { declareProcedures, MeshController } from '@deployer/mesh-router'
import {
    type MeshRosterView,
    nodeAgentContract,
} from '@deployer/node-agent-contracts'

import { nodeAgentLog } from '@/observability/log'

import { requireNodeDoor } from '../../../core/orpc/node-door.guard'
import { serveMeshPeer } from '../../../core/orpc/serve'
import { AgentStore } from '../../../local/agent-store/agent-store'
import { readJoinTokenClaims } from '../../../local/join-token/join-token'
import { ROTATION_GRACE_MS } from '../../../local/swarm-credential/swarm-credential'
import {
    OVERLAY_SELF_SECRET,
    RELAY_FRESH_LINKS_SECRET,
    parseFreshLinks,
    parseOverlaySelf,
} from '../../../network/overlay/overlay'
import { NodeLabels } from '../../node/services/node-labels/node-labels.service'
import { NodeState } from '../../node/services/node-state/node-state.service'
import { MeshNotAuthorized, MeshQuorumNotReached } from '../mesh.errors'
import { settingWriterCapability } from '../rules/replicated-setting/replicated-setting'
import { nextStamp, stampOf } from '../rules/roster-clock/roster-clock'
import { isSecretSettingKey } from '../rules/roster-settings'
import { recordAudit } from '../services/audit-record'
import { AuditTrail } from '../services/audit-trail/audit-trail.service'
import { CredentialRotation } from '../services/credential-rotation/credential-rotation.service'
import { FleetSecrets } from '../services/fleet-secrets/fleet-secrets.service'
import { JoinTokens } from '../services/join-tokens/join-tokens.service'
import { MeshClock } from '../services/mesh-clock.service'
import { NodeAgents } from '../services/node-agents/node-agents.service'
import { NodeIdentity } from '../services/node-identity.service'
import { PlatformSecretOps } from '../services/platform-secret-ops/platform-secret-ops.service'
import { RosterAuthority } from '../services/roster-authority.service'
import {
    AdvertisedAddress,
    GossipSettings,
    RosterGossip,
} from '../services/roster-gossip/roster-gossip.service'
import { RosterQuorum } from '../services/roster-quorum/roster-quorum.service'
import { SettingSigner } from '../services/setting-signer.service'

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
const PEER_REASON =
    'peer websocket validates the swarm credential at upgrade before this handler; mesh peer guard serves it'

const SERVICE_DOOR_REASON =
    'peer websocket validates the swarm credential at upgrade before this handler; service-door calls rely on unix socket permissions (mode 0660) and the service-door allowlist (SERVICE_DOOR_PROCEDURES); mesh peer guard serves it'

const NODE_ONLY_REASON =
    'node/admin unix socket (mode 0600/0660) plus requireNodeDoor marker; not reachable over HTTP or peer mesh'

@Controller()
export class RosterController extends MeshController {
    static readonly procedures = declareProcedures({
        audit: { door: 'peer', group: 'roster', contract: roster.audit },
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
        admissions: {
            door: 'peer',
            group: 'roster',
            contract: roster.admissions,
        },
        describeAdmission: {
            door: 'peer',
            group: 'roster',
            contract: roster.describeAdmission,
        },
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
    @UseInterceptors(ImplementInterceptor)
    secrets() {
        return procedure(roster.secrets)
            .use(accessDelegated(PEER_REASON))
            .effect(function* ({ context }) {
                return yield* serveMeshPeer(context)(
                    Effect.gen(function* () {
                        const state = yield* NodeState
                        return yield* state.secrets()
                    })
                )
            })
    }

    /** The platform secret ring this node holds, for a peer on an older generation. Values: peer door only, behind the credential. */
    @UseInterceptors(ImplementInterceptor)
    platformSecret() {
        return procedure(roster.platformSecret)
            .use(accessDelegated(PEER_REASON))
            .effect(function* ({ context }) {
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
                                          previous:
                                              config.platformSecretPrevious,
                                      },
                        }
                    })
                )
            })
    }

    /** Stops accepting an earlier generation here: how a retirement ordered on another node reaches this one. Peer door. */
    @UseInterceptors(ImplementInterceptor)
    retirePlatformSecret() {
        return procedure(roster.retirePlatformSecret)
            .use(accessDelegated(PEER_REASON))
            .effect(function* ({ input, context }) {
                return yield* serveMeshPeer(context)(
                    Effect.gen(function* () {
                        const state = yield* NodeState
                        return yield* state.retirePlatformSecret(
                            input.generation
                        )
                    })
                )
            })
    }

    /** Makes a new generation current on this node; the others take it in from here. Node door only. */
    @UseInterceptors(ImplementInterceptor)
    rotatePlatformSecretOnNode() {
        return procedure(nodeAgentContract.node.rotatePlatformSecret)
            .use(accessDelegated(NODE_ONLY_REASON))
            .effect(function* ({ context }) {
                return yield* serveMeshPeer(context)(
                    Effect.gen(function* () {
                        yield* requireNodeDoor(context)
                        const state = yield* NodeState
                        return yield* state.rotatePlatformSecret()
                    })
                )
            })
    }

    /** Retires an earlier generation on every reachable node, once they have all taken in the current one. Node door only. */
    @UseInterceptors(ImplementInterceptor)
    retirePlatformSecretOnNode() {
        return procedure(nodeAgentContract.node.retirePlatformSecret)
            .use(accessDelegated(NODE_ONLY_REASON))
            .effect(function* ({ input, context }) {
                return yield* serveMeshPeer(context)(
                    Effect.gen(function* () {
                        yield* requireNodeDoor(context)
                        const ops = yield* PlatformSecretOps
                        return yield* ops.retire(input.generation)
                    })
                )
            })
    }

    /** The fleet's secrets and who is behind: the node door only, because it is this node's own services that ask. */
    @UseInterceptors(ImplementInterceptor)
    fleetSecrets() {
        return procedure(nodeAgentContract.node.fleetSecrets)
            .use(accessDelegated(NODE_ONLY_REASON))
            .effect(function* ({ context }) {
                return yield* serveMeshPeer(context)(
                    Effect.gen(function* () {
                        yield* requireNodeDoor(context)
                        const fleet = yield* FleetSecrets
                        return yield* fleet.collect()
                    })
                )
            })
    }

    @UseInterceptors(ImplementInterceptor)
    exchange() {
        return procedure(roster.exchange)
            .use(accessDelegated(PEER_REASON))
            .effect(function* ({ input, context }) {
                return yield* serveMeshPeer(context)(
                    Effect.gen(function* () {
                        const gossip = yield* RosterGossip
                        return yield* gossip.exchange(input)
                    })
                )
            })
    }

    /** Joins the swarm a token names. It can be called at any time: the agent works alone until it is. */
    @UseInterceptors(ImplementInterceptor)
    join() {
        return procedure(roster.join)
            .use(accessDelegated(NODE_ONLY_REASON))
            .effect(function* ({ input, context }) {
                return yield* serveMeshPeer(context)(
                    Effect.gen(function* () {
                        yield* requireNodeDoor(context)
                        const tokens = yield* JoinTokens
                        const { learned } = yield* tokens.redeem(input.token)
                        const self = yield* NodeIdentity
                        yield* recordAudit({
                            kind: 'member.join',
                            subject: self.nodeId,
                            // Hashed, never stored: the trail proves which token admitted this node, not the token itself.
                            payload: input.token,
                        })
                        yield* recordAudit({
                            kind: 'admission.redeem',
                            subject: self.nodeId,
                            payload: input.token,
                        })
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
    @UseInterceptors(ImplementInterceptor)
    check() {
        return procedure(roster.check)
            .use(accessDelegated(SERVICE_DOOR_REASON))
            .effect(function* ({ input, context }) {
                return yield* serveMeshPeer(context)(
                    Effect.gen(function* () {
                        const tokens = yield* JoinTokens
                        return { valid: yield* tokens.check(input.token) }
                    })
                )
            })
    }

    /** Issues a token for a new node to join this agent's swarm. */
    @UseInterceptors(ImplementInterceptor)
    token() {
        return procedure(roster.token)
            .use(accessDelegated(PEER_REASON))
            .effect(function* ({ input, context }) {
                return yield* serveMeshPeer(context)(
                    Effect.gen(function* () {
                        const tokens = yield* JoinTokens
                        const issued = yield* tokens.issue(input)
                        const jti = readJoinTokenClaims(issued.token)?.jti
                        yield* recordAudit({
                            kind: 'admission.issue',
                            subject: `token:${jti ?? 'unknown'}`,
                            payload: `${input.kind}:${String(input.ttlMs)}`,
                        })
                        return issued
                    })
                )
            })
    }

    /** Every admission this agent knows of, with the local audit trail (NET-075). */
    @UseInterceptors(ImplementInterceptor)
    admissions() {
        return procedure(roster.admissions)
            .use(accessDelegated(PEER_REASON))
            .effect(function* ({ context }) {
                return yield* serveMeshPeer(context)(
                    Effect.gen(function* () {
                        const gossip = yield* RosterGossip
                        return yield* gossip.admissions()
                    })
                )
            })
    }

    /** What a token would admit, for a laptop that has not redeemed it yet. Never reveals the credential. */
    @UseInterceptors(ImplementInterceptor)
    describeAdmission() {
        return procedure(roster.describeAdmission)
            .use(accessDelegated(PEER_REASON))
            .effect(function* ({ input, context }) {
                const described = Effect.flatMap(JoinTokens, (tokens) =>
                    tokens.describe(input.token)
                )
                return yield* serveMeshPeer(context)(described)
            })
    }

    /** Revokes a join token before it expires. */
    @UseInterceptors(ImplementInterceptor)
    revoke() {
        return procedure(roster.revoke)
            .use(accessDelegated(PEER_REASON))
            .effect(function* ({ input, context }) {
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
    @UseInterceptors(ImplementInterceptor)
    rotate() {
        return procedure(roster.rotate)
            .use(accessDelegated(PEER_REASON))
            .effect(function* ({ input, context }) {
                return yield* serveMeshPeer(context)(
                    Effect.gen(function* () {
                        const rotation = yield* CredentialRotation
                        if (input.secret === undefined) {
                            const { validUntil, epoch } =
                                yield* rotation.rotate()
                            yield* recordAudit({
                                kind: 'credential.rotate',
                                subject: (yield* NodeIdentity).nodeId,
                                payload: String(epoch),
                            })
                            return { rotated: true, validUntil, epoch }
                        }
                        const { validUntil, epoch } = clampRotation(
                            input,
                            Date.now()
                        )
                        const before = (yield* rotation.currentForPeer()).epoch
                        yield* rotation.adopt(input.secret, validUntil, epoch)
                        const after = yield* rotation.currentForPeer()
                        // Only a rotation that actually moved the epoch is worth an entry: a re-adopted one is the same change.
                        if (after.epoch !== before) {
                            yield* recordAudit({
                                kind: 'credential.rotate',
                                subject: (yield* NodeIdentity).nodeId,
                                payload: String(after.epoch),
                            })
                        }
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
    @UseInterceptors(ImplementInterceptor)
    credential() {
        return procedure(roster.credential)
            .use(accessDelegated(PEER_REASON))
            .effect(function* ({ context }) {
                return yield* serveMeshPeer(context)(
                    Effect.gen(function* () {
                        const rotation = yield* CredentialRotation
                        return yield* rotation.currentForPeer()
                    })
                )
            })
    }

    /** Publishes one setting into this agent (the API writes `node.doors`); gossip carries it to the swarm. */
    @UseInterceptors(ImplementInterceptor)
    setting() {
        return procedure(roster.setting)
            .use(accessDelegated(NODE_ONLY_REASON))
            .effect(function* ({ input, context }) {
                return yield* serveMeshPeer(context)(
                    Effect.gen(function* () {
                        yield* requireNodeDoor(context)
                        // F-01: only an allowlisted key may be replicated at all, so a caller cannot invent state a reader
                        // would later treat as platform configuration.
                        if (settingWriterCapability(input.key) === null) {
                            return yield* Effect.fail(
                                new MeshNotAuthorized({
                                    action: 'write setting',
                                    subject: input.key,
                                    reason: 'that key is not an allowlisted replicated setting',
                                })
                            )
                        }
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
                        // F-01: the value is signed as this node, and the signed envelope is what gossip carries, so a peer
                        // can verify who wrote it instead of trusting whichever member relayed it.
                        // NET-076: the stamp is a hybrid logical clock above the row this node already holds, so a write is
                        // always newer than what it replaces even when the clock stepped back, and the counter (not a second
                        // `Date.now()`) orders two writes in the same millisecond.
                        const signer = yield* SettingSigner
                        const node = yield* NodeIdentity
                        const store = yield* AgentStore
                        const clock = yield* MeshClock
                        const current = (yield* store.settings()).find(
                            (setting) => setting.key === input.key
                        )
                        const stamp = nextStamp(
                            current === undefined ? null : stampOf(current),
                            clock.now(),
                            node.nodeId
                        )
                        const setting = yield* signer.sign({
                            key: input.key,
                            value: input.value,
                            updatedAt: stamp.wall,
                            counter: stamp.counter,
                            // NET-049: the new revision is signed together with the value, so a relay cannot re-stamp a value
                            // to change the compare-and-set order. A stale expectation below discards this envelope entirely.
                            revision: (current?.revision ?? 0) + 1,
                            writer: node.nodeId,
                        })
                        const result =
                            input.expectedRevision === undefined
                                ? yield* store
                                      .putSetting(
                                          setting.key,
                                          setting.value,
                                          setting.updatedAt,
                                          setting.writer,
                                          setting.signature,
                                          setting.counter,
                                          setting.revision
                                      )
                                      .pipe(
                                          Effect.as({
                                              applied: true as const,
                                              setting,
                                          })
                                      )
                                : yield* store.compareAndSetSetting(
                                      input.expectedRevision,
                                      setting
                                  )
                        // A stale writer is told what the key holds now; nothing is written and no audit entry is invented.
                        if (!result.applied) return result
                        // NET-078: the setting row keeps one value; this entry is the record that it changed, by whom.
                        yield* recordAudit({
                            kind: 'setting.write',
                            subject: setting.key,
                            // A credential-bearing value is not hashed either: a digest of a secret is still an oracle.
                            ...(isSecretSettingKey(setting.key)
                                ? {}
                                : { payload: setting.value }),
                        })
                        return result
                    })
                )
            })
    }

    /** What this agent knows of the swarm, for the dashboard. Read-only. */
    @UseInterceptors(ImplementInterceptor)
    view() {
        return procedure(roster.view)
            .use(accessDelegated(SERVICE_DOOR_REASON))
            .effect(function* ({ context }) {
                return yield* serveMeshPeer(context)(
                    Effect.gen(function* () {
                        const self = yield* NodeIdentity
                        const advertised = yield* AdvertisedAddress
                        const store = yield* AgentStore
                        const overlay = parseOverlaySelf(
                            yield* store
                                .secret(OVERLAY_SELF_SECRET)
                                .pipe(
                                    Effect.catch(() =>
                                        Effect.succeed(undefined)
                                    )
                                )
                        )
                        const labels = yield* (yield* NodeLabels)
                            .read()
                            .pipe(Effect.catch(() => Effect.succeed({})))
                        const freshLinks = parseFreshLinks(
                            yield* store
                                .secret(RELAY_FRESH_LINKS_SECRET)
                                .pipe(
                                    Effect.catch(() =>
                                        Effect.succeed(undefined)
                                    )
                                )
                        )
                        const signer = yield* SettingSigner
                        const signingKey = yield* signer.publicKey()
                        const agents = yield* NodeAgents
                        const known = yield* agents.known()
                        // F-11: the current blocks, tombstones omitted: the status the dashboard shows.
                        const blocked = yield* store.blockEntries()
                        // NET-072: a member this agent only knows through someone else has no `lastSeenAt`: it is listed,
                        // but the dashboard can show that it was never heard from rather than calling it active.
                        const views: MeshRosterView['agents'] = []
                        for (const agent of known) {
                            const lastSeenAt = yield* agents.seenAt(
                                agent.nodeId
                            )
                            views.push({
                                nodeId: agent.nodeId,
                                address: agent.address,
                                overlay: agent.overlay,
                                labels: agent.labels,
                                signingKey: agent.signingKey,
                                freshLinks: agent.freshLinks,
                                admission: agent.admission,
                                ...(lastSeenAt === undefined
                                    ? {}
                                    : { lastSeenAt }),
                            })
                        }
                        return {
                            self: {
                                nodeId: self.nodeId,
                                address: advertised.address,
                                overlay,
                                labels,
                                signingKey,
                                freshLinks,
                                lastSeenAt: Date.now(),
                            },
                            // F-26: the same members with `live`/`stale`/`unreachable` and the reason, so the dashboard can
                            // say why a node is not answering instead of inferring it from a timestamp.
                            presence: [
                                ...(yield* agents.presence(
                                    (yield* GossipSettings).agentTtlMs,
                                    (yield* MeshClock).now()
                                )),
                            ],
                            blocked: blocked
                                .filter((entry) => entry.blocked)
                                .map((entry) => ({
                                    ...entry,
                                    approvedBy: [...entry.approvedBy],
                                })),
                            agents: views,
                        }
                    })
                )
            })
    }

    /**
     * Verifies every actor's chain held by this agent and, when asked, returns the whole trail as JSON Lines. Peer door:
     * every member already stores the entries, so this exposes no value a peer does not hold.
     */
    @UseInterceptors(ImplementInterceptor)
    audit() {
        return procedure(roster.audit)
            .use(accessDelegated(PEER_REASON))
            .effect(function* ({ input, context }) {
                return yield* serveMeshPeer(context)(
                    Effect.gen(function* () {
                        const trail = yield* AuditTrail
                        const report = yield* trail.verify({ checkpoint: true })
                        const jsonl = input.export
                            ? yield* trail.exportJsonl()
                            : null
                        return { ...report, jsonl }
                    })
                )
            })
    }

    /** One member's answer to a cosign request: its own roster authority decides, never the caller's claim. */
    @UseInterceptors(ImplementInterceptor)
    cosign() {
        return procedure(roster.cosign)
            .use(accessDelegated(PEER_REASON))
            .effect(function* ({ input, context }) {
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
    @UseInterceptors(ImplementInterceptor)
    block() {
        return procedure(roster.block)
            .use(accessDelegated(PEER_REASON))
            .effect(function* ({ input, context }) {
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
                        // The initiator is one approval; a catastrophic revoke adds the capable members that cosigned.
                        let approved: readonly string[] = [self.nodeId]
                        if (required > 1) {
                            const outcome =
                                yield* (yield* RosterQuorum).collect(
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
                            approved = [...outcome.approved]
                        }

                        const store = yield* AgentStore
                        // The entry carries who wrote it and who cosigned: gossip needs both to apply it on every member.
                        yield* store.blockNode(
                            input.nodeId,
                            self.nodeId,
                            approved
                        )
                        yield* (yield* NodeAgents).forget(input.nodeId)
                        // NET-075: the admission ends with the revoke, and the trail says who ended it.
                        yield* recordAudit({
                            kind: 'admission.revoke',
                            subject: input.nodeId,
                        })
                        // NET-078: the removal itself, with the quorum it took, and the local secrets it dropped.
                        yield* recordAudit({
                            kind: 'member.leave',
                            subject: input.nodeId,
                            payload: String(required),
                        })
                        // NET-007 interim: the revoked node's token must not stay in this node's roster store.
                        for (const setting of yield* store.settings()) {
                            if (isSecretSettingKey(setting.key)) {
                                yield* store.deleteSetting(setting.key)
                                yield* recordAudit({
                                    kind: 'setting.delete',
                                    subject: setting.key,
                                    // No payload: the value was a credential, and a digest of it is still an oracle.
                                })
                            }
                        }
                        // NET-007: rotate what the revoked node still holds. Gossip carries the new epoch to every member
                        // still trusted; a rotation that cannot broadcast is logged and leaves the credential as it was.
                        yield* (yield* CredentialRotation).rotate().pipe(
                            Effect.catch((error) =>
                                Effect.sync(() => {
                                    nodeAgentLog.warn(
                                        `could not rotate the credential after revoking ${input.nodeId} (${error.operation})`
                                    )
                                })
                            )
                        )
                        return { blocked: [...(yield* store.blockedNodes())] }
                    })
                )
            })
    }

    /** Lifts a block, swarm-wide: the node may be learned again the next time it gossips, and may join again. */
    @UseInterceptors(ImplementInterceptor)
    unblock() {
        return procedure(roster.unblock)
            .use(accessDelegated(PEER_REASON))
            .effect(function* ({ input, context }) {
                return yield* serveMeshPeer(context)(
                    Effect.gen(function* () {
                        const self = yield* NodeIdentity
                        // Who may lift a block is who may write one: without this, any member could undo a revocation.
                        if (
                            !(yield* (yield* RosterAuthority).mayInitiateRevoke(
                                self.nodeId,
                                input.nodeId
                            ))
                        ) {
                            return yield* Effect.fail(
                                new MeshNotAuthorized({
                                    action: 'unblock',
                                    subject: input.nodeId,
                                    reason: `${self.nodeId} holds no capability to lift its block`,
                                })
                            )
                        }
                        const store = yield* AgentStore
                        // A tombstone, not a delete: the newer stamp is what lifts the block on every other member.
                        yield* store.unblockNode(input.nodeId, self.nodeId)
                        yield* recordAudit({
                            kind: 'member.unblock',
                            subject: input.nodeId,
                        })
                        return { blocked: [...(yield* store.blockedNodes())] }
                    })
                )
            })
    }
}

import { Context, Effect } from 'effect'

import {
    rosterCheckpointSchema,
    type HlcStamp,
    type RosterCheckpoint,
} from '@deployer/node-agent-contracts'

import { nodeAgentLog } from '@/observability/log'

import { AgentStore } from '../../../local/agent-store/agent-store'
import {
    buildCheckpointBody,
    checkpointContentRoot,
    checkpointFence,
    checkpointRoot,
    isNewerCheckpoint,
    sealCheckpoint,
    verifyCheckpoint,
} from '../rules/roster-checkpoint/roster-checkpoint'
import { nextStamp } from '../rules/roster-clock/roster-clock'

import { MeshClock } from './mesh-clock.service'
import { NodeAgents } from './node-agents/node-agents.service'
import { NodeIdentity } from './node-identity.service'
import { SettingSigner } from './setting-signer.service'

import type {
    AgentStoreShape,
    StoredSetting,
} from '../../../local/agent-store/agent-store'

/** Where this node keeps the newest checkpoint it has verified (its own or a peer's). Never gossiped as a setting. */
const CHECKPOINT_SECRET = 'roster.checkpoint'

export type CheckpointAdoption =
    /** The peer sent no checkpoint (an older agent). */
    | 'none'
    /** Verified and stored as this node's newest. */
    | 'adopted'
    /** Already held: the same root as the stored checkpoint. */
    | 'duplicate'
    /** Verified, but not newer than the one held. */
    | 'stale'
    /** Unparseable, a root mismatch, or a signature that is not the signer's: never stored. */
    | 'unverifiable'
    /** Verified and newer, but the local store could not persist it: the next exchange retries. */
    | 'unavailable'

export type RosterCheckpointsShape = {
    /** The newest verified checkpoint, or null when this node has never signed or adopted one. */
    readonly latest: () => Effect.Effect<
        RosterCheckpoint | null,
        never,
        AgentStore
    >
    /**
     * Sign this node's current state, if it differs from the stored checkpoint, and return the current one.
     *
     * Called on every gossip view, which is what makes it periodic: a state that did not change is not re-signed (its
     * issued stamp would move without attesting anything new, and a joiner would keep adopting no-ops).
     */
    readonly refresh: () => Effect.Effect<
        RosterCheckpoint | null,
        never,
        AgentStore | NodeIdentity | SettingSigner | NodeAgents | MeshClock
    >
    /**
     * Verify a peer's checkpoint against the key that peer publishes and, when it is newer, store it.
     *
     * `keyOf` is the roster's answer for a node id, so a checkpoint signed by a member this node has not met is
     * `unverifiable` rather than trusted — a checkpoint is only as good as the key it is checked against.
     */
    readonly adopt: (
        incoming: RosterCheckpoint | null | undefined,
        keyOf: (nodeId: string) => string | null | undefined
    ) => Effect.Effect<
        CheckpointAdoption,
        never,
        AgentStore | NodeIdentity | SettingSigner | NodeAgents | MeshClock
    >
    /** The stamp the newest checkpoint attests for `key`: the replay fence the setting merge uses. */
    readonly fenceFor: (
        key: string
    ) => Effect.Effect<HlcStamp | null, never, AgentStore>
}

const readLatest = (store: Pick<AgentStoreShape, 'secret'>) =>
    store.secret(CHECKPOINT_SECRET).pipe(
        Effect.map((raw): RosterCheckpoint | null => {
            if (raw === undefined) return null
            try {
                const parsed = rosterCheckpointSchema.safeParse(JSON.parse(raw))
                return parsed.success ? parsed.data : null
            } catch {
                return null
            }
        }),
        Effect.catch(() => Effect.succeed(null))
    )

/** One warn per (node, reason): a peer that keeps sending a bad checkpoint must not fill the log. */
const checkpointWarned = new Set<string>()

function warnCheckpoint(id: string, message: string): void {
    if (checkpointWarned.has(id)) return
    checkpointWarned.add(id)
    nodeAgentLog.warn(message)
}

/**
 * The signed roster checkpoints this node holds and produces (NET-076).
 *
 * Every member signs the state it converged on; the checkpoint is what lets a node that joins later verify that the
 * history it receives is the one a member committed to, and it fences the merge against a replayed or backdated
 * setting. There is no coordinator: each member's checkpoint is checked by whoever receives it, and the newest verified
 * one (by its issued stamp) is the local fence.
 */
export class RosterCheckpoints extends Context.Service<
    RosterCheckpoints,
    RosterCheckpointsShape
>()('node-agent/RosterCheckpoints') {
    static readonly live = class RosterCheckpointsImpl implements RosterCheckpointsShape {
        latest() {
            return Effect.gen(function* () {
                const store = yield* AgentStore
                return yield* readLatest(store)
            })
        }

        refresh() {
            return Effect.gen(function* () {
                const store = yield* AgentStore
                const identity = yield* NodeIdentity
                const signer = yield* SettingSigner
                const agents = yield* NodeAgents
                const clock = yield* MeshClock

                const latest = yield* readLatest(store)
                // A store hiccup must not stop gossip: the checkpoint this round carries simply lacks the local settings.
                const settings = yield* store.settings().pipe(
                    Effect.catch((error) =>
                        Effect.sync(() => {
                            nodeAgentLog.warn(
                                `could not read settings to sign a checkpoint (${error.operation})`
                            )
                            return [] as readonly StoredSetting[]
                        })
                    )
                )
                const selfKey = yield* signer
                    .publicKey()
                    .pipe(Effect.catch(() => Effect.succeed('')))
                const members = [
                    { nodeId: identity.nodeId, signingKey: selfKey },
                    ...(yield* agents.known()).map((agent) => ({
                        nodeId: agent.nodeId,
                        signingKey: agent.signingKey ?? '',
                    })),
                ]
                const body = buildCheckpointBody({
                    signer: identity.nodeId,
                    // Above every checkpoint this node has seen, so a clock that steps back cannot make this one older.
                    issuedAt: nextStamp(
                        latest?.issuedAt ?? null,
                        clock.now(),
                        identity.nodeId
                    ),
                    settings,
                    members,
                })
                // Nothing new to attest: keep the checkpoint (and its issued stamp) rather than re-sign a no-op.
                if (
                    latest !== null &&
                    checkpointContentRoot(latest) ===
                        checkpointContentRoot(body)
                ) {
                    return latest
                }
                const signature = yield* signer
                    .signBytes(checkpointRoot(body))
                    .pipe(
                        Effect.catch((error) =>
                            Effect.sync(() => {
                                nodeAgentLog.warn(
                                    `could not sign the roster checkpoint (${error.operation}); keeping the previous one`
                                )
                                return undefined
                            })
                        )
                    )
                if (signature === undefined) return latest
                const checkpoint = sealCheckpoint(body, signature)
                // Persisting is best effort: the checkpoint still rides this exchange, and a later round re-signs it.
                yield* store
                    .putSecret(CHECKPOINT_SECRET, JSON.stringify(checkpoint))
                    .pipe(
                        Effect.catch((error) =>
                            Effect.sync(() => {
                                nodeAgentLog.warn(
                                    `could not persist the roster checkpoint (${error.operation})`
                                )
                            })
                        )
                    )
                return checkpoint
            })
        }

        adopt(
            incoming: RosterCheckpoint | null | undefined,
            keyOf: (nodeId: string) => string | null | undefined
        ) {
            return Effect.gen(function* () {
                if (incoming === null || incoming === undefined) {
                    return 'none' as const
                }
                const signerKey = keyOf(incoming.signer)
                if (signerKey === undefined || signerKey === null) {
                    warnCheckpoint(
                        `${incoming.signer}\u0000unknown`,
                        `refused a checkpoint from ${incoming.signer}: this node does not hold its key yet`
                    )
                    return 'unverifiable' as const
                }
                const verdict = verifyCheckpoint(incoming, signerKey)
                if (!verdict.ok) {
                    warnCheckpoint(
                        `${incoming.signer}\u0000${verdict.reason}`,
                        `refused a checkpoint from ${incoming.signer} (${verdict.reason}); a rewritten body or signature is not adopted`
                    )
                    return 'unverifiable' as const
                }
                const store = yield* AgentStore
                const latest = yield* readLatest(store)
                if (latest !== null && latest.root === incoming.root) {
                    return 'duplicate' as const
                }
                if (!isNewerCheckpoint(incoming, latest)) {
                    return 'stale' as const
                }
                const stored = yield* store
                    .putSecret(CHECKPOINT_SECRET, JSON.stringify(incoming))
                    .pipe(
                        Effect.map(() => true),
                        Effect.catch((error) =>
                            Effect.sync(() => {
                                nodeAgentLog.warn(
                                    `could not persist the checkpoint from ${incoming.signer} (${error.operation}); the next exchange retries`
                                )
                                return false
                            })
                        )
                    )
                return stored ? ('adopted' as const) : ('unavailable' as const)
            })
        }

        fenceFor(key: string) {
            return Effect.gen(function* () {
                const store = yield* AgentStore
                return checkpointFence(yield* readLatest(store), key)
            })
        }
    }
}

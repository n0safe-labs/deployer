import { ORPCError } from '@orpc/client'
import { Context, Effect, Option } from 'effect'

import type {
    AgentInfo,
    MeshAdmissionsOutput,
    MeshRosterEvent,
    MeshRosterView,
} from '@deployer/node-agent-contracts'

import { nodeAgentLog } from '@/observability/log'

import {
    DEFAULT_AGENT_TTL_MS,
    DEFAULT_CALL_TIMEOUT_MS,
    DEFAULT_GOSSIP_FANOUT,
} from '../../../../config/node-agent.env'
import {
    AgentStore,
    type AgentStoreShape,
    type StoredBlock,
    type StoredJoinTokenRejection,
    type StoredSetting,
    type AgentStoreError,
} from '../../../../local/agent-store/agent-store'
import {
    SwarmCredential,
    type SwarmCredentialShape,
} from '../../../../local/swarm-credential/swarm-credential'
import {
    MESH_REVOKED_SECRET,
    OVERLAY_SELF_SECRET,
    RELAY_FRESH_LINKS_SECRET,
    parseFreshLinks,
    parseOverlaySelf,
} from '../../../../network/overlay/overlay'
import { traceHeaders, withSpan } from '../../../../observability/trace'
import {
    NodeLabels,
    type NodeLabelsShape,
} from '../../../node/services/node-labels/node-labels.service'
import { admissionActive } from '../../rules/admission'
import { verifyReplicatedSetting } from '../../rules/replicated-setting/replicated-setting'
import { blockEntryAuthorized } from '../../rules/roster-authority/roster-authority'
import {
    checkpointContradictions,
    checkpointFence,
} from '../../rules/roster-checkpoint/roster-checkpoint'
import { decideSettingMerge } from '../../rules/roster-setting-merge/roster-setting-merge'
import {
    isSecretSettingKey,
    rosterSecretsKeepLocal,
} from '../../rules/roster-settings'

import {
    AgentLinkFactory,
    type AgentLinkFactoryShape,
} from '../agent-link-factory.service'
import { AuditTrail } from '../audit-trail/audit-trail.service'
import { MeshDirectory } from '../directory/directory.service'
import { MeshClock } from '../mesh-clock.service'
import {
    NodeAgents,
    type KnownAgent,
    type NodeAgentsShape,
} from '../node-agents/node-agents.service'
import { NodeIdentity } from '../node-identity.service'
import { PendingSeeds } from '../pending-seeds.service'
import { RosterAuthority } from '../roster-authority.service'
import { RosterCheckpoints } from '../roster-checkpoints.service'
import { SettingSigner } from '../setting-signer.service'

import type { MeshDirectoryRepository } from '../../repositories/directory.repository'

export type SeedResult = {
    /** The seed answered. */
    readonly reached: boolean
    /** It taught this agent an agent it did not know. */
    readonly learned: boolean
}

const EXCHANGE_PATH = ['roster', 'exchange']
const CREDENTIAL_PATH = ['roster', 'credential']
/** A peer that stops answering is logged once per this window, whatever the round rate: a warn per round would be noise. */
const PEER_WARN_INTERVAL_MS = 60_000

/** Where this agent says it can be reached. Provided from the environment; absent when the agent is not advertised yet. */
export class AdvertisedAddress extends Context.Service<
    AdvertisedAddress,
    { readonly address: string }
>()('node-agent/AdvertisedAddress') {}

/**
 * How many peers one gossip round reaches (`MESH_GOSSIP_FANOUT`, zero meaning everyone), how long one exchange may
 * take (`NODE_AGENT_CALL_TIMEOUT_MS`) before the peer is treated as gone for this round, and how long a member may go
 * unheard from before the round drops it from the roster (`MESH_AGENT_TTL_MS`, zero meaning never).
 */
export class GossipSettings extends Context.Service<
    GossipSettings,
    {
        readonly fanout: number
        readonly callTimeoutMs: number
        readonly agentTtlMs: number
    }
>()('node-agent/GossipSettings') {
    static readonly live = class GossipSettingsImpl {
        fanout = DEFAULT_GOSSIP_FANOUT
        callTimeoutMs = DEFAULT_CALL_TIMEOUT_MS
        agentTtlMs = DEFAULT_AGENT_TTL_MS
    }
}

export type GossipDeps =
    | PendingSeeds
    | MeshDirectory
    | NodeAgents
    | NodeIdentity
    | AdvertisedAddress
    | GossipSettings
    | AgentLinkFactory
    | MeshDirectoryRepository
    | MeshClock
    | AgentStore
    | SwarmCredential
    | NodeLabels
    | RosterAuthority
    | AuditTrail
    | SettingSigner
    | RosterCheckpoints

export type RosterGossipShape = {
    /** Answers a peer's exchange: takes in what it knows, returns what this agent knows. */
    readonly exchange: (
        incoming: MeshRosterView
    ) => Effect.Effect<MeshRosterView, AgentStoreError, GossipDeps>
    /** One gossip round: exchanges with every known agent, and learns the agents they know of. Returns how many replicas changed. */
    readonly round: () => Effect.Effect<number, AgentStoreError, GossipDeps>
    /** Learns the mesh from an agent at a known address: the way a fresh agent finds its first peer. */
    readonly seed: (
        address: string
    ) => Effect.Effect<SeedResult, never, GossipDeps>
    /**
     * Joins the swarm from now on: remembers the seed, tries it immediately, and keeps retrying it every round until it
     * answers. Everything the agent already holds is sent in the first exchange, so nothing has to be redone.
     */
    readonly join: (
        address: string
    ) => Effect.Effect<
        SeedResult & { readonly agents: readonly AgentInfo[] },
        never,
        GossipDeps
    >
    /**
     * Every admission this agent knows of, plus its own audit trail (NET-075). An admission whose `expiresAt` has passed
     * is still listed, with a derived `expire` event: the trail says what was true, not only what is.
     */
    readonly admissions: () => Effect.Effect<
        MeshAdmissionsOutput,
        never,
        GossipDeps
    >
}

const view: () => Effect.Effect<MeshRosterView, AgentStoreError, GossipDeps> =
    Effect.fn('RosterGossip.view')(function* () {
        const directory = yield* MeshDirectory
        const agents = yield* NodeAgents
        const self = yield* NodeIdentity
        const advertised = yield* AdvertisedAddress
        const store = yield* AgentStore
        const labels = yield* NodeLabels
        const credential = yield* SwarmCredential
        const signer = yield* SettingSigner
        const clock = yield* MeshClock

        const blocked = yield* readBlocked(store)
        // NET-075: this member's own admission, published so every peer can expire it against its own clock.
        const own = yield* readAdmission(store)
        const selfAdmission =
            own === null
                ? undefined
                : {
                      kind: own.kind,
                      scope: [...own.scope],
                      issuedAt: own.issuedAt,
                      expiresAt: own.expiresAt,
                      issuer: own.issuer,
                  }
        const selfLabels = yield* readLabels(labels)
        const replicas = (yield* directory.snapshot()).map((record) => ({
            ...record,
            keys: [...record.keys],
        }))
        // NET-072: a member this agent has never heard from directly is not "active": its `lastSeenAt` is absent, so the
        // dashboard can say "not heard from" instead of reporting every listed member as fresh forever.
        const known: MeshRosterView['agents'] = []
        for (const agent of yield* agents.known()) {
            if (
                blocked.has(agent.nodeId) ||
                // NET-075: an expired guest is not a member any more. The same filter runs on ingest, so this is the
                // read side of one rule rather than a second policy.
                !admissionActive(agent.admission, clock.now())
            ) {
                continue
            }
            const lastSeenAt = yield* agents.seenAt(agent.nodeId)
            known.push({
                nodeId: agent.nodeId,
                address: agent.address,
                overlay: agent.overlay,
                labels: agent.labels,
                signingKey: agent.signingKey,
                freshLinks: agent.freshLinks,
                admission: agent.admission,
                ...(lastSeenAt === undefined ? {} : { lastSeenAt }),
            })
        }
        // The overlay identity is written by the WireGuard pass; an agent that has not run one (or has no keys) advertises none
        // and still takes part in the mesh by address.
        const overlay = parseOverlaySelf(
            yield* readSecret(store, OVERLAY_SELF_SECRET)
        )
        // The relay's candidate fact: which peers this node had a fresh handshake with at its last overlay pass (NET-073).
        const freshLinks = parseFreshLinks(
            yield* readSecret(store, RELAY_FRESH_LINKS_SECRET)
        )
        // NET-007: `MESH_ROSTER_SECRETS=local` keeps credential-bearing settings on the node that received them.
        const settings = (yield* readSettings(store)).filter(
            (setting) =>
                !rosterSecretsKeepLocal() || !isSecretSettingKey(setting.key)
        )
        // F-01: the public half of this node's setting key travels with every view, so a receiver can verify what it signed.
        const signingKey = yield* signer.publicKey()
        // NET-076: sign the state this node has converged on, and carry it. A joiner verifies it against `signingKey`, then
        // uses it as a fence against a backdated setting. `refresh` signs only when the attested state changed.
        const checkpoint = yield* (yield* RosterCheckpoints).refresh()
        return {
            from: {
                nodeId: self.nodeId,
                address: advertised.address,
                overlay,
                labels: selfLabels,
                signingKey,
                freshLinks,
                admission: selfAdmission,
            },
            replicas,
            agents: [
                {
                    nodeId: self.nodeId,
                    address: advertised.address,
                    overlay,
                    labels: selfLabels,
                    signingKey,
                    freshLinks,
                    admission: selfAdmission,
                    // This node owes itself no exchange: it is the one answering.
                    lastSeenAt: clock.now(),
                },
                ...known,
            ],
            // A local store hiccup must not stop gossip: the node keeps the settings it already had, and the next round retries.
            settings: [...settings],
            // F-11: the roster's blocks ride the same channel. Tombstones are published too, so an unblock reaches a member
            // that was never told of the block it lifts.
            blocks: (yield* readBlocks(store)).map((entry) => ({
                ...entry,
                approvedBy: [...entry.approvedBy],
            })),
            // NET-078: the audit trail rides the same channel, bounded to the newest window so a view stays a payload.
            events: newestEvents(yield* readEvents(store)),
            // F-10: the join tokens this node refuses — revoked by an operator, or spent by a first redemption — so a replay
            // is refused by the whole swarm, not only by the member that saw it first.
            joinTokenRejections: [
                ...(yield* readJoinTokenRejections(store, clock.now())),
            ],
            // When this agent installed its credential: a peer behind it fetches `roster.credential` and converges.
            credentialEpoch: credential.epoch(),
            // NET-076: the signed checkpoint of the state above, so a joiner can verify this view rather than trust it.
            checkpoint,
        } satisfies MeshRosterView
    })

/** Takes in a peer's view: its replicas, and every agent it knows of that this one does not. */
const absorb = Effect.fn('RosterGossip.absorb')(function* (
    incoming: MeshRosterView
) {
    const directory = yield* MeshDirectory
    const agents = yield* NodeAgents
    const factory = yield* AgentLinkFactory
    const self = yield* NodeIdentity
    const store = yield* AgentStore
    const credential = yield* SwarmCredential
    const authority = yield* RosterAuthority
    const clock = yield* MeshClock

    // F-11: the blocks arrive with the view. Apply them before anything else: a block carried in the same payload must
    // cut its subject off, and an unblock must be in force before that member's replicas are taken back.
    yield* absorbBlocks(incoming)

    // A revoked node is not absorbed at all: neither its replicas nor its agents, whatever credential it presents.
    const blocked = yield* readBlocked(store)
    if (blocked.has(incoming.from.nodeId)) return 0

    // NET-075: expiry is a revocation every member computes for itself. The expired member is forgotten (so its links and
    // forwarded claims go too) and its view is ignored exactly as a blocked one's would be.
    if (!admissionActive(incoming.from.admission, clock.now())) {
        yield* agents.forget(incoming.from.nodeId)
        return 0
    }

    // NET-072: the sender answered just now, so it is the one member this exchange proves alive. The agents it merely
    // lists are learned, not heard from: their `lastSeenAt` stays whatever this agent itself observed.
    yield* agents.touch(incoming.from.nodeId, clock.now())

    // A rotation this agent missed: the view carries only the epoch, so the credential itself is fetched from the sender
    // while the secret it replaces is still inside its grace window.
    if (incoming.credentialEpoch > credential.epoch()) {
        yield* convergeCredential(factory, incoming.from.address, credential)
    }

    // F-10: refusals travel with the view. The record is the `jti`, never the token, and a row that already exists is a
    // no-op — two members learning the same revocation in either order end up agreeing.
    for (const refusal of incoming.joinTokenRejections) {
        yield* store.rejectJoinToken(refusal).pipe(
            Effect.catch((error) =>
                Effect.sync(() => {
                    nodeAgentLog.warn(
                        `could not record a refused join token from gossip: ${error.operation}`
                    )
                })
            )
        )
    }
    yield* store
        .pruneJoinTokenRejections(clock.now())
        .pipe(Effect.catch(() => Effect.void))

    const changed = yield* directory.merge(
        incoming.replicas.filter((replica) => !blocked.has(replica.nodeId))
    )

    // Learning an agent only records where it answers: its link is opened when a call or a gossip round first needs it.
    // The sender is recorded as the teacher, which is what a forwarding decision later reads as "this peer reaches that
    // node": it demonstrably exchanged with it.
    //
    // Before the settings, because a setting's signature is checked against the key its writer published, and this
    // exchange is where that key arrives (the sender's own, and the ones it relays for the agents it knows).
    for (const agent of [incoming.from, ...incoming.agents]) {
        if (
            agent.nodeId !== self.nodeId &&
            !blocked.has(agent.nodeId) &&
            admissionActive(agent.admission, clock.now())
        ) {
            yield* agents.know(agent, incoming.from.nodeId)
        }
    }

    // Replicated settings: the total order is `(revision, updatedAt, counter, writer)` (NET-076), so every member picks
    // the same value and a write from a clock that is a second behind still wins when it is genuinely newer. F-01: the
    // value is only considered when it is allowlisted, signed by its named writer, and that writer holds the key's
    // capability; NET-076 adds the monotonic clock, duplicate suppression, a skew bound and the checkpoint replay fence.
    const signer = yield* SettingSigner
    const checkpoints = yield* RosterCheckpoints
    const stored = new Map<string, StoredSetting>()
    for (const setting of yield* readSettings(store)) {
        stored.set(setting.key, setting)
    }

    // The keys the sender and the agents it relays for published in this exchange, plus this node's own. A checkpoint is
    // verified against its signer's key, so this is what makes "signed by a member" mean something.
    const rosterKeys = new Map<string, string>()
    for (const agent of yield* agents.known()) {
        if (agent.signingKey !== undefined && agent.signingKey !== '')
            rosterKeys.set(agent.nodeId, agent.signingKey)
    }
    rosterKeys.set(
        self.nodeId,
        yield* signer.publicKey().pipe(Effect.catch(() => Effect.succeed('')))
    )
    const keyOf = (nodeId: string) => rosterKeys.get(nodeId) ?? null

    // Verify the sender's checkpoint before its settings are merged: it is both an authenticity proof for the view and the
    // fence that refuses a backdated setting below.
    const adoption = yield* checkpoints.adopt(incoming.checkpoint, keyOf)
    const checkpoint = yield* checkpoints.latest()
    if (adoption === 'adopted' && checkpoint !== null) {
        const contradictions = checkpointContradictions(
            checkpoint,
            [...stored.values()].map((setting) => ({ ...setting }))
        )
        if (contradictions.length > 0) {
            nodeAgentLog.warn(
                `checkpoint from ${checkpoint.signer} contradicts ${String(contradictions.length)} local setting(s): ${contradictions
                    .map((found) => found.key)
                    .join(', ')}; a record was backdated or replayed`
            )
        }
    }

    for (const setting of incoming.settings) {
        // NET-007: a secret-bearing setting never crosses the gossip channel when the deployment keeps secrets local.
        if (rosterSecretsKeepLocal() && isSecretSettingKey(setting.key)) {
            continue
        }
        const writerKey =
            setting.writer === self.nodeId
                ? yield* signer.publicKey()
                : yield* agents.signingKeyOf(setting.writer)
        // IDEA-004 + F-01: the per-key writer rule is the prefix capability, evaluated against the SIGNED writer rather
        // than the sender of this gossip, so a relay cannot lend its own authority to another node's value.
        const verdict = verifyReplicatedSetting({
            setting,
            writerKey,
            mayWrite: yield* authority.mayWrite(setting.writer, setting.key),
        })
        if (!verdict.ok) {
            warnRejectedSetting(
                setting.writer === '' ? incoming.from.nodeId : setting.writer,
                setting.key,
                settingRejectionReason(verdict.reason)
            )
            continue
        }
        const current = stored.get(setting.key)
        const merge = decideSettingMerge({
            incoming: setting,
            local: current,
            fence: checkpointFence(checkpoint, setting.key),
            now: clock.now(),
        })
        if (merge.kind === 'apply') {
            yield* store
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
                    Effect.catch((error) =>
                        Effect.sync(() => {
                            nodeAgentLog.warn(
                                `could not persist ${setting.key} from gossip: ${error.operation}`
                            )
                        })
                    )
                )
            continue
        }
        // A duplicate is the common case (every round re-sends what the peer holds) and a stale record is ordinary gossip:
        // neither is worth a line. The other three are the interesting ones and name what happened.
        if (merge.kind === 'replay') {
            warnRejectedSetting(
                setting.writer,
                setting.key,
                'it is older than the checkpoint this node holds, so it is a replay'
            )
        }
        if (merge.kind === 'skew') {
            warnRejectedSetting(
                setting.writer,
                setting.key,
                `its clock is ${String(Math.round(merge.aheadMs / 1_000))}s ahead of this node's`
            )
        }
        if (merge.kind === 'equivocation') {
            warnRejectedSetting(
                setting.writer,
                setting.key,
                'it signs a different value at a stamp this node already holds'
            )
        }
    }

    // NET-078: the audit entries the sender holds. A blocked actor's entries are refused like its settings, and an entry
    // whose hash or signature does not hold is dropped by `absorb` itself.
    const events = (incoming.events ?? []).filter(
        (event) => !blocked.has(event.actor)
    )
    if (events.length > 0) {
        yield* (yield* AuditTrail).absorb(events)
    }
    return changed
})

/**
 * Takes in the roster's replicated blocks.
 *
 * An entry is applied only when this node's OWN authority says its writer may revoke the subject, and the newest stamp
 * per node id wins — so a block reaches every member without a coordinator, and the tombstone that lifts it travels the
 * same way. A member that accepts a block forgets the offending node at once; its replicas age out of the directory.
 */
const absorbBlocks = Effect.fn('RosterGossip.absorbBlocks')(function* (
    incoming: MeshRosterView
) {
    const store = yield* AgentStore
    const agents = yield* NodeAgents
    const self = yield* NodeIdentity
    const state = yield* (yield* RosterAuthority).state()

    for (const entry of incoming.blocks) {
        if (!blockEntryAuthorized(state, entry)) {
            warnRejectedBlock(incoming.from.nodeId, entry.nodeId)
            continue
        }
        const applied = yield* store.putBlockEntry(entry).pipe(
            Effect.catch((error) =>
                Effect.sync(() => {
                    nodeAgentLog.warn(
                        `could not persist the block of ${entry.nodeId} from gossip: ${error.operation}`
                    )
                    return false
                })
            )
        )
        // This node's own entry is kept too: it is how a blocked member learns it is blocked, and why it refuses to
        // re-join until an unblock arrives.
        if (applied && entry.nodeId !== self.nodeId && entry.blocked) {
            yield* agents.forget(entry.nodeId)
        }
        // NET-062: the revoked member stops being on the overlay. The block travels as a replicated entry, so this is
        // the node learning it was removed — not the revoker reaching into a host it no longer trusts. The overlay pass
        // removes the interface and refuses to rebuild it while the flag is set; an unblock clears the flag.
        if (applied && entry.nodeId === self.nodeId) {
            if (entry.blocked) {
                yield* store.putSecret(MESH_REVOKED_SECRET, String(Date.now()))
            } else {
                yield* store.deleteSecret(MESH_REVOKED_SECRET)
            }
        }
    }
})

/** One warn per (sender, subject): a refused entry arrives every round and must not fill the log. */
const rejectedBlockWarned = new Set<string>()

function warnRejectedBlock(sender: string, subject: string): void {
    const id = `${sender}\u0000${subject}`
    if (rejectedBlockWarned.has(id)) return
    rejectedBlockWarned.add(id)
    nodeAgentLog.warn(
        `refused a block of ${subject} relayed by ${sender}: its writer holds no authority; the roster authority decides who may block`
    )
}

/**
 * The audit entries worth putting in one gossip view: the newest `MAX_GOSSIP_EVENTS`, in chain order.
 *
 * A trail grows without bound, and a view is a payload every member parses, so it cannot be the whole log forever. The
 * window is by `issuedAt` (the clock is monotonic per chain, checked by `verify`), which means every entry is gossiped
 * for as long as it is recent; a node that was offline longer than the window needs a checkpoint bootstrap (NET-066).
 */
export const MAX_GOSSIP_EVENTS = 512

export function newestEvents(
    events: readonly MeshRosterEvent[],
    limit = MAX_GOSSIP_EVENTS
): MeshRosterEvent[] {
    const ordered = [...events].sort(
        (left, right) =>
            left.issuedAt - right.issuedAt ||
            left.actor.localeCompare(right.actor) ||
            left.seq - right.seq
    )
    return ordered.slice(Math.max(0, ordered.length - limit))
}

/** One warn per (sender, key): a rejected setting arrives every round and must not fill the log. */
const rejectedSettingWarned = new Set<string>()

/** The log's words for a refusal: the code is for the rule, this is for the operator reading the log. */
function settingRejectionReason(
    reason:
        | 'not-allowlisted'
        | 'unsigned'
        | 'unknown-writer'
        | 'bad-signature'
        | 'wrong-writer'
): string {
    switch (reason) {
        case 'not-allowlisted':
            return 'that key is not an allowlisted replicated setting'
        case 'unsigned':
            return 'it carries no writer or signature'
        case 'unknown-writer':
            return "this node does not know that writer's signing key"
        case 'bad-signature':
            return 'the signature does not hold for the writer'
        case 'wrong-writer':
            return 'it holds no capability for that prefix'
    }
}

function warnRejectedSetting(
    sender: string,
    key: string,
    reason: string
): void {
    const id = `${sender}\u0000${key}`
    if (rejectedSettingWarned.has(id)) return
    rejectedSettingWarned.add(id)
    nodeAgentLog.warn(
        `refused setting ${key} from ${sender}: ${reason}; replicated settings must be signed by a member allowed to write that key`
    )
}

/** The last time each peer was reported, so a partition is visible once a minute instead of once a round. */
const peerWarnedAt = new Map<string, number>()

function warnPeerOnce(peer: string, detail: string): void {
    const now = Date.now()
    if (
        now - (peerWarnedAt.get(peer) ?? Number.NEGATIVE_INFINITY) <
        PEER_WARN_INTERVAL_MS
    )
        return
    peerWarnedAt.set(peer, now)
    nodeAgentLog.warn(
        `gossip with ${peer} failed: ${detail}; skipping it until its next round`
    )
}

/**
 * One exchange over `link`. A peer that does not answer — refused, or slower than `callTimeoutMs` — is not an error: it
 * will be asked again next round. It is not silent either: the skip is logged, once per peer per minute.
 */
const exchangeOver = (
    link: {
        call: (
            path: string[],
            input: unknown,
            options: { context: object }
        ) => Promise<unknown>
    },
    peer: string
) =>
    withSpan(
        'gossip.exchange',
        { 'peer.node': peer },
        Effect.gen(function* () {
            const settings = yield* GossipSettings
            const ours = yield* view()
            const headers = yield* traceHeaders({})
            const theirs = yield* Effect.tryPromise({
                try: () =>
                    link.call(EXCHANGE_PATH, ours, {
                        context: { headers },
                    }) as Promise<MeshRosterView>,
                catch: (error) =>
                    error instanceof ORPCError
                        ? error
                        : new Error(String(error)),
            }).pipe(Effect.timeout(settings.callTimeoutMs))
            return yield* absorb(theirs)
        }).pipe(
            Effect.map((changed): number | undefined => changed),
            Effect.catch((error) =>
                Effect.sync(() => {
                    warnPeerOnce(
                        peer,
                        error instanceof Error ? error.message : String(error)
                    )
                    return undefined
                })
            )
        )
    )

/**
 * The credential a peer is on, adopted when its epoch is ahead. Best effort and bounded: a peer that stalls, or a store
 * that fails, leaves the credential as it was and the next round retries.
 */
const convergeCredential = (
    factory: Pick<AgentLinkFactoryShape, 'linkTo'>,
    address: string,
    credential: Pick<SwarmCredentialShape, 'adopt'>
) =>
    Effect.gen(function* () {
        const settings = yield* GossipSettings
        const fetched = yield* Effect.tryPromise({
            try: () =>
                factory
                    .linkTo(address)
                    .call(CREDENTIAL_PATH, {}, { context: {} }) as Promise<{
                    secret: string
                    validUntil: number
                    epoch: number
                }>,
            catch: (error) => new Error(String(error)),
        }).pipe(Effect.timeout(settings.callTimeoutMs))
        yield* credential.adopt(
            fetched.secret,
            fetched.validUntil,
            fetched.epoch
        )
    }).pipe(
        Effect.catch(() =>
            Effect.sync(() => {
                nodeAgentLog.warn(
                    '[node-agent] could not fetch the rotated credential from gossip; the next round retries'
                )
            })
        )
    )

/** A secret from the store, or undefined when it is absent or unreadable: gossip never stops on a store hiccup. */
const readSecret = (
    store: {
        secret: (
            name: string
        ) => Effect.Effect<string | undefined, { readonly operation: string }>
    },
    name: string
) => store.secret(name).pipe(Effect.catch(() => Effect.succeed(undefined)))

/** The nodes this agent refuses, or none when the local store cannot be read: gossip must never stop on a store hiccup. */
const readBlocked = (store: Pick<AgentStoreShape, 'blockedNodes'>) =>
    store.blockedNodes().pipe(
        Effect.map((nodes) => new Set(nodes)),
        Effect.catch((error) =>
            Effect.sync(() => {
                nodeAgentLog.warn(
                    `could not read the blocklist during gossip: ${error.operation}`
                )
                return new Set<string>()
            })
        )
    )

/** The replicated blocks (tombstones included), or none when the store cannot be read: gossip must never stop on a hiccup. */
const readBlocks = (store: Pick<AgentStoreShape, 'blockEntries'>) =>
    store.blockEntries().pipe(
        Effect.catch((error) =>
            Effect.sync(() => {
                nodeAgentLog.warn(
                    `could not read the roster blocks during gossip: ${error.operation}`
                )
                return [] as readonly StoredBlock[]
            })
        )
    )

/** This node's own labels, or `{}`: a node without labels still takes part in the mesh. */
const readLabels = (labels: Pick<NodeLabelsShape, 'read'>) =>
    labels.read().pipe(
        Effect.catch((error) =>
            Effect.sync(() => {
                nodeAgentLog.warn(
                    `could not read the node's labels: ${error.operation}`
                )
                return {}
            })
        )
    )

/** The replicated settings, or none when the local store cannot be read: gossip must never stop on a store hiccup. */
const readSettings = (store: {
    settings: () => Effect.Effect<
        readonly StoredSetting[],
        { readonly operation: string }
    >
}) =>
    store.settings().pipe(
        Effect.catch((error) =>
            Effect.sync(() => {
                nodeAgentLog.warn(
                    `could not read settings during gossip: ${error.operation}`
                )
                return [] as readonly StoredSetting[]
            })
        )
    )

/** The audit trail held locally, or none when the store cannot be read: gossip must never stop on a store hiccup. */
const readEvents = (store: {
    events: () => Effect.Effect<
        readonly MeshRosterEvent[],
        { readonly operation: string }
    >
}) =>
    store.events().pipe(
        Effect.catch((error) =>
            Effect.sync(() => {
                nodeAgentLog.warn(
                    `could not read the audit trail during gossip: ${error.operation}`
                )
                return [] as readonly MeshRosterEvent[]
            })
        )
    )

/** This member's admission, or null when it has none (an agent that joined before admissions): never stops gossip. */
const readAdmission = (store: Pick<AgentStoreShape, 'admission'>) =>
    store.admission().pipe(
        Effect.catch((error) =>
            Effect.sync(() => {
                nodeAgentLog.warn(
                    `could not read this member's admission: ${error.operation}`
                )
                return null
            })
        )
    )

/** The admissions audit held locally, derived from the signed roster trail: a read failure must not hide admissions. */
const ADMISSION_EVENT_KINDS = new Set<string>([
    'admission.issue',
    'admission.redeem',
    'admission.revoke',
])

/** The join tokens this agent refuses, or none: a store hiccup must not stop gossip, and the next round retries. */
const readJoinTokenRejections = (
    store: Pick<AgentStoreShape, 'joinTokenRejections'>,
    now: number
) =>
    store.joinTokenRejections(now).pipe(
        Effect.catch((error) =>
            Effect.sync(() => {
                nodeAgentLog.warn(
                    `could not read the refused join tokens: ${error.operation}`
                )
                return [] as readonly StoredJoinTokenRejection[]
            })
        )
    )

/**
 * Which peers a round exchanges with: `fanout` of them, ordered by node id and taken as a window that moves on by one
 * window every round, wrapping at the end. Successive rounds therefore reach every known agent without repeating a peer
 * until the roster has been walked, while a fleet larger than the fan-out never makes any one agent dial the whole
 * roster. `0` — or a roster no larger than the fan-out — means every known agent, the behaviour a small mesh wants.
 */
const gossipPeers = (
    known: readonly KnownAgent[],
    fanout: number,
    round: number
): readonly KnownAgent[] => {
    const ordered = [...known].sort((left, right) =>
        left.nodeId.localeCompare(right.nodeId)
    )
    if (fanout <= 0 || fanout >= ordered.length) return ordered
    const start = (round * fanout) % ordered.length
    const peers: KnownAgent[] = []
    for (let offset = 0; offset < fanout; offset += 1) {
        const peer = ordered[(start + offset) % ordered.length]
        if (peer !== undefined) peers.push(peer)
    }
    return peers
}

/**
 * How many rounds this registry has run. It is keyed by the registry, not by the process, so two agents in one test keep
 * their own rotation (and a test that builds five peers always starts at the first one).
 */
const roundCounts = new WeakMap<NodeAgentsShape, number>()

const nextRound = (agents: NodeAgentsShape): number => {
    const round = roundCounts.get(agents) ?? 0
    roundCounts.set(agents, round + 1)
    return round
}

/**
 * How the agents learn about each other and about every replica: periodic, symmetric exchanges of what each knows.
 *
 * One reachable seed is enough, because an exchange also carries the agents the peer knows of, so a fresh agent finds
 * the whole mesh through it. Replicas of a node are only ever taken from gossip for OTHER nodes: this agent is the
 * authority for its own, and expiry ages out a node that stopped being gossiped.
 */
export class RosterGossip extends Context.Service<
    RosterGossip,
    RosterGossipShape
>()('node-agent/RosterGossip') {
    static readonly live = class RosterGossipImpl implements RosterGossipShape {
        exchange(
            incoming: MeshRosterView
        ): ReturnType<RosterGossipShape['exchange']> {
            return Effect.gen(function* () {
                const store = yield* AgentStore
                // F-11: a blocked member gets no roster, no replica and no setting, only the block entries about
                // itself. It therefore learns why it is cut off — and notices the unblock that lifts it — without
                // learning where the members it may not reach answer.
                const cutOff = (yield* readBlocked(store)).has(
                    incoming.from.nodeId
                )
                yield* absorb(incoming)
                const answer = yield* view()
                if (!cutOff) return answer
                return {
                    ...answer,
                    replicas: [],
                    agents: [],
                    settings: [],
                    blocks: answer.blocks.filter(
                        (entry) => entry.nodeId === incoming.from.nodeId
                    ),
                }
            })
        }

        round() {
            return Effect.gen(function* () {
                const agents = yield* NodeAgents
                const settings = yield* GossipSettings
                const clock = yield* MeshClock
                // F-26: a member nobody has heard from inside the TTL is gone, not merely quiet. Dropping it here is
                // what stops every later round from dialing a dead address, and `known()` is the only source of peers.
                if (settings.agentTtlMs > 0) {
                    const pruned = yield* agents.prune(
                        settings.agentTtlMs,
                        clock.now()
                    )
                    for (const gone of pruned) {
                        nodeAgentLog.warn(
                            `pruned ${gone.nodeId} from the roster: no exchange within ${String(settings.agentTtlMs)} ms`
                        )
                    }
                }
                const peers = gossipPeers(
                    yield* agents.known(),
                    settings.fanout,
                    nextRound(agents)
                )
                let changed = 0
                for (const peer of peers) {
                    // A peer forgotten between the snapshot and the call is simply skipped: the next round sees the registry afresh.
                    const link = yield* agents
                        .linkTo(peer.nodeId)
                        .pipe(Effect.option)
                    if (Option.isSome(link)) {
                        changed +=
                            (yield* exchangeOver(link.value, peer.nodeId)) ?? 0
                    }
                }
                return changed
            })
        }

        seed(address: string) {
            return Effect.gen(function* () {
                const factory = yield* AgentLinkFactory
                const agents = yield* NodeAgents
                const before = (yield* agents.known()).length
                const outcome = yield* exchangeOver(
                    factory.linkTo(address),
                    address
                )
                return {
                    reached: outcome !== undefined,
                    learned: (yield* agents.known()).length > before,
                } satisfies SeedResult
            })
        }

        join(address: string) {
            const seed = (target: string) => this.seed(target)
            return Effect.gen(function* () {
                const seeds = yield* PendingSeeds
                yield* seeds.add(address)
                const result = yield* seed(address)
                if (result.reached) {
                    yield* seeds.reached(address)
                }
                const known = yield* (yield* NodeAgents).known()
                return {
                    ...result,
                    agents: known.map(
                        ({
                            nodeId,
                            address: where,
                            overlay,
                            labels,
                            freshLinks,
                        }) => ({
                            nodeId,
                            address: where,
                            overlay,
                            labels,
                            freshLinks,
                        })
                    ),
                }
            })
        }

        admissions() {
            return Effect.gen(function* () {
                const agents = yield* NodeAgents
                const store = yield* AgentStore
                const clock = yield* MeshClock
                const now = clock.now()

                const known = yield* agents.known()
                const byNode = new Map<
                    string,
                    MeshAdmissionsOutput['admissions'][number]
                >()
                const own = yield* readAdmission(store)
                if (own !== null) {
                    byNode.set(own.nodeId, {
                        nodeId: own.nodeId,
                        kind: own.kind,
                        scope: [...own.scope],
                        issuedAt: own.issuedAt,
                        expiresAt: own.expiresAt,
                        issuer: own.issuer,
                    })
                }
                for (const agent of known) {
                    if (
                        agent.admission !== undefined &&
                        !byNode.has(agent.nodeId)
                    ) {
                        byNode.set(agent.nodeId, {
                            nodeId: agent.nodeId,
                            ...agent.admission,
                            scope: [...agent.admission.scope],
                        })
                    }
                }
                const admissions = [...byNode.values()].sort((left, right) =>
                    left.nodeId.localeCompare(right.nodeId)
                )

                // An expiry is a fact about the admission, not a row someone had to write: derive it here so the trail
                // shows a guest ending even if this node was offline at the deadline.
                const events: MeshAdmissionsOutput['events'] =
                    (yield* readEvents(store))
                        .filter((event) =>
                            ADMISSION_EVENT_KINDS.has(event.kind)
                        )
                        .map((event) => ({
                            at: event.issuedAt,
                            action: event.kind.slice(
                                'admission.'.length
                            ) as MeshAdmissionsOutput['events'][number]['action'],
                            subject: event.subject,
                            actor: event.actor,
                        }))
                for (const admission of admissions) {
                    if (
                        admission.expiresAt !== null &&
                        admission.expiresAt <= now
                    ) {
                        events.push({
                            at: admission.expiresAt,
                            action: 'expire',
                            subject: admission.nodeId,
                            actor: 'system',
                        })
                    }
                }
                events.sort((left, right) => left.at - right.at)
                return { admissions, events }
            })
        }
    }
}

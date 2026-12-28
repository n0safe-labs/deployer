import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'

import { Context, Effect } from 'effect'

import type { AgentOverlay } from '@deployer/node-agent-contracts'

import {
    AgentStore,
    agentStoreOver,
} from '../../../local/agent-store/agent-store'
import {
    SwarmCredential,
    swarmCredentialFrom,
} from '../../../local/swarm-credential/swarm-credential'
import { WireguardTick } from '../../../network/wireguard-tick/wireguard-tick.service'
import {
    WireguardDriver,
    type WireguardDriverShape,
} from '../../../network/wireguard/wireguard.service'
import { AgentMetrics } from '../../../observability/agent-metrics.service'
import { NodeLabels } from '../../node/services/node-labels/node-labels.service'
import { NodeState } from '../../node/services/node-state/node-state.service'
import { MeshDirectoryRepository } from '../repositories/directory.repository'
import { AccessChecks } from '../services/access-checks/access-checks.service'
import {
    AgentLinkFactory,
    agentLinkFactoryOver,
} from '../services/agent-link-factory.service'
import { AgentLoad } from '../services/agent-load/agent-load.service'
import { AuditTrail } from '../services/audit-trail/audit-trail.service'
import { MeshBroker } from '../services/broker/broker.service'
import { CredentialRotation } from '../services/credential-rotation/credential-rotation.service'
import { MeshDirectory } from '../services/directory/directory.service'
import { JoinTokens } from '../services/join-tokens/join-tokens.service'
import { KeyHints } from '../services/key-hints/key-hints.service'
import { LeaseSigner, leaseSignerOver } from '../services/lease-signer.service'
import { MeshClock } from '../services/mesh-clock.service'
import { MeshDns } from '../services/mesh-dns/mesh-dns.service'
import { NodeAgents } from '../services/node-agents/node-agents.service'
import { NodeIdentity } from '../services/node-identity.service'
import { PendingSeeds } from '../services/pending-seeds.service'
import {
    RelayMetrics,
    type RelayMetricsShape,
} from '../services/relay-metrics.service'
import {
    RelaySettings,
    type RelaySettingsShape,
} from '../services/relay-settings.service'
import { MeshRelay } from '../services/relay/relay.service'
import {
    ReplicaLinks,
    type ReplicaLinksShape,
} from '../services/replica-links/replica-links.service'
import { RosterAuthority } from '../services/roster-authority.service'
import { RosterCheckpoints } from '../services/roster-checkpoints.service'
import {
    AdvertisedAddress,
    GossipSettings,
    RosterGossip,
} from '../services/roster-gossip/roster-gossip.service'
import { RosterQuorum } from '../services/roster-quorum/roster-quorum.service'
import { SettingSigner } from '../services/setting-signer.service'

import type { ReplicaRecord } from '../rules/replica-record'
import type { ClientContext, ClientLink } from '@orpc/client'

export type MeshServices =
    | MeshDirectoryRepository
    | NodeIdentity
    | MeshClock
    | MeshDirectory
    | MeshDns
    | KeyHints
    | MeshBroker
    | MeshRelay
    | CredentialRotation
    | NodeAgents
    | ReplicaLinks
    | AgentLoad
    | LeaseSigner
    | RosterGossip
    | AdvertisedAddress
    | GossipSettings
    | AgentLinkFactory
    | PendingSeeds
    | AgentStore
    | SwarmCredential
    | JoinTokens
    | AccessChecks
    | RelaySettings
    | RelayMetrics
    | NodeLabels
    | RosterAuthority
    | RosterQuorum
    | WireguardTick
    | WireguardDriver
    | AuditTrail
    | SettingSigner
    | RosterCheckpoints
    | AgentMetrics
    | NodeState

export const LEASE_SECRET = 'mesh-fixture-secret-of-at-least-32-characters'

type Link = ClientLink<ClientContext>

/** A replica record; tests override only the field under assertion. */
export function replicaRecord(
    overrides: Partial<ReplicaRecord> = {}
): ReplicaRecord {
    return {
        service: 'project',
        replicaId: 'project-1',
        nodeId: 'A',
        address: 'http://project-1',
        load: 0.2,
        keys: [],
        generation: 1,
        expiresAt: 11_000,
        ...overrides,
    }
}

/**
 * One agent's world: a node, a clock and an empty directory of its own. Every service is the real one; only the
 * three inputs (repository state, node identity, time) are the test's.
 */
export function meshFixture(
    options: {
        nodeId?: string
        now?: number
        /** The link each replica id answers on. A replica with no entry fails with a transport error. */
        replicas?: Record<string, Link>
        /** The overlay each known agent advertises, by node id. Absent means "no overlay". */
        overlays?: Record<string, AgentOverlay | null>
        /** The link to each other node's agent. A node listed here is already known, with this fake transport. */
        nodes?: Record<string, Link>
        /** How many peers one gossip round reaches, how long one exchange may take, and the roster TTL. */
        gossip?: {
            readonly fanout?: number
            readonly callTimeoutMs?: number
            readonly agentTtlMs?: number
        }
        /** The agent a link to each address reaches: how this agent connects to an agent it learned of by address. */
        addresses?: Record<string, Link>
        /** Where this agent says it can be reached. */
        advertise?: string
        /** The credential this agent starts with: its own until it joins a swarm. */
        secret?: string
        /** The swarm it already belongs to. */
        swarmId?: string
        /** What the agent reports about its own pressure. */
        load?: Partial<{
            eventLoopLagMs: number
            bytesPerSecond: number
            openStreams: number
        }>
        /** The relay's deployment settings: hops, next-hop attempts, and how long a dead link is remembered. */
        relay?: Partial<RelaySettingsShape>
        /** The kernel side: an overlay ticker test injects a fake; a gossip test asserts the revoked flag (NET-062). */
        wireguard?: WireguardDriverShape
    } = {}
) {
    const clock = { now: options.now ?? 1_000 }
    // A fixture's NodeState configure/rotate must never publish into the deployment projection dir.
    const secretsDir = mkdtempSync(join(tmpdir(), 'mesh-node-secrets-'))
    const repository = new MeshDirectoryRepository.live()
    const hints = new KeyHints.live(new Map())
    const pendingSeeds = new PendingSeeds.live(new Set())
    const store = agentStoreOver(
        new DatabaseSync(':memory:') as never,
        () => clock.now
    )
    const secret = options.secret ?? LEASE_SECRET
    // The store holds the credential the cell starts from, as a first boot would have written it: a rotation reads the
    // row it replaces.
    Effect.runSync(store.installCredential(secret, options.swarmId ?? null))
    const credential = swarmCredentialFrom({
        secret,
        swarmId: options.swarmId ?? null,
        installedAt: clock.now,
    })
    const nodeLinks = new Map<string, Link>(Object.entries(options.nodes ?? {}))
    const nodeAgents = new NodeAgents.live(
        new Map(
            [...nodeLinks.keys()].map((nodeId) => [
                nodeId,
                {
                    nodeId,
                    address: `ws://${nodeId}`,
                    overlay: options.overlays?.[nodeId] ?? null,
                    labels: {},
                    signingKey: '',
                    freshLinks: [],
                },
            ])
        ),
        new Map(nodeLinks)
    )
    const links: ReplicaLinksShape = {
        linkTo: (replica) =>
            options.replicas?.[replica.replicaId] ?? {
                call: () =>
                    Promise.reject(
                        new Error(`no link to ${replica.replicaId}`)
                    ),
            },
        evictIdle: () => Promise.resolve(0),
    }
    const load = new AgentLoad.live({
        now: () => clock.now,
        eventLoopLagMs: () => options.load?.eventLoopLagMs ?? 0,
    })
    if (options.load?.bytesPerSecond) {
        load.bytesMoved(options.load.bytesPerSecond)
    }
    for (let index = 0; index < (options.load?.openStreams ?? 0); index += 1) {
        load.streamOpened()
    }

    const advertised = {
        address: options.advertise ?? `ws://${options.nodeId ?? 'A'}`,
    }
    const relaySettings: RelaySettingsShape = {
        maxHops: options.relay?.maxHops ?? new RelaySettings.live().maxHops,
        nextHopAttempts:
            options.relay?.nextHopAttempts ??
            new RelaySettings.live().nextHopAttempts,
        unreachableMs:
            options.relay?.unreachableMs ??
            new RelaySettings.live().unreachableMs,
        callTimeoutMs:
            options.relay?.callTimeoutMs ??
            new RelaySettings.live().callTimeoutMs,
    }
    const metrics: RelayMetricsShape = new RelayMetrics.live()
    const agentLinks = agentLinkFactoryOver((address) => ({
        link: options.addresses?.[address] ?? {
            call: () => Promise.reject(new Error(`no agent at ${address}`)),
        },
        close: () => Promise.resolve(),
        healthy: () => true,
    }))

    // One context, so `run` and `context` cannot disagree. Two `pipe` calls because a Context chain types at most 20
    // services at a time and this world has 24.
    const context = Context.empty()
        .pipe(
            Context.add(MeshDirectoryRepository, repository),
            Context.add(NodeIdentity, { nodeId: options.nodeId ?? 'A' }),
            Context.add(MeshClock, { now: () => clock.now }),
            Context.add(MeshDirectory, new MeshDirectory.live()),
            Context.add(KeyHints, hints),
            Context.add(MeshBroker, new MeshBroker.live()),
            Context.add(MeshRelay, new MeshRelay.live()),
            Context.add(CredentialRotation, new CredentialRotation.live()),
            Context.add(NodeAgents, nodeAgents),
            Context.add(ReplicaLinks, links),
            Context.add(AgentLoad, load),
            Context.add(
                LeaseSigner,
                leaseSignerOver({ secret: LEASE_SECRET, ttlMs: 30_000 })
            ),
            Context.add(RosterGossip, new RosterGossip.live()),
            Context.add(AdvertisedAddress, advertised),
            Context.add(AgentLinkFactory, agentLinks),
            Context.add(PendingSeeds, pendingSeeds),
            Context.add(AgentStore, store),
            Context.add(SwarmCredential, credential),
            Context.add(JoinTokens, new JoinTokens.live()),
            Context.add(AccessChecks, new AccessChecks.live())
        )
        .pipe(
            Context.add(NodeLabels, new NodeLabels.live()),
            Context.add(MeshDns, new MeshDns.live()),
            Context.add(GossipSettings, {
                fanout:
                    options.gossip?.fanout ?? new GossipSettings.live().fanout,
                callTimeoutMs:
                    options.gossip?.callTimeoutMs ??
                    new GossipSettings.live().callTimeoutMs,
                agentTtlMs:
                    options.gossip?.agentTtlMs ??
                    new GossipSettings.live().agentTtlMs,
            }),
            Context.add(RelaySettings, relaySettings),
            Context.add(RelayMetrics, metrics),
            Context.add(RosterAuthority, new RosterAuthority.live()),
            Context.add(RosterQuorum, new RosterQuorum.live()),
            Context.add(AuditTrail, new AuditTrail.live()),
            Context.add(AgentMetrics, new AgentMetrics.live()),
            Context.add(NodeState, new NodeState.live({ secretsDir })),
            Context.add(RosterCheckpoints, new RosterCheckpoints.live()),
            Context.add(SettingSigner, new SettingSigner.live()),
            Context.add(
                WireguardDriver,
                options.wireguard ?? WireguardDriver.observeOnly
            ),
            Context.add(WireguardTick, new WireguardTick.live())
        )

    const provide = <A, E>(effect: Effect.Effect<A, E, MeshServices>) =>
        Effect.provide(effect, context)

    /**
     * Signs a setting the way this agent's own write path does, WITHOUT storing it: a spec can produce a backdated,
     * replayed or future-dated record on purpose and hand it to another agent in a view.
     */
    const signSetting = (
        key: string,
        value: string,
        at: {
            readonly updatedAt?: number
            readonly counter?: number
            readonly revision?: number
            readonly writer?: string
        } = {}
    ) =>
        Effect.runPromise(
            provide(
                Effect.gen(function* () {
                    const signer = yield* SettingSigner
                    return yield* signer.sign({
                        key,
                        value,
                        updatedAt: at.updatedAt ?? clock.now,
                        counter: at.counter ?? 0,
                        revision: at.revision ?? 0,
                        writer: at.writer ?? options.nodeId ?? 'A',
                    })
                })
            )
        )

    /** Signs and stores a setting, as the agent's own write path does. */
    const signedSetting = async (
        key: string,
        value: string,
        at: Parameters<typeof signSetting>[2] = {}
    ) => {
        const setting = await signSetting(key, value, at)
        await Effect.runPromise(
            provide(
                Effect.flatMap(AgentStore, (store) =>
                    store.putSetting(
                        setting.key,
                        setting.value,
                        setting.updatedAt,
                        setting.writer,
                        setting.signature,
                        setting.counter,
                        setting.revision
                    )
                )
            )
        )
        return setting
    }

    return {
        clock,
        /** Every service of this agent, as the `effect/context` a controller resolves its handlers against. */
        context,
        /** The agent's own store and credential, to see what a join left behind. */
        store,
        credential,
        /** The roster, so a test can teach provenance or a negative-cache entry by hand. */
        nodeAgents,
        /** The relay's counters, as `node.status` reports them. */
        metrics,
        /** Stores records exactly as given, as if gossip or an earlier registration had delivered them. */
        seed: (...records: readonly ReplicaRecord[]) =>
            Promise.all(
                records.map((record) =>
                    Effect.runPromise(repository.upsert(record))
                )
            ),
        /** A signed setting, written at the stamp the test asks for. */
        signedSetting,
        /** A signed setting envelope only (not stored), for a view a test hands to another agent. */
        signSetting,
        run: <A, E>(effect: Effect.Effect<A, E, MeshServices>) =>
            Effect.runPromise(provide(effect)),
        /** The effect's success as `{ value }` or its typed failure as `{ error }`. */
        settle: <A, E>(effect: Effect.Effect<A, E, MeshServices>) =>
            Effect.runPromise(
                provide(effect).pipe(
                    Effect.match({
                        onSuccess: (value) => ({ value }),
                        onFailure: (error) => ({ error }),
                    })
                )
            ),
    }
}

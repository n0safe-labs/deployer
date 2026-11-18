import { Context, Effect, Layer } from 'effect'

import {
    swarmConfigViewSchema,
    swarmParticipationInputSchema,
    swarmParticipationIssues,
    swarmParticipationSchema,
    type ClusterSnapshot,
    type SwarmConfigView,
    type SwarmInitOptions,
    type SwarmParticipationConfig,
    type SwarmParticipationInput,
} from '@deployer/contracts-entities'
import {
    DockerEngine,
    resolveSwarmNodeRole,
    type DockerError,
} from '@deployer/docker'
import {
    ClusterNodeRepository,
    NodeConfigRepository,
    platformRoleForPolicy,
    withIngress,
    withPlatformRole,
    type LocalDatabaseError,
    type NodeStateConflict,
} from '@deployer/node-state'

import { SwarmCluster } from '../cluster/swarm-cluster'
import { SwarmParticipationDefaultsService } from '../config'
import {
    SwarmInvalid,
    type SwarmTimeout,
    type SwarmUnavailable,
} from '../errors'

import { POLICY_DOCUMENTS } from './policy-documents'

type Policy = SwarmParticipationConfig['policy']
export type ParticipationError =
    | SwarmInvalid
    | SwarmUnavailable
    | SwarmTimeout
    | DockerError
    | LocalDatabaseError
    | NodeStateConflict

/** What the swarm decision layer needs from the container. */
export type SwarmParticipationPorts =
    | SwarmParticipationDefaultsService
    | NodeConfigRepository
    | ClusterNodeRepository
    | SwarmCluster
    | DockerEngine

export type SwarmParticipationShape = {
    /** Persisted choice (setup wizard / cluster UI), else the first-run defaults, else the schema defaults. */
    readonly effectiveConfig: () => Effect.Effect<
        SwarmParticipationConfig,
        LocalDatabaseError,
        SwarmParticipationDefaultsService | NodeConfigRepository
    >
    /** True once setup completed: the swarm decision is made at setup. */
    readonly setupDone: () => Effect.Effect<
        boolean,
        LocalDatabaseError,
        NodeConfigRepository
    >
    /**
     * Converges the local engine to the participation config, then applies the node policy. Idempotent:
     * an engine that is already active only has the policy re-applied and the snapshot persisted.
     *
     * The branches are exhaustive and never turn one mode into another: an active cluster gets the
     * policy only (a live cluster is never torn down); `join` joins, and a missing token or address is a
     * loud failure, never a silent `swarm init`; `create` founds a new cluster.
     */
    readonly converge: () => Effect.Effect<
        ClusterSnapshot,
        ParticipationError,
        SwarmParticipationPorts
    >
    /** This node's mesh address, or null when it has none yet. Never fails. */
    readonly meshAddress: () => Effect.Effect<
        string | null,
        never,
        SwarmParticipationDefaultsService
    >
    /** Persists a participation change and converges at once when the platform is already set up. */
    readonly applyConfig: (
        input: SwarmParticipationInput
    ) => Effect.Effect<
        SwarmConfigView,
        ParticipationError,
        SwarmParticipationPorts
    >
    /** The read-model the UI renders. */
    readonly view: () => Effect.Effect<
        SwarmConfigView,
        LocalDatabaseError,
        SwarmParticipationPorts
    >
}
/**
 * The one implementation: every member body lives here.
 *
 * NO constructor — the defaults, both repositories, the cluster view and the engine are all
 * collaborators, so each method yields the ones it needs and Effect merges the requirement channels.
 */
class SwarmParticipationImpl implements SwarmParticipationShape {
    effectiveConfig(): Effect.Effect<
        SwarmParticipationConfig,
        LocalDatabaseError,
        SwarmParticipationDefaultsService | NodeConfigRepository
    > {
        return Effect.gen(function* () {
            const defaults = yield* SwarmParticipationDefaultsService
            const nodeConfig = yield* NodeConfigRepository
            const row = yield* nodeConfig.find()
            const persisted = row?.swarmConfig ?? null
            return swarmParticipationSchema.parse({
                mode: persisted?.mode ?? defaults.mode ?? 'create',
                policy: persisted?.policy ?? defaults.policy ?? 'auto',
                advertiseAddr:
                    persisted?.advertiseAddr ?? defaults.advertiseAddr ?? null,
                joinToken: persisted?.joinToken ?? defaults.joinToken ?? null,
                joinAddrs:
                    persisted && persisted.joinAddrs.length > 0
                        ? persisted.joinAddrs
                        : (defaults.joinAddrs ?? []),
            })
        })
    }

    setupDone(): Effect.Effect<
        boolean,
        LocalDatabaseError,
        NodeConfigRepository
    > {
        return Effect.gen(function* () {
            const nodeConfig = yield* NodeConfigRepository
            const config = yield* nodeConfig.find()
            return (
                config?.setupState === 'setup_done' &&
                Boolean(config.configuredAt)
            )
        })
    }

    meshAddress(): Effect.Effect<
        string | null,
        never,
        SwarmParticipationDefaultsService
    > {
        return Effect.gen(function* () {
            const defaults = yield* SwarmParticipationDefaultsService
            return yield* (defaults.meshAddress ?? Effect.succeed(null)).pipe(
                Effect.map((address) => address ?? null),
                Effect.catch(() => Effect.succeed(null))
            )
        })
    }

    /**
     * Init options bound to the mesh. With a mesh address, Swarm listens, advertises and carries VXLAN
     * there, so nothing of the control or data plane binds a public interface. Without one (a lone node,
     * no mesh yet) everything binds loopback: reachable from this node, unreachable from anywhere else,
     * and re-anchored onto the mesh the first time a joiner needs it.
     */
    private initOptions(
        cfg: SwarmParticipationConfig
    ): Effect.Effect<
        SwarmInitOptions,
        never,
        SwarmParticipationDefaultsService
    > {
        return Effect.gen({ self: this }, function* () {
            const defaults = yield* SwarmParticipationDefaultsService
            const mesh = yield* this.meshAddress()
            return {
                ListenAddr: `${mesh ?? '127.0.0.1'}:2377`,
                AdvertiseAddr: `${cfg.advertiseAddr ?? defaults.advertiseAddr ?? mesh ?? '127.0.0.1'}:2377`,
                ...(mesh === null ? {} : { DataPathAddr: mesh }),
            }
        })
    }

    /**
     * The policy actually applied, defending two invariants even for legacy or env-derived configs:
     * a node that FOUNDED the cluster is its only manager, so `worker` would leave the swarm with no
     * manager (clamped to `auto`), and a cluster whose only manager is this node can never be drained.
     */
    private policyFor(
        cfg: SwarmParticipationConfig,
        snapshot: ClusterSnapshot
    ): Effect.Effect<Policy> {
        return Effect.gen(function* () {
            if (cfg.mode === 'create' && cfg.policy === 'worker') {
                yield* Effect.logWarning(
                    "Swarm policy 'worker' is impossible for a founding node (it would leave the new cluster with no manager) — using 'auto' instead"
                )
                return 'auto' as const
            }
            if (cfg.policy === 'manager' && snapshot.managerCount <= 1) {
                yield* Effect.logWarning(
                    `Swarm policy 'manager' (dedicated, drained) is impossible while this node is the only manager (managers=${String(snapshot.managerCount)}) — using 'auto' instead`
                )
                return 'auto' as const
            }
            return cfg.policy
        })
    }

    /** Role, availability (active for mixed/worker, drain for a dedicated master) and the ingress label. */
    private applyPolicy(
        snapshot: ClusterSnapshot,
        policy: Policy
    ): Effect.Effect<void, never, DockerEngine> {
        return Effect.gen(function* () {
            const docker = yield* DockerEngine
            const engineNodeId = snapshot.localNode.nodeId
            if (engineNodeId === 'unknown' || engineNodeId === '') {
                return yield* Effect.logWarning(
                    'Cannot apply swarm policy — local engine node id unknown'
                )
            }
            const desired =
                policy === 'worker'
                    ? {
                          role: 'worker' as const,
                          availability: 'active' as const,
                      }
                    : policy === 'manager'
                      ? {
                            role: 'manager' as const,
                            availability: 'drain' as const,
                        }
                      : {
                            role: 'manager' as const,
                            availability: 'active' as const,
                        }

            const node = yield* docker.swarmNodes.inspect(engineNodeId)
            const currentRole = resolveSwarmNodeRole(node)
            const currentAvailability = node.Spec.Availability
            const effectiveAvailability =
                currentAvailability === 'pause' ||
                currentAvailability === 'drain'
                    ? currentAvailability
                    : 'active'
            const roleChanged = currentRole !== desired.role
            const availabilityChanged =
                effectiveAvailability !== desired.availability
            let version = node.Version.Index
            if (roleChanged || availabilityChanged) {
                yield* docker.swarmNodes.updateRoleAvailability(
                    engineNodeId,
                    version,
                    desired
                )
                yield* Effect.logInfo(
                    `Applied swarm policy ${policy}: role=${desired.role}, availability=${desired.availability}${roleChanged ? ' (promoted/demoted)' : ''}${availabilityChanged ? ' (drained/undrained)' : ''} — node ${engineNodeId}`
                )
                version = (yield* docker.swarmNodes.inspect(engineNodeId))
                    .Version.Index
            }
            const currentLabels = node.Spec.Labels
            const labels = withIngress(
                withPlatformRole(currentLabels, platformRoleForPolicy(policy)),
                desired.role === 'manager' ? true : null
            )
            if (JSON.stringify(labels) !== JSON.stringify(currentLabels)) {
                yield* docker.swarmNodes.updateLabels(
                    engineNodeId,
                    version,
                    labels
                )
            }
        }).pipe(
            Effect.catch((error) =>
                Effect.logWarning(
                    `Swarm policy application skipped: ${error.message}`
                )
            )
        )
    }

    private persistSnapshot(
        snapshot: ClusterSnapshot
    ): Effect.Effect<void, never, ClusterNodeRepository> {
        return Effect.gen(function* () {
            const clusterNode = yield* ClusterNodeRepository
            // The JOIN TOKENS are not persisted: nothing reads them back, and a plaintext copy in
            // local SQLite is a cluster-admin secret at rest for no benefit. Grants read them from
            // the engine at the moment they are issued.
            return yield* clusterNode.upsertFromSnapshot(snapshot)
        }).pipe(
            Effect.flatMap((row) =>
                Effect.logInfo(
                    `Cluster node state persisted (swarmRole=${row.swarmRole ?? 'n/a'})`
                )
            ),
            Effect.catch((error) =>
                Effect.logWarning(
                    `Cluster node state persistence skipped: ${error.message}`
                )
            )
        )
    }

    /** The preconditions of `mode=join`, checked BEFORE a lone cluster is left. Returns the token. */
    private validatedJoinToken(
        cfg: SwarmParticipationConfig
    ): Effect.Effect<string, SwarmInvalid> {
        return Effect.gen(function* () {
            if (cfg.joinAddrs.length === 0) {
                return yield* Effect.fail(
                    new SwarmInvalid({
                        reason: 'Swarm participation mode=join requires at least one control-plane address (joinAddrs)',
                    })
                )
            }
            if (!cfg.joinToken) {
                return yield* Effect.fail(
                    new SwarmInvalid({
                        reason: "Swarm participation mode=join requires the cluster's join token — get it from the founding node (Cluster page) and set it here",
                    })
                )
            }
            return cfg.joinToken
        })
    }

    private joinExisting(
        cfg: SwarmParticipationConfig
    ): Effect.Effect<
        ClusterSnapshot,
        ParticipationError,
        SwarmCluster | DockerEngine | SwarmParticipationDefaultsService
    > {
        return Effect.gen({ self: this }, function* () {
            const cluster = yield* SwarmCluster
            const joinToken = yield* this.validatedJoinToken(cfg)
            yield* Effect.logInfo(
                `Swarm participation: joining existing cluster at ${cfg.joinAddrs.join(', ') || 'configured addrs'} (policy=${cfg.policy})`
            )
            yield* cluster.joinCluster({
                joinToken,
                remoteAddrs: cfg.joinAddrs,
                meshAddress: yield* this.meshAddress(),
            })
            return yield* cluster.waitForActiveCluster()
        })
    }

    private createNew(
        cfg: SwarmParticipationConfig
    ): Effect.Effect<
        ClusterSnapshot,
        ParticipationError,
        SwarmCluster | DockerEngine | SwarmParticipationDefaultsService
    > {
        return Effect.gen({ self: this }, function* () {
            const cluster = yield* SwarmCluster
            yield* Effect.logInfo(
                `Swarm participation: creating a new cluster (policy=${cfg.policy})`
            )
            // `Effect.gen({ self: this })` binds `this` for this body, which is what the rule cannot
            // see: the callback is never detached from its object.
            return yield* cluster.ensureCluster(yield* this.initOptions(cfg))
        })
    }

    converge(): Effect.Effect<
        ClusterSnapshot,
        ParticipationError,
        SwarmParticipationPorts
    > {
        return Effect.gen({ self: this }, function* () {
            const defaults = yield* SwarmParticipationDefaultsService
            const cluster = yield* SwarmCluster
            const docker = yield* DockerEngine
            const cfg = yield* this.effectiveConfig()
            if (defaults.swarmManaged === false) {
                yield* Effect.logInfo(
                    'Swarm convergence skipped — the deployment owns every platform service (no swarm in this profile)'
                )
                return yield* cluster.getLocalClusterSnapshot()
            }
            const info = yield* docker.swarmCluster.info()
            if (info.LocalNodeState === 'active') {
                // The active cluster is a LONE node the platform auto-founded at boot (one node, one
                // manager), which is safe to leave when the operator actually wants to join a fleet.
                const current = yield* cluster.getLocalClusterSnapshot()
                const loneAutoFounded =
                    current.nodeCount <= 1 && current.managerCount <= 1
                if (cfg.mode === 'join' && loneAutoFounded) {
                    // Validate the target BEFORE leaving: a failed join after leaving would strand
                    // the node with no cluster at all.
                    yield* this.validatedJoinToken(cfg)
                    yield* Effect.logWarning(
                        "Swarm participation switched to 'join' — leaving the lone auto-founded cluster before joining the target one"
                    )
                    yield* docker.swarmCluster.leave(true)
                } else {
                    yield* this.applyPolicy(
                        current,
                        yield* this.policyFor(cfg, current)
                    )
                    // The engine is the source of truth: report and persist what it says NOW, not
                    // the snapshot read before the policy write (which may have been refused).
                    const after = yield* cluster.getLocalClusterSnapshot()
                    yield* this.persistSnapshot(after)
                    return after
                }
            }
            const snapshot =
                cfg.mode === 'join'
                    ? yield* this.joinExisting(cfg)
                    : yield* this.createNew(cfg)
            yield* this.applyPolicy(
                snapshot,
                yield* this.policyFor(cfg, snapshot)
            )
            const after = yield* cluster.getLocalClusterSnapshot()
            yield* this.persistSnapshot(after)
            return after
        })
    }

    view(): Effect.Effect<
        SwarmConfigView,
        LocalDatabaseError,
        SwarmParticipationPorts
    > {
        return Effect.gen({ self: this }, function* () {
            const cluster = yield* SwarmCluster
            const docker = yield* DockerEngine
            const cfg = yield* this.effectiveConfig()
            const done = yield* this.setupDone()
            const info = yield* docker.swarmCluster
                .info()
                .pipe(Effect.catch(() => Effect.succeed(null)))
            const active = info?.LocalNodeState === 'active'
            let role = 'none'
            let availability = ''
            let nodeCount = 0
            let managerCount = 0
            if (active) {
                const snapshot = yield* cluster
                    .getLocalClusterSnapshot()
                    .pipe(Effect.catch(() => Effect.succeed(null)))
                role = snapshot?.localNode.swarmRole ?? 'none'
                availability = snapshot?.localNode.availability ?? 'active'
                nodeCount = snapshot?.nodeCount ?? 0
                managerCount = snapshot?.managerCount ?? 0
            }
            return swarmConfigViewSchema.parse({
                // The persisted join token is a cluster-admin secret: never echoed, applied server-side.
                participation: { ...cfg, joinToken: null },
                setupDone: done,
                engineState: info?.LocalNodeState ?? 'unknown',
                role,
                availability,
                nodeCount,
                managerCount,
                resolveNote: resolveNote(cfg, done, active, role),
                policies: POLICY_DOCUMENTS,
            })
        })
    }

    applyConfig(
        input: SwarmParticipationInput
    ): Effect.Effect<
        SwarmConfigView,
        ParticipationError,
        SwarmParticipationPorts
    > {
        return Effect.gen({ self: this }, function* () {
            const nodeConfig = yield* NodeConfigRepository
            const parsed = swarmParticipationInputSchema.parse(input)
            const current = yield* this.effectiveConfig()
            const merged = swarmParticipationSchema.parse({
                mode: parsed.mode ?? current.mode,
                policy: parsed.policy ?? current.policy,
                advertiseAddr: parsed.advertiseAddr ?? current.advertiseAddr,
                joinToken: parsed.joinToken ?? current.joinToken,
                joinAddrs:
                    parsed.joinAddrs.length > 0
                        ? parsed.joinAddrs
                        : current.joinAddrs,
            })
            const issues = swarmParticipationIssues(merged)
            if (issues.length > 0)
                return yield* Effect.fail(
                    new SwarmInvalid({
                        reason: issues.map((issue) => issue.message).join(' '),
                    })
                )

            const existing = yield* nodeConfig.find()
            yield* nodeConfig.upsert({
                ...(existing ?? {
                    nodeId: 'pending',
                    strategy: 'local' as const,
                    updatedAt: new Date().toISOString(),
                    setupState: 'not_started' as const,
                }),
                swarmConfig: merged,
            })
            if (yield* this.setupDone()) {
                // Surface a failed convergence: reporting the persisted view as
                // "applied" while the engine refused the change is the lie this
                // procedure used to tell (CLUSTER-013). The config is persisted, so
                // the operator can fix the cause and retry idempotently.
                yield* this.converge()
            } else {
                yield* Effect.logInfo(
                    'Swarm config persisted — convergence deferred until setup completes'
                )
            }
            return yield* this.view()
        })
    }
}

const roleNoun = (role: string, cfg: SwarmParticipationConfig): string => {
    if (cfg.policy === 'worker' || role === 'worker') return 'worker'
    return role === 'manager' ? 'manager' : 'node'
}

/** The panel's one-line explanation, from the persisted config plus the live engine state. */
const resolveNote = (
    cfg: SwarmParticipationConfig,
    done: boolean,
    active: boolean,
    role: string
): string => {
    if (!done)
        return 'Setup is not complete — the swarm decision is made during setup. Until then, platforms services are not scheduled on this node.'
    if (!active)
        return 'Setup complete, but the engine is not swarm-active yet. Convergence runs on boot — or trigger it from this panel.'
    const policyLabel =
        cfg.policy === 'auto'
            ? 'mixed master + worker'
            : cfg.policy === 'manager'
              ? 'dedicated master (drained)'
              : 'worker'
    return `Engine active — this node is a ${roleNoun(role, cfg)} (${policyLabel}).`
}

/** The swarm DECISION layer: how THIS node participates in the cluster, decided at setup and editable later. */
export class SwarmParticipation extends Context.Service<
    SwarmParticipation,
    SwarmParticipationShape
>()('swarm/SwarmParticipation') {
    /** The implementation: it owns every member body and yields its collaborators. */
    static readonly live = SwarmParticipationImpl

    /** Nothing to wire: each method yields the services it needs. */
    static readonly layer: Layer.Layer<SwarmParticipation> = Layer.succeed(
        SwarmParticipation,
        new SwarmParticipation.live()
    )
}

import { join } from 'node:path'

import { ConfigService } from '@nestjs/config'

import { openWebSocketConnection } from '@deployer/mesh-client'
import { createModuleContext, serviceLifecycle } from '@deployer/nest-effect'

import {
    type NodeAgentEnv,
    resolveAdvertisedAddress,
    resolveAgentTtlMs,
    resolveCallTimeoutMs,
    resolveDataDir,
    resolveDeclaredAddresses,
    resolveDoorImage,
    resolveGossipFanout,
    resolveRelayForwarder,
    resolveRelaySettings,
    resolveStunServers,
    resolveSwarmCidr,
    resolveWireguardPort,
} from '../../config/node-agent.env'
import { AgentLocalModule } from '../../local/agent-local.module'
import { LastGoodIngressStore } from '../../local/last-good-ingress-store/last-good-ingress-store'
import { SwarmCredential } from '../../local/swarm-credential/swarm-credential'
import {
    DockerEngine,
    DockerSocket,
    SocketDockerEngine,
} from '../../network/doors/docker-engine/docker-engine'
import { DoorConverger } from '../../network/doors/door-converger/door-converger'
import {
    DoorAddresses,
    DoorsTick,
} from '../../network/doors/doors-tick/doors-tick.service'
import { DoorImage } from '../../network/doors/doors.setting'
import { EgressExecutor } from '../../network/egress/egress-executor.service'
import { HostCommands } from '../../network/host-commands.port'
import { RelayForwarder } from '../../network/relay-forwarder/relay-forwarder'
import { WireguardDriver } from '../../network/wireguard/wireguard.service'
import { WireguardPaths } from '../../network/wireguard-paths.port'
import {
    OverlaySettings,
    WireguardTick,
} from '../../network/wireguard-tick/wireguard-tick.service'
import { NodeMetricsController } from '../../observability/metrics.controller'
import { NodeAgentObservabilityModule } from '../../observability/observability.module'
import { IngressLastGood } from '../ingress-last-good/ingress-last-good.service'
import { LastGoodIngressController } from '../ingress-last-good/last-good-ingress.controller'
import { NodeDoorController } from '../node/node-door.controller'
import { ProbeController } from '../node/probe.controller'
import { ImageBlobStore } from '../node/services/image-blob-store.service'
import { ImageDistribution } from '../node/services/image-distribution.service'
import { NodeProbe } from '../node/services/node-probe/node-probe.service'
import { NodeStatus } from '../node/services/node-status/node-status.service'
import { SealedSecrets } from '../node/services/sealed-secrets.service'

import { AccessController } from './controllers/access.controller'
import { DirectoryController } from './controllers/directory.controller'
import { EgressController } from './controllers/egress.controller'
import { ImagesController } from './controllers/images.controller'
import { LogsController } from './controllers/logs.controller'
import { RelayController } from './controllers/relay.controller'
import { RosterController } from './controllers/roster.controller'
import { MeshDirectoryRepository } from './repositories/directory.repository'
import { AccessChecks } from './services/access-checks/access-checks.service'
import { AuditTrail } from './services/audit-trail/audit-trail.service'
import { MeshBroker } from './services/broker/broker.service'
import { CredentialRotation } from './services/credential-rotation/credential-rotation.service'
import { MeshDirectory } from './services/directory/directory.service'
import { FleetSecrets } from './services/fleet-secrets/fleet-secrets.service'
import { JoinTokens } from './services/join-tokens/join-tokens.service'
import { KeyHints } from './services/key-hints/key-hints.service'
import { LeaseSigner, leaseSignerOver } from './services/lease-signer.service'
import { MeshClock } from './services/mesh-clock.service'
import { MeshDns } from './services/mesh-dns/mesh-dns.service'
import { NodeLogs } from './services/node-logs/node-logs.service'
import { PendingSeeds } from './services/pending-seeds.service'
import { PlatformSecretOps } from './services/platform-secret-ops/platform-secret-ops.service'
import { PlatformSecretSync } from './services/platform-secret-sync/platform-secret-sync.service'
import { MeshRelay } from './services/relay/relay.service'
import { RelaySettings } from './services/relay-settings.service'
import {
    ReplicaLinks,
    replicaLinksOver,
} from './services/replica-links/replica-links.service'
import { RosterAuthority } from './services/roster-authority.service'
import { RosterCheckpoints } from './services/roster-checkpoints.service'
import {
    AdvertisedAddress,
    GossipSettings,
    RosterGossip,
} from './services/roster-gossip/roster-gossip.service'
import { RosterQuorum } from './services/roster-quorum/roster-quorum.service'
import { SettingSigner } from './services/setting-signer.service'

/** How long a direct grant lives: long enough to open a link, short enough that a dead replica's grant dies with it. */
const LEASE_TTL_MS = 30_000

/**
 * A test seam, and nothing else writes it. `bootAgent` sets it before the module graph is imported, so a boot spec can
 * make one agent's link to another fail while the rest of the mesh stays real (a partial partition cannot be built from
 * environment variables, and gossip makes every address symmetric by design).
 */
export { meshBootOverrides } from './mesh.boot-overrides'

/**
 * The mesh domain: the directory, the broker, the relay, the roster and what they run on.
 *
 * Every provider is a constant registered under its Effect tag, so the Effect runtime discovers it and a handler yields
 * what it needs from `effect/context`. The node's own state (its store, identity and credential) comes from
 * `AgentLocalModule`, which this module imports. The providers built here are the ones that must read the credential
 * at the moment they connect, not at boot: a node that joins a swarm changes it.
 */
export class MeshDomainModule extends createModuleContext({
    imports: [AgentLocalModule, NodeAgentObservabilityModule],
    controllers: [
        NodeMetricsController,
        AccessController,
        DirectoryController,
        EgressController,
        ImagesController,
        LogsController,
        RelayController,
        RosterController,
        NodeDoorController,
        ProbeController,
        LastGoodIngressController,
    ],
    providers: [
        {
            provide: MeshDirectoryRepository,
            useClass: MeshDirectoryRepository.live,
        },
        { provide: MeshClock, useClass: MeshClock.live },
        { provide: KeyHints, useClass: KeyHints.live },
        { provide: MeshDns, useClass: MeshDns.live },
        { provide: MeshDirectory, useClass: MeshDirectory.live },
        { provide: MeshBroker, useClass: MeshBroker.live },
        { provide: MeshRelay, useClass: MeshRelay.live },
        {
            provide: RelaySettings,
            inject: [ConfigService],
            useFactory: (config: ConfigService<NodeAgentEnv, true>) => ({
                ...resolveRelaySettings({
                    MESH_RELAY_MAX_HOPS: config.get('MESH_RELAY_MAX_HOPS', {
                        infer: true,
                    }),
                    MESH_RELAY_NEXT_HOP_ATTEMPTS: config.get(
                        'MESH_RELAY_NEXT_HOP_ATTEMPTS',
                        { infer: true }
                    ),
                    MESH_RELAY_UNREACHABLE_MS: config.get(
                        'MESH_RELAY_UNREACHABLE_MS',
                        { infer: true }
                    ),
                }),
                callTimeoutMs: resolveCallTimeoutMs({
                    NODE_AGENT_CALL_TIMEOUT_MS: config.get(
                        'NODE_AGENT_CALL_TIMEOUT_MS',
                        { infer: true }
                    ),
                }),
            }),
        },
        { provide: NodeLogs, useClass: NodeLogs.live },
        { provide: AuditTrail, useClass: AuditTrail.live },
        { provide: RosterGossip, useClass: RosterGossip.live },
        { provide: RosterAuthority, useClass: RosterAuthority.live },
        { provide: RosterQuorum, useClass: RosterQuorum.live },
        { provide: RosterCheckpoints, useClass: RosterCheckpoints.live },
        { provide: SettingSigner, useClass: SettingSigner.live },
        {
            provide: LastGoodIngressStore,
            inject: [ConfigService],
            useFactory: (config: ConfigService<NodeAgentEnv, true>) =>
                new LastGoodIngressStore.live(
                    join(
                        resolveDataDir({
                            NODE_AGENT_DATA_DIR: config.get(
                                'NODE_AGENT_DATA_DIR',
                                { infer: true }
                            ),
                        }),
                        'last-good-ingress'
                    )
                ),
        },
        { provide: IngressLastGood, useClass: IngressLastGood.live },
        { provide: FleetSecrets, useClass: FleetSecrets.live },
        { provide: PlatformSecretSync, useClass: PlatformSecretSync.live },
        { provide: PlatformSecretOps, useClass: PlatformSecretOps.live },
        { provide: PendingSeeds, useClass: PendingSeeds.live },
        { provide: JoinTokens, useClass: JoinTokens.live },
        { provide: CredentialRotation, useClass: CredentialRotation.live },
        { provide: AccessChecks, useClass: AccessChecks.live },
        { provide: NodeStatus, useClass: NodeStatus.live },
        { provide: NodeProbe, useClass: NodeProbe.live },
        { provide: SealedSecrets, useClass: SealedSecrets.live },
        {
            // The digest-addressed blobs live on the node's data volume, beside its store and socket.
            provide: ImageBlobStore,
            inject: [ConfigService],
            useFactory: (config: ConfigService<NodeAgentEnv, true>) =>
                new ImageBlobStore.live(
                    resolveDataDir({
                        NODE_AGENT_DATA_DIR: config.get('NODE_AGENT_DATA_DIR', {
                            infer: true,
                        }),
                    })
                ),
        },
        { provide: ImageDistribution, useClass: ImageDistribution.live },
        { provide: DockerSocket, useClass: DockerSocket.live },
        {
            provide: DockerEngine,
            inject: [DockerSocket],
            useFactory: (socket: DockerSocket['Service']) =>
                SocketDockerEngine.live(socket.socketPath),
        },
        { provide: DoorConverger, useClass: DoorConverger.live },
        { provide: DoorAddresses, useClass: DoorAddresses.live },
        {
            // The image is the deployment's, not the setting's: `DoorsTick` refuses a plan that names another one.
            provide: DoorImage,
            inject: [ConfigService],
            useFactory: (config: ConfigService<NodeAgentEnv, true>) => ({
                image: resolveDoorImage({
                    NODE_AGENT_DOOR_IMAGE: config.get('NODE_AGENT_DOOR_IMAGE', {
                        infer: true,
                    }),
                }),
            }),
        },
        { provide: DoorsTick, useClass: DoorsTick.live },
        // The kernel side of the mesh: the WireGuard driver and the port it runs host commands through.
        { provide: HostCommands, useClass: HostCommands.live },
        // C10/B03: the host firewall executor. It owns the reconcile loop, so the module binds its
        // lifecycle next to the tag; the loop reads the labelled workloads from Docker and converges.
        { provide: EgressExecutor, useClass: EgressExecutor.live },
        serviceLifecycle(EgressExecutor),
        { provide: WireguardPaths, useClass: WireguardPaths.live },
        { provide: WireguardDriver, useValue: WireguardDriver.kernel },
        {
            provide: OverlaySettings,
            inject: [ConfigService],
            useFactory: (config: ConfigService<NodeAgentEnv, true>) => ({
                listenPort: resolveWireguardPort({
                    MESH_WIREGUARD_PORT: config.get('MESH_WIREGUARD_PORT', {
                        infer: true,
                    }),
                }),
                declared: resolveDeclaredAddresses({
                    MESH_DECLARED_ADDRESSES: config.get(
                        'MESH_DECLARED_ADDRESSES',
                        { infer: true }
                    ),
                }),
                stunServers: resolveStunServers({
                    MESH_STUN_SERVERS: config.get('MESH_STUN_SERVERS', {
                        infer: true,
                    }),
                }),
                relayForwarder: resolveRelayForwarder({
                    MESH_RELAY_FORWARDER: config.get('MESH_RELAY_FORWARDER', {
                        infer: true,
                    }),
                }),
            }),
        },
        { provide: RelayForwarder, useClass: RelayForwarder.live },
        { provide: WireguardTick, useClass: WireguardTick.live },
        {
            provide: AdvertisedAddress,
            inject: [ConfigService],
            useFactory: (config: ConfigService<NodeAgentEnv, true>) => ({
                address: resolveAdvertisedAddress({
                    MESH_ADVERTISE_URL: config.get('MESH_ADVERTISE_URL', {
                        infer: true,
                    }),
                }),
            }),
        },
        {
            provide: GossipSettings,
            inject: [ConfigService],
            useFactory: (config: ConfigService<NodeAgentEnv, true>) => ({
                fanout: resolveGossipFanout({
                    MESH_GOSSIP_FANOUT: config.get('MESH_GOSSIP_FANOUT', {
                        infer: true,
                    }),
                }),
                callTimeoutMs: resolveCallTimeoutMs({
                    NODE_AGENT_CALL_TIMEOUT_MS: config.get(
                        'NODE_AGENT_CALL_TIMEOUT_MS',
                        { infer: true }
                    ),
                }),
                agentTtlMs: resolveAgentTtlMs({
                    MESH_AGENT_TTL_MS: config.get('MESH_AGENT_TTL_MS', {
                        infer: true,
                    }),
                }),
            }),
        },
        {
            provide: ReplicaLinks,
            inject: [SwarmCredential, ConfigService],
            useFactory: (
                credential: SwarmCredential['Service'],
                config: ConfigService<NodeAgentEnv, true>
            ) =>
                replicaLinksOver(
                    (replica) =>
                        openWebSocketConnection({
                            url: replica.address,
                            credential: credential.current(),
                        }),
                    {
                        swarmCidr: resolveSwarmCidr({
                            MESH_SWARM_CIDR: config.get('MESH_SWARM_CIDR', {
                                infer: true,
                            }),
                        }),
                    }
                ),
        },
        {
            provide: LeaseSigner,
            inject: [SwarmCredential],
            useFactory: (credential: SwarmCredential['Service']) =>
                leaseSignerOver({
                    secret: () => credential.current(),
                    ttlMs: LEASE_TTL_MS,
                }),
        },
    ],
    exports: [MeshDirectory, MeshDirectoryRepository, MeshClock],
}) {}

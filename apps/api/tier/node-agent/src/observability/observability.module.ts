import { Global } from '@nestjs/common'
import { ConfigService } from '@nestjs/config'
import { Effect } from 'effect'

import { openWebSocketConnection } from '@deployer/mesh-client'
import { createModuleContext, EffectHost } from '@deployer/nest-effect'
import {
    SERVICE_READINESS,
    type ServiceReadinessPort,
} from '@deployer/shared/server'

import { type NodeAgentEnv, wireguardEnabled } from '../config/node-agent.env'
import { AgentLocalModule } from '../local/agent-local.module'
import { SwarmCredential } from '../local/swarm-credential/swarm-credential'
import { meshBootOverrides } from '../modules/mesh/mesh.boot-overrides'
import {
    AgentLinkFactory,
    agentLinkFactoryOver,
} from '../modules/mesh/services/agent-link-factory.service'
import { AgentLoad } from '../modules/mesh/services/agent-load/agent-load.service'
import { NodeAgents } from '../modules/mesh/services/node-agents/node-agents.service'
import { RelayMetrics } from '../modules/mesh/services/relay-metrics.service'
import {
    DockerEngine,
    DockerSocket,
    SocketDockerEngine,
} from '../network/doors/docker-engine/docker-engine'
import { HostCommands } from '../network/host-commands.port'
import { WireguardDriver } from '../network/wireguard/wireguard.service'
import { WireguardPaths } from '../network/wireguard-paths.port'

import { AgentMetrics } from './agent-metrics.service'
import { NodeMetrics } from './node-metrics.service'
import { NodeReadiness } from './node-readiness.service'

type Config = ConfigService<NodeAgentEnv, true>

/**
 * Readiness, metrics and spans: the agent's operational surface.
 *
 * ── WHY THIS MODULE BINDS `SERVICE_READINESS` ───────────────────────────────
 * The shared health controller reads that port, and the agent used to import
 * `PreflightModule` with no dependencies, which answered "ready" forever. An agent
 * *does* have dependencies — its store, Docker when it converges doors, WireGuard
 * when it owns the interface — so this module binds the port to `NodeReadiness`
 * instead. Exactly one provider means the route and nothing else decides the answer.
 *
 * Global so the health controller (in its own imported module) can inject the port.
 */
export class NodeAgentObservabilityModule extends createModuleContext({
    // The readiness and metrics probes read the store and the engine; the modules that
    // own those providers are imported here so the requirements stay visible.
    imports: [AgentLocalModule],
    controllers: [],
    providers: [
        { provide: AgentMetrics, useClass: AgentMetrics.live },
        {
            provide: AgentLoad,
            useFactory: () =>
                meshBootOverrides.agentLoad ?? new AgentLoad.live(),
        },
        {
            provide: NodeAgents,
            useFactory: () =>
                meshBootOverrides.nodeAgents?.(new NodeAgents.live()) ??
                new NodeAgents.live(),
        },
        {
            provide: AgentLinkFactory,
            inject: [SwarmCredential],
            useFactory: (credential: SwarmCredential['Service']) =>
                agentLinkFactoryOver((address) =>
                    openWebSocketConnection({
                        url: address,
                        credential: credential.current(),
                    })
                ),
        },
        { provide: RelayMetrics, useClass: RelayMetrics.live },
        { provide: DockerSocket, useClass: DockerSocket.live },
        {
            provide: DockerEngine,
            inject: [DockerSocket],
            useFactory: (socket: DockerSocket['Service']) =>
                SocketDockerEngine.live(socket.socketPath),
        },
        { provide: WireguardDriver, useValue: WireguardDriver.kernel },
        {
            provide: NodeReadiness,
            inject: [ConfigService],
            useFactory: (config: Config) =>
                new NodeReadiness.live({
                    wireguardEnabled: wireguardEnabled({
                        MESH_WIREGUARD_ENABLED: config.get(
                            'MESH_WIREGUARD_ENABLED',
                            { infer: true }
                        ),
                    }),
                }),
        },
        { provide: NodeMetrics, useClass: NodeMetrics.live },
        { provide: HostCommands, useValue: new HostCommands.live() },
        { provide: WireguardPaths, useValue: new WireguardPaths.live() },
        {
            provide: SERVICE_READINESS,
            inject: [EffectHost],
            // The health controller is a Promise edge. `isReady` never throws: a readiness probe that
            // fails the request makes an orchestrator restart a node that is merely waiting.
            useFactory: (
                host: EffectHost['Service']
            ): ServiceReadinessPort => ({
                isReady: () =>
                    host
                        .runUnwrapped(
                            Effect.flatMap(NodeReadiness, (readiness) =>
                                readiness.check()
                            )
                        )
                        .then((report) => report.ready)
                        .catch(() => false),
            }),
        },
    ],
    exports: [
        AgentMetrics,
        AgentLoad,
        NodeAgents,
        RelayMetrics,
        AgentLinkFactory,
        NodeReadiness,
        NodeMetrics,
        HostCommands,
        WireguardPaths,
        SERVICE_READINESS,
    ],
}) {}

Global()(NodeAgentObservabilityModule)

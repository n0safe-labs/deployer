import { Global } from '@nestjs/common'
import { ConfigService } from '@nestjs/config'
import { Effect } from 'effect'

import { createModuleContext, EffectHost } from '@deployer/nest-effect'
import {
    SERVICE_READINESS,
    type ServiceReadinessPort,
} from '@deployer/shared/server'

import {
    type NodeAgentEnv,
    wireguardEnabled,
} from '../config/node-agent.env'

import { AgentMetrics } from './agent-metrics.service'
import { NodeMetricsController } from './metrics.controller'
import { NodeMetrics } from './node-metrics.service'
import { HostCommands, WireguardPaths } from '../network/wireguard.service'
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
    controllers: [NodeMetricsController],
    providers: [
        { provide: AgentMetrics, useClass: AgentMetrics.live },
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
        NodeReadiness,
        NodeMetrics,
        HostCommands,
        WireguardPaths,
        SERVICE_READINESS,
    ],
}) {}

Global()(NodeAgentObservabilityModule)

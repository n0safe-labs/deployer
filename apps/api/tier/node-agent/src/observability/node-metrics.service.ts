import { Context, Effect } from 'effect'

import { AgentStore } from '../local/agent-store/agent-store'
import { AgentLoad } from '../modules/mesh/services/agent-load/agent-load.service'
import { NodeAgents } from '../modules/mesh/services/node-agents/node-agents.service'
import {
    type RelayCounters,
    RelayMetrics,
} from '../modules/mesh/services/relay-metrics.service'
import { DockerEngine } from '../network/doors/docker-engine/docker-engine'
import { HostCommands } from '../network/host-commands.port'
import { WireguardDriver } from '../network/wireguard/wireguard.service'
import { WireguardPaths } from '../network/wireguard-paths.port'

import {
    AgentMetrics,
    AUDIT_COUNTERS,
    type MetricCounter,
} from './agent-metrics.service'
import { NodeReadiness } from './node-readiness.service'

/**
 * The `/metrics` body: the agent's counters and the gauges an operator watches,
 * in the Prometheus text exposition format.
 *
 * Every series name and label value here is a constant in this file (or in
 * {@link AUDIT_COUNTERS}). Nothing is keyed by a peer, a service, a key or a
 * span id, so the series count is fixed for the life of the process.
 */

const RELAY_SERIES: readonly (readonly [keyof RelayCounters, string])[] = [
    ['forwarded', 'forwarded'],
    ['noRoute', 'no_route'],
    ['unreachable', 'unreachable'],
    ['udpRelayed', 'udp_relayed'],
    ['udpDropped', 'udp_dropped'],
]

export type NodeMetricsShape = {
    readonly render: () => Effect.Effect<
        string,
        never,
        | RelayMetrics
        | NodeAgents
        | AgentLoad
        | AgentMetrics
        | NodeReadiness
        | AgentStore
        | DockerEngine
        | HostCommands
        | WireguardDriver
        | WireguardPaths
    >
}

export class NodeMetrics extends Context.Service<
    NodeMetrics,
    NodeMetricsShape
>()('node-agent/NodeMetrics') {
    static readonly live = class NodeMetricsImpl implements NodeMetricsShape {
        render() {
            return Effect.gen(function* () {
                const relay = yield* (yield* RelayMetrics).snapshot()
                const audit = yield* (yield* AgentMetrics).snapshot()
                const readiness = yield* (yield* NodeReadiness).check()
                const peers = yield* (yield* NodeAgents).known()
                const load = (yield* AgentLoad).sample()

                const lines: string[] = [
                    '# HELP node_agent_ready 1 when every dependency this node uses is up.',
                    '# TYPE node_agent_ready gauge',
                    `node_agent_ready ${readiness.ready ? '1' : '0'}`,
                    '# HELP node_agent_readiness_check Result of one readiness probe (only probes this node uses).',
                    '# TYPE node_agent_readiness_check gauge',
                    ...readiness.checks.map(
                        (check) =>
                            `node_agent_readiness_check{check="${check.check}"} ${check.ready ? '1' : '0'}`
                    ),
                    '# HELP node_agent_relay_total Calls the mesh relay could not answer directly.',
                    '# TYPE node_agent_relay_total counter',
                    ...RELAY_SERIES.map(
                        ([counter, outcome]) =>
                            `node_agent_relay_total{outcome="${outcome}"} ${String(relay[counter])}`
                    ),
                    '# HELP node_agent_audit_events_total Signed audit entries appended, by kind.',
                    '# TYPE node_agent_audit_events_total counter',
                    ...(
                        Object.values(
                            AUDIT_COUNTERS
                        ) as readonly MetricCounter[]
                    ).map(
                        (counter) =>
                            `node_agent_audit_events_total{kind="${counter}"} ${String(audit[counter])}`
                    ),
                    '# HELP node_agent_peers Mesh members this agent knows.',
                    '# TYPE node_agent_peers gauge',
                    `node_agent_peers ${String(peers.length)}`,
                    '# HELP node_agent_open_streams Streams the relay is forwarding right now.',
                    '# TYPE node_agent_open_streams gauge',
                    `node_agent_open_streams ${String(load.openStreams)}`,
                    '# HELP node_agent_event_loop_lag_ms Mean event-loop delay of the last window.',
                    '# TYPE node_agent_event_loop_lag_ms gauge',
                    `node_agent_event_loop_lag_ms ${String(load.eventLoopLagMs)}`,
                    '# HELP node_agent_process_uptime_seconds Process uptime.',
                    '# TYPE node_agent_process_uptime_seconds gauge',
                    `node_agent_process_uptime_seconds ${String(process.uptime())}`,
                ]
                // A trailing newline is part of the format; an exporter rejects a body without it.
                return `${lines.join('\n')}\n`
            })
        }
    }
}

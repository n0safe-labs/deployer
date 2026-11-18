import { Context, Effect } from 'effect'

import type { RosterEventKind } from '@deployer/node-agent-contracts'

/**
 * The agent's own Prometheus counters.
 *
 * ── BOUNDED CARDINALITY ──────────────────────────────────────────────────────
 * A counter is identified by a compile-time name, never by a peer id, a service
 * name or a key: the union below is the whole series set. A metric whose label
 * came from network input is how a fleet fills a Prometheus with dead series;
 * the per-peer questions belong on `node.status` (bounded by the roster) and in
 * spans (bounded by the request), not here.
 *
 * The relay's counters stay on `RelayMetrics` (they predate this and are also on
 * `node.status`); `NodeMetrics` renders both in one format.
 */
export const AUDIT_COUNTERS = {
    'setting.write': 'audit_setting_write',
    'setting.delete': 'audit_setting_delete',
    'member.join': 'audit_member_join',
    'member.leave': 'audit_member_block',
    'member.unblock': 'audit_member_unblock',
    'credential.rotate': 'audit_credential_rotate',
    'admission.issue': 'audit_admission_issue',
    'admission.redeem': 'audit_admission_redeem',
    'admission.revoke': 'audit_admission_revoke',
    'node.configure': 'audit_node_configure',
} as const satisfies Record<RosterEventKind, string>

export type AuditCounter =
    (typeof AUDIT_COUNTERS)[keyof typeof AUDIT_COUNTERS]

export type MetricCounter = AuditCounter

export type CounterSnapshot = Readonly<Record<MetricCounter, number>>

const ZERO: Record<MetricCounter, number> = {
    audit_setting_write: 0,
    audit_setting_delete: 0,
    audit_member_join: 0,
    audit_member_block: 0,
    audit_member_unblock: 0,
    audit_credential_rotate: 0,
    audit_admission_issue: 0,
    audit_admission_redeem: 0,
    audit_admission_revoke: 0,
    audit_node_configure: 0,
}

export type AgentMetricsShape = {
    readonly inc: (counter: MetricCounter) => Effect.Effect<void>
    readonly snapshot: () => Effect.Effect<CounterSnapshot>
}

/** Process-lifetime counters: "what has this agent done since it started", the same question `node.status` answers. */
export class AgentMetrics extends Context.Service<
    AgentMetrics,
    AgentMetricsShape
>()('node-agent/AgentMetrics') {
    static readonly live = class AgentMetricsImpl implements AgentMetricsShape {
        private readonly counters: { -readonly [K in MetricCounter]: number } = {
            ...ZERO,
        }

        inc(counter: MetricCounter) {
            return Effect.sync(() => {
                this.counters[counter] += 1
            })
        }

        snapshot() {
            return Effect.sync(() => ({ ...this.counters }))
        }
    }
}

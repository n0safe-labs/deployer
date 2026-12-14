import { Effect, Option } from 'effect'

import { nodeAgentLog } from '@/observability/log'

import {
    AgentMetrics,
    AUDIT_COUNTERS,
} from '../../../observability/agent-metrics.service'

import {
    type AuditEntryInput,
    AuditTrail,
} from './audit-trail/audit-trail.service'

/**
 * Appends one audit entry, best effort: the change itself already happened, and a
 * store that cannot take the entry is reported rather than turned into a failure of
 * the membership operation.
 *
 * The metric is incremented only after the entry landed, so `node_agent_audit_events_total`
 * is the number of entries this agent actually minted — a failed append is visible as
 * the absence of the increment plus the warning, not as a counter that lies.
 */
export const recordAudit = (entry: AuditEntryInput) =>
    Effect.gen(function* () {
        const audit = yield* AuditTrail
        const metrics = yield* AgentMetrics
        const appended = yield* audit.append(entry).pipe(Effect.option)
        if (Option.isNone(appended)) {
            nodeAgentLog.warn(
                `could not append the audit entry for ${entry.kind} ${entry.subject}`
            )
            return
        }
        yield* metrics.inc(AUDIT_COUNTERS[entry.kind])
    })

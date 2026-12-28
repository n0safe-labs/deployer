import { Context, Effect, Result } from 'effect'

import type { NodeConfigRepositoryShape } from '@deployer/node-state'
import {
    readNodeRecord,
    writeNodeRecord,
    type NodeRecord,
    type NodeRecordConfig,
    type NodeRecordOptions,
} from '@deployer/shared/core/modules/mesh/services/node-record.client'

import { planNodeConfigBackfill } from './node-config-backfill.planner'

type NodeConfigBackfillRepository = Pick<NodeConfigRepositoryShape, 'find'>

export type NodeConfigBackfillOutcome =
    | {
          readonly status: 'skipped'
          readonly reason:
              'local-unreadable' | 'no-local-config' | 'agent-unavailable'
          readonly fields: readonly []
      }
    | {
          readonly status: 'noop'
          readonly fields: readonly []
      }
    | {
          readonly status: 'applied'
          readonly fields: readonly string[]
      }
    | {
          readonly status: 'write-failed'
          readonly fields: readonly string[]
      }

export type NodeConfigBackfillShape = {
    /** Push missing local node config fields to the agent once, through the admin door. */
    readonly run: () => Effect.Effect<NodeConfigBackfillOutcome>
}

type BackfillReadAgent = (
    options: NodeRecordOptions
) => Effect.Effect<NodeRecord | null>

type BackfillWriteAgent = (
    patch: Partial<NodeRecordConfig>,
    options: NodeRecordOptions
) => Effect.Effect<NodeRecord | null>

/**
 * Orchestrator-side one-time backfill: the agent owns `agent.db`, but setup wrote the onboarding
 * row to `local.db` only. This copies fill-only-missing fields through the admin-only
 * `node.configure` procedure so the agent can publish the projection. Never logs secret or DSN
 * values; outcomes only name field keys.
 */
export class NodeConfigBackfillService extends Context.Service<
    NodeConfigBackfillService,
    NodeConfigBackfillShape
>()('orchestrator/NodeConfigBackfillService') {
    static readonly live = class implements NodeConfigBackfillShape {
        constructor(
            private readonly nodeConfig: NodeConfigBackfillRepository,
            private readonly readAgent: BackfillReadAgent = readNodeRecord,
            private readonly writeAgent: BackfillWriteAgent = writeNodeRecord
        ) {}

        run(): ReturnType<NodeConfigBackfillShape['run']> {
            return Effect.gen({ self: this }, function* () {
                const local = yield* Effect.result(this.nodeConfig.find())
                if (Result.isFailure(local))
                    return {
                        status: 'skipped',
                        reason: 'local-unreadable',
                        fields: [],
                    } as const
                if (local.success === null)
                    return {
                        status: 'skipped',
                        reason: 'no-local-config',
                        fields: [],
                    } as const

                const agent = yield* this.readAgent({ door: 'admin' }).pipe(
                    Effect.catch(() => Effect.succeed(null))
                )
                if (agent === null)
                    return {
                        status: 'skipped',
                        reason: 'agent-unavailable',
                        fields: [],
                    } as const

                const patch = planNodeConfigBackfill({
                    local: local.success,
                    agent,
                })
                const fields = Object.keys(patch)
                if (fields.length === 0)
                    return { status: 'noop', fields: [] } as const

                const written = yield* this.writeAgent(patch, {
                    door: 'admin',
                }).pipe(Effect.catch(() => Effect.succeed(null)))
                return written === null
                    ? ({ status: 'write-failed', fields } as const)
                    : ({ status: 'applied', fields } as const)
            })
        }
    }
}

import { Context, Effect } from 'effect'

import type { RegionFailoverDecisionRow } from '@deployer/nest-schema/global/fleet/region-failover-decision'
import type {
    DatabasePort,
    StorageFailure,
} from '@deployer/shared/core/modules/database/storage'
import {
    planCrossRegionFailover,
    planRegionPlacement,
    type RegionPlacementPlan,
} from '@deployer/swarm'

import { RegionFailoverDecisionRepository } from '../repositories/region-failover-decision.repository'

/** Where an operator finds the manual steps; planning never pretends to execute them. */
export const REGION_FAILOVER_RUNBOOK = 'docs/feature-wave/B05-dr-runbook.md'

export type RegionFailoverDecisionStatus =
    'planned' | 'refused' | 'executed' | 'failed'

export type RegionFailoverDecisionView = {
    readonly id: string
    readonly environmentId: string | null
    readonly projectId: string | null
    readonly fromRegion: string
    readonly toRegion: string | null
    readonly status: RegionFailoverDecisionStatus
    readonly code: string | null
    readonly reason: string | null
    readonly policy: Record<string, unknown>
    readonly decidedAt: string
    readonly createdAt: string
}

export type PlanRegionFailoverInput = {
    readonly environmentId?: string | null
    readonly projectId?: string | null
    readonly fromRegion: string
    readonly regions: readonly string[]
    readonly allowCrossRegionFailover?: boolean
    readonly availableRegions?: readonly string[]
    readonly healthyRegions?: readonly string[]
    readonly replicas?: number
}

export type RecordRegionFailoverDecisionInput = {
    readonly environmentId?: string | null
    readonly projectId?: string | null
    readonly fromRegion: string
    readonly toRegion?: string | null
    readonly status: RegionFailoverDecisionStatus
    readonly code?: string | null
    readonly reason?: string | null
    readonly policy?: Record<string, unknown>
    readonly decidedAt?: Date
}

export type RegionFailoverPlanResult = {
    readonly decision: RegionFailoverDecisionView
    /** The placement plan the decision was derived from, warnings included. */
    readonly placement: RegionPlacementPlan
    /** True only when a target region was found; execution is still manual. */
    readonly allowed: boolean
    /** Always false: this service records decisions, it never moves a workload. */
    readonly executed: false
    readonly runbook: string
}

export type RegionFailoverServiceShape = {
    /**
     * Plan a region move (or refuse it) and write the decision to the ledger.
     * A refusal is a successful result; only storage failures fail the effect.
     */
    readonly plan: (
        input: PlanRegionFailoverInput
    ) => Effect.Effect<
        RegionFailoverPlanResult,
        StorageFailure,
        RegionFailoverDecisionRepository | DatabasePort
    >
    /** Persist a decision an operator reached outside this call (e.g. after a manual run). */
    readonly record: (
        input: RecordRegionFailoverDecisionInput
    ) => Effect.Effect<
        RegionFailoverDecisionView,
        StorageFailure,
        RegionFailoverDecisionRepository | DatabasePort
    >
    /** Newest-first ledger read, optionally scoped to one environment. */
    readonly list: (
        environmentId?: string,
        limit?: number
    ) => Effect.Effect<
        RegionFailoverDecisionView[],
        StorageFailure,
        RegionFailoverDecisionRepository | DatabasePort
    >
}

function toView(row: RegionFailoverDecisionRow): RegionFailoverDecisionView {
    return {
        id: row.id,
        environmentId: row.environmentId,
        projectId: row.projectId,
        fromRegion: row.fromRegion,
        toRegion: row.toRegion,
        status: row.status as RegionFailoverDecisionStatus,
        code: row.code,
        reason: row.reason,
        policy: row.policy,
        decidedAt: row.decidedAt.toISOString(),
        createdAt: row.createdAt.toISOString(),
    }
}

/**
 * Multi-region failover decisions, kept honestly apart from execution.
 *
 * ── A DECISION IS NOT A MOVE ────────────────────────────────────────────────
 * This service calls the pure planners and records the answer. It has no engine
 * call, no provider call and no workload write: a `planned` row means "a target
 * exists and an operator can act on it", never "the workload moved". The result
 * says `executed: false` and names the runbook for the same reason.
 *
 * ── REFUSALS ARE LEDGERED ───────────────────────────────────────────────────
 * A missing second region, a disabled policy and an unhealthy target are facts
 * worth keeping. They are written with `status = 'refused'` and their code, so
 * an incident review can tell "not configured" from "configured but down".
 */
export class RegionFailoverService extends Context.Service<
    RegionFailoverService,
    RegionFailoverServiceShape
>()('fleet/RegionFailoverService') {
    static readonly live = class RegionFailoverServiceImpl implements RegionFailoverServiceShape {
        plan(
            input: PlanRegionFailoverInput
        ): ReturnType<RegionFailoverServiceShape['plan']> {
            return Effect.gen(function* () {
                const placement = planRegionPlacement({
                    policy: 'default',
                    regions: input.regions,
                    allowCrossRegionFailover: input.allowCrossRegionFailover,
                    availableRegions: input.availableRegions,
                    replicas: input.replicas,
                })
                const failover = planCrossRegionFailover({
                    allowCrossRegionFailover:
                        input.allowCrossRegionFailover === true,
                    fromRegion: input.fromRegion,
                    regions: input.regions,
                    healthyRegions: input.healthyRegions ?? [],
                })

                const policy: Record<string, unknown> = {
                    fromRegion: input.fromRegion,
                    regions: [...input.regions],
                    allowCrossRegionFailover:
                        input.allowCrossRegionFailover === true,
                }
                if (input.availableRegions !== undefined) {
                    policy.availableRegions = [...input.availableRegions]
                }
                if (input.healthyRegions !== undefined) {
                    policy.healthyRegions = [...input.healthyRegions]
                }
                if (input.replicas !== undefined) {
                    policy.replicas = input.replicas
                }

                let status: RegionFailoverDecisionStatus = 'refused'
                let toRegion: string | null = null
                let code: string | null = null
                let reason: string | null = null
                if (placement.refusal !== undefined) {
                    code = 'placement-refused'
                    reason = placement.refusal
                } else if (failover.allowed) {
                    status = 'planned'
                    toRegion = failover.toRegion
                } else {
                    code = failover.code
                    reason = failover.reason
                }
                const allowed = status === 'planned'

                const repository = yield* RegionFailoverDecisionRepository
                const row = yield* repository.insert({
                    environmentId: input.environmentId ?? null,
                    projectId: input.projectId ?? null,
                    fromRegion: input.fromRegion,
                    toRegion,
                    status,
                    code,
                    reason,
                    policy,
                    decidedAt: new Date(),
                })
                return {
                    decision: toView(row),
                    placement,
                    allowed,
                    executed: false,
                    runbook: REGION_FAILOVER_RUNBOOK,
                }
            })
        }

        record(
            input: RecordRegionFailoverDecisionInput
        ): ReturnType<RegionFailoverServiceShape['record']> {
            return Effect.gen(function* () {
                const repository = yield* RegionFailoverDecisionRepository
                const row = yield* repository.insert({
                    environmentId: input.environmentId ?? null,
                    projectId: input.projectId ?? null,
                    fromRegion: input.fromRegion,
                    toRegion: input.toRegion ?? null,
                    status: input.status,
                    code: input.code ?? null,
                    reason: input.reason ?? null,
                    policy: input.policy ?? {},
                    decidedAt: input.decidedAt ?? new Date(),
                })
                return toView(row)
            })
        }

        list(
            environmentId?: string,
            limit = 50
        ): ReturnType<RegionFailoverServiceShape['list']> {
            return Effect.gen(function* () {
                const repository = yield* RegionFailoverDecisionRepository
                const bounded = Math.min(200, Math.max(1, Math.trunc(limit)))
                const rows = yield* repository.list(environmentId, bounded)
                return rows.map(toView)
            })
        }
    }
}

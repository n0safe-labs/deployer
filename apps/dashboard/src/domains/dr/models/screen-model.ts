import type {
    FailoverDrill,
    FailoverDrillListQuery,
    FailoverExecution,
    FailoverExecutionListQuery,
} from '@deployer/bff-contracts/modules/failover-execution/schemas'

import {
    failoverDrillView,
    failoverExecutionView,
    type FailoverDrillView,
    type FailoverExecutionView,
    type FailoverViewOptions,
} from '../failover-execution-model'

/**
 * Pure list/detail wiring for the failover execution screen: URL filter values
 * map to the contract queries, persisted rows become model views, and machine
 * JSON (checkpoint / drill results) formats without throwing.
 */

export const EXECUTION_MODE_FILTERS = ['all', 'live', 'drill'] as const
export type FailoverModeFilter = (typeof EXECUTION_MODE_FILTERS)[number]

export const EXECUTION_STATUS_FILTERS = [
    'all',
    'pending',
    'running',
    'succeeded',
    'partial',
    'failed',
    'rolled_back',
    'rollback_failed',
    'refused',
] as const
export type FailoverStatusFilter = (typeof EXECUTION_STATUS_FILTERS)[number]

export const DRILL_STATUS_FILTERS = [
    'all',
    'planned',
    'running',
    'completed',
    'blocked',
    'failed',
] as const
export type FailoverDrillStatusFilter = (typeof DRILL_STATUS_FILTERS)[number]

export const DEFAULT_LIST_LIMIT = 100
export const MAX_LIST_LIMIT = 200

function boundedLimit(limit: number | undefined): number {
    const value = limit ?? DEFAULT_LIST_LIMIT
    if (!Number.isFinite(value)) return DEFAULT_LIST_LIMIT
    return Math.min(MAX_LIST_LIMIT, Math.max(1, Math.trunc(value)))
}

export interface ExecutionListFilters {
    readonly environmentId: string
    readonly mode: FailoverModeFilter
    readonly status: FailoverStatusFilter
    readonly limit?: number
}

export function executionListQuery(
    filters: ExecutionListFilters
): FailoverExecutionListQuery {
    const environmentId = filters.environmentId.trim()
    return {
        ...(environmentId === '' ? {} : { environmentId }),
        ...(filters.mode === 'all' ? {} : { mode: filters.mode }),
        ...(filters.status === 'all' ? {} : { status: filters.status }),
        limit: boundedLimit(filters.limit),
    }
}

export interface DrillListFilters {
    readonly environmentId: string
    readonly status: FailoverDrillStatusFilter
    readonly limit?: number
}

export function drillListQuery(
    filters: DrillListFilters
): FailoverDrillListQuery {
    const environmentId = filters.environmentId.trim()
    return {
        ...(environmentId === '' ? {} : { environmentId }),
        ...(filters.status === 'all' ? {} : { status: filters.status }),
        limit: boundedLimit(filters.limit),
    }
}

export interface FailoverExecutionRow {
    readonly execution: FailoverExecution
    readonly view: FailoverExecutionView
}

export function executionRows(
    executions: readonly FailoverExecution[],
    options?: FailoverViewOptions
): FailoverExecutionRow[] {
    return executions.map((execution) => ({
        execution,
        view: failoverExecutionView(execution, options),
    }))
}

export interface FailoverDrillRow {
    readonly drill: FailoverDrill
    readonly view: FailoverDrillView
}

export function drillRows(
    drills: readonly FailoverDrill[],
    options?: FailoverViewOptions
): FailoverDrillRow[] {
    return drills.map((drill) => ({
        drill,
        view: failoverDrillView(drill, options),
    }))
}

/** Pretty JSON for a machine record; an empty or unserializable record is `null`. */
export function formatJsonRecord(
    record: Record<string, unknown>
): string | null {
    if (Object.keys(record).length === 0) return null
    try {
        return JSON.stringify(record, null, 2) ?? null
    } catch {
        return null
    }
}

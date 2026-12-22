import type {
    BffScheduleExecutorMapping,
    BffScheduleExecutorMutationResult,
    BffScheduleExecutorOperation,
    BffScheduleExecutorState,
} from '@deployer/bff-contracts/modules/schedule-executors/schedule-executors'

export type ScheduleExecutorRefusalView = {
    readonly code: string
    readonly reason: string
    readonly dependency: string | null
    readonly manualPath: string | null
}

function asRecord(value: unknown): Record<string, unknown> | null {
    return typeof value === 'object' && value !== null && !Array.isArray(value)
        ? (value as Record<string, unknown>)
        : null
}

function stringOrNull(value: unknown): string | null {
    return typeof value === 'string' && value.trim() !== '' ? value : null
}

/**
 * Extract the runtime's typed refusal fields from an ORPC/domain error
 * without losing dependency/manualPath or converting it to success.
 */
export function scheduleExecutorRefusalViewOf(
    error: unknown
): ScheduleExecutorRefusalView | null {
    const record = asRecord(error)
    if (record === null) return null
    const data = asRecord(record.data)
    const cause = asRecord(record.cause)
    const source = data ?? cause ?? record
    const code =
        stringOrNull(source.code) ??
        stringOrNull(record.code) ??
        stringOrNull(record._tag)
    const reason =
        stringOrNull(source.reason) ??
        stringOrNull(source.message) ??
        stringOrNull(record.reason) ??
        stringOrNull(record.message)
    const dependency =
        stringOrNull(source.dependency) ?? stringOrNull(record.dependency)
    const manualPath =
        stringOrNull(source.manualPath) ?? stringOrNull(record.manualPath)
    if (code === null) return null
    const isRefusal =
        code.includes('REFUSED') ||
        code.includes('DEPENDENCY') ||
        code.includes('UPSTREAM') ||
        code.includes('IDEMPOTENCY') ||
        code === 'dependency_missing' ||
        code === 'upstream_failed' ||
        code === 'idempotency_conflict' ||
        dependency !== null ||
        manualPath !== null ||
        record._tag === 'ScheduleExecutorRefused' ||
        record._tag === 'ScheduleExecutorDependencyMissing' ||
        record._tag === 'ScheduleExecutorUpstreamFailed' ||
        record._tag === 'ScheduleExecutorIdempotencyConflict'
    if (!isRefusal) return null
    return {
        code,
        reason: reason ?? 'The runtime refused this schedule executor request.',
        dependency,
        manualPath,
    }
}

const MAPPING_STATUSES = new Set([
    'pending',
    'provisioned',
    'active',
    'suspended',
    'failed',
    'deleted',
    'unknown',
])

function mapStatus(status: string): BffScheduleExecutorMapping['status'] {
    return MAPPING_STATUSES.has(status)
        ? (status as BffScheduleExecutorMapping['status'])
        : 'unknown'
}

/** Never coerce failed/unknown/deleted mappings into active or healthy. */
export function preserveScheduleExecutorMapping(
    mapping: BffScheduleExecutorMapping
): BffScheduleExecutorMapping {
    return {
        ...mapping,
        status: mapStatus(mapping.status),
        lastError: mapping.lastError ?? null,
        refusalCode: mapping.refusalCode ?? null,
        dependency: mapping.dependency ?? null,
    }
}

export function preserveScheduleExecutorOperation(
    operation: BffScheduleExecutorOperation
): BffScheduleExecutorOperation {
    return {
        ...operation,
        error: operation.error ?? null,
        refusalCode: operation.refusalCode ?? null,
        dependency: operation.dependency ?? null,
        manualPath: operation.manualPath ?? null,
        detail: operation.detail === null ? null : { ...operation.detail },
    }
}

export function preserveScheduleExecutorState(
    state: BffScheduleExecutorState
): BffScheduleExecutorState {
    return {
        ...state,
        mappings: state.mappings.map(preserveScheduleExecutorMapping),
        operations: state.operations.map(preserveScheduleExecutorOperation),
    }
}

export function preserveScheduleExecutorMutationResult(
    result: BffScheduleExecutorMutationResult
): BffScheduleExecutorMutationResult {
    return {
        mapping:
            result.mapping === null
                ? null
                : preserveScheduleExecutorMapping(result.mapping),
        operation: preserveScheduleExecutorOperation(result.operation),
    }
}

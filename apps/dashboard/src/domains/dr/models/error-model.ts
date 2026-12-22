import { FAILOVER_RUNBOOK_PATH } from '@deployer/bff-contracts/modules/failover-execution/schemas'

import { copy } from '../copy'
import {
    failoverRefusalView,
    type FailoverRefusalView,
} from '../failover-execution-model'

/**
 * Pure mapping of the H09 typed failover failures to what the operator sees.
 *
 * The server's refusal and conflict payloads are preserved verbatim: the code,
 * dependency, reason and manual path are never replaced by a generic success
 * or a vague error. Only a 424/409 response without a payload falls back to
 * the contract's runbook path / generic reason.
 */

export interface FailoverConflictView {
    readonly code: string
    readonly reason: string
    readonly existingExecutionId: string | null
    readonly existingDrillId: string | null
    readonly title: string
    readonly existingExecutionLabel: string | null
    readonly existingDrillLabel: string | null
}

export type FailoverErrorView =
    | {
          readonly kind: 'refused'
          readonly title: string
          readonly refusal: FailoverRefusalView
          readonly message: string
      }
    | {
          readonly kind: 'conflict'
          readonly title: string
          readonly conflict: FailoverConflictView
          readonly message: string
      }
    | {
          readonly kind: 'other'
          readonly title: string
          readonly message: string
      }

function asRecord(value: unknown): Record<string, unknown> | null {
    return typeof value === 'object' && value !== null
        ? (value as Record<string, unknown>)
        : null
}

function nonEmptyString(value: unknown): string | null {
    return typeof value === 'string' && value.trim() !== '' ? value : null
}

function numberOf(value: unknown): number | null {
    if (typeof value === 'number' && Number.isFinite(value)) return value
    if (typeof value === 'string' && /^\d+$/.test(value.trim())) {
        return Number(value)
    }
    return null
}

function payloadOf(
    record: Record<string, unknown>
): Record<string, unknown> | null {
    const data = asRecord(record.data)
    if (data !== null) {
        const nested = asRecord(data.data)
        const hasPayloadField =
            nonEmptyString(data.reason) !== null ||
            nonEmptyString(data.manualPath) !== null ||
            nonEmptyString(data.dependency) !== null ||
            nonEmptyString(data.existingExecutionId) !== null ||
            nonEmptyString(data.existingDrillId) !== null
        if (nested !== null && !hasPayloadField) return nested
        return data
    }
    return asRecord(record.body)
}

function messageOf(
    error: unknown,
    record: Record<string, unknown> | null,
    payload: Record<string, unknown> | null
): string {
    const fromPayload =
        nonEmptyString(payload?.reason) ?? nonEmptyString(payload?.message)
    if (fromPayload !== null) return fromPayload
    if (typeof error === 'string' && error.trim() !== '') return error
    if (error instanceof Error && error.message.trim() !== '') {
        return error.message
    }
    const fromRecord = nonEmptyString(record?.message)
    if (fromRecord !== null) return fromRecord
    return copy.errors.generic
}

export function failoverErrorView(error: unknown): FailoverErrorView {
    const record = asRecord(error)
    if (record === null) {
        const message =
            typeof error === 'string' && error.trim() !== ''
                ? error
                : copy.errors.generic
        return { kind: 'other', title: copy.errors.otherTitle, message }
    }

    const payload = payloadOf(record)
    const topCode = nonEmptyString(record.code)
    const dataRecord = asRecord(record.data)
    const status =
        numberOf(record.status) ??
        numberOf(record.statusCode) ??
        numberOf(record.data)
    const dataStatus = numberOf(dataRecord?.status)

    const message = messageOf(error, record, payload)

    const refused =
        topCode === 'FAILOVER_REFUSED' || status === 424 || dataStatus === 424
    if (refused) {
        const refusal = failoverRefusalView({
            code:
                nonEmptyString(payload?.code) ?? topCode ?? 'FAILOVER_REFUSED',
            dependency:
                nonEmptyString(payload?.dependency) ?? 'unknown-dependency',
            reason:
                nonEmptyString(payload?.reason) ??
                nonEmptyString(record.message) ??
                copy.errors.generic,
            manualPath:
                nonEmptyString(payload?.manualPath) ?? FAILOVER_RUNBOOK_PATH,
        })
        if (refusal !== null) {
            return {
                kind: 'refused',
                title: copy.errors.refusedTitle,
                refusal,
                message,
            }
        }
    }

    const conflict =
        topCode === 'FAILOVER_CONFLICT' ||
        topCode === 'CONFLICT' ||
        status === 409 ||
        dataStatus === 409
    if (conflict) {
        const code =
            nonEmptyString(payload?.code) ?? topCode ?? 'FAILOVER_CONFLICT'
        const existingExecutionId = nonEmptyString(payload?.existingExecutionId)
        const existingDrillId = nonEmptyString(payload?.existingDrillId)
        const reason =
            nonEmptyString(payload?.reason) ??
            nonEmptyString(record.message) ??
            copy.errors.generic
        return {
            kind: 'conflict',
            title: copy.errors.conflictTitle,
            conflict: {
                code,
                reason,
                existingExecutionId,
                existingDrillId,
                title: copy.errors.conflictTitleFor(code),
                existingExecutionLabel:
                    existingExecutionId === null
                        ? null
                        : copy.errors.existingExecution(existingExecutionId),
                existingDrillLabel:
                    existingDrillId === null
                        ? null
                        : copy.errors.existingDrill(existingDrillId),
            },
            message: reason,
        }
    }

    const errorRecordMessage = nonEmptyString(record.message)
    return {
        kind: 'other',
        title: copy.errors.otherTitle,
        message: errorRecordMessage ?? message,
    }
}

export function isFailoverRefusedError(error: unknown): boolean {
    return failoverErrorView(error).kind === 'refused'
}

export function isFailoverConflictError(error: unknown): boolean {
    return failoverErrorView(error).kind === 'conflict'
}

/** Generic error sentence for toasts/alerts without a typed payload. */
export function failoverErrorMessage(error: unknown): string {
    return failoverErrorView(error).message
}

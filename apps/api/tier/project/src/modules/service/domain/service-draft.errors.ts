import { ORPCError } from '@orpc/server'

export type DraftConflictWireData = {
    readonly statusCode: 409
    readonly code: 'draft_conflict'
    readonly message: string
    readonly orpcCode: 'DRAFT_CONFLICT'
    readonly draftId: string
    readonly currentRevision: number | null
    readonly reason: string
}

/**
 * Stable 409 when a draft mutation names a stale revision, or warns a caller
 * used a draft path on a non-draft row (and the reverse for active writes).
 */
export function draftConflictError(input: {
    readonly draftId: string
    readonly currentRevision: number | null
    readonly reason: string
}): ORPCError<'DRAFT_CONFLICT', DraftConflictWireData> {
    const message = `DRAFT_CONFLICT: ${input.reason}. Refresh the draft and retry.`
    return new ORPCError('DRAFT_CONFLICT', {
        message,
        data: {
            statusCode: 409,
            code: 'draft_conflict',
            message,
            orpcCode: 'DRAFT_CONFLICT',
            draftId: input.draftId,
            currentRevision: input.currentRevision,
            reason: input.reason,
        },
    })
}

export type DraftNotReadyWireData = {
    readonly statusCode: 409
    readonly code: 'draft_not_ready'
    readonly message: string
    readonly orpcCode: 'DRAFT_NOT_READY'
    readonly draftId: string
    readonly unmet: readonly string[]
    readonly reason: string
}

/** Stable 409 when publish is asked for a draft whose setup still blocks it. */
export function draftNotReadyError(input: {
    readonly draftId: string
    readonly unmet: readonly string[]
    readonly reason: string
}): ORPCError<'DRAFT_NOT_READY', DraftNotReadyWireData> {
    const message = `DRAFT_NOT_READY: ${input.reason}`
    return new ORPCError('DRAFT_NOT_READY', {
        message,
        data: {
            statusCode: 409,
            code: 'draft_not_ready',
            message,
            orpcCode: 'DRAFT_NOT_READY',
            draftId: input.draftId,
            unmet: [...input.unmet],
            reason: input.reason,
        },
    })
}

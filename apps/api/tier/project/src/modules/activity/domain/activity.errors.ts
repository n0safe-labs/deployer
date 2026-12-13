import { domainError } from '@n0safe-labs/effect-core'

import { ORPCError } from '@orpc/server'

/** The request breaks a rule the contract's zod shape cannot express (a direct recorder call). */
export class ActivityInvalid extends domainError(
    'ActivityInvalid',
    'validation'
)<{
    readonly reason: string
}>() {
    override publicMessage() {
        return this.reason
    }
}

export type WatchNotVisibleData = {
    readonly statusCode: 403
    readonly code: 'watch_not_visible'
    readonly message: string
    readonly orpcCode: 'WATCH_NOT_VISIBLE'
    readonly projectId: string
    readonly resourceKind: 'project' | 'service'
    readonly resourceId: string
}

const WATCH_NOT_VISIBLE_MESSAGE = 'The resource is not visible to the caller'

/**
 * The `WATCH_NOT_VISIBLE` refusal (403), thrown as an `ORPCError` rather than
 * a `domainError` class.
 *
 * ── WHY NOT `domainError(..., 'forbidden')` ─────────────────────────────────
 * The generic mapper collapses every domain error to a STANDARD code
 * (`FORBIDDEN`) and drops its payload; the contract declares this refusal by
 * its own triple (`WATCH_NOT_VISIBLE`, 403, `watch_not_visible` payload
 * naming the refused target). The AI module's `ai.errors.ts` is the neighbour
 * precedent for exactly this situation: a custom code declared on the
 * contract is thrown as an `ORPCError`, which the boundary passes through
 * unchanged, and the options object mirrors the contract triple so the typed
 * client surfaces it.
 *
 * The refusal also serves the invisibility rule: a project the caller cannot
 * read and a service outside it answer identically — the caller learns only
 * that THIS watch cannot be created, never whether the project exists.
 */
export function watchNotVisibleError(input: {
    readonly projectId: string
    readonly resourceKind: 'project' | 'service'
    readonly resourceId: string
}): ORPCError<string, WatchNotVisibleData> {
    const options = {
        status: 403,
        message: WATCH_NOT_VISIBLE_MESSAGE,
        data: {
            statusCode: 403,
            code: 'watch_not_visible',
            message: WATCH_NOT_VISIBLE_MESSAGE,
            orpcCode: 'WATCH_NOT_VISIBLE',
            projectId: input.projectId,
            resourceKind: input.resourceKind,
            resourceId: input.resourceId,
        } satisfies WatchNotVisibleData,
    }
    return new ORPCError('WATCH_NOT_VISIBLE', options)
}

export type WatchNotVisibleError = ReturnType<typeof watchNotVisibleError>

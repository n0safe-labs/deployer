/**
 * F05 — preview access protection.
 *
 * The canonical policy names three modes: `none` (open), `sign-in` (an auth
 * provider plus preview-route auth middleware) and `token` (a preview access
 * token plus the same middleware). Fleet has neither an auth provider binding
 * nor a preview route auth middleware (Traefik) to enforce the latter two, so
 * those modes are recorded as refused with the exact dependency they lack —
 * never recorded as active without enforcement.
 */
import { eq } from 'drizzle-orm'
import { Context, Effect } from 'effect'

import type { PreviewPolicy } from '@deployer/runtime-contracts'
import {
    previewAccessStates,
    type PreviewAccessStateRow,
    type PullRequestPreviewRow,
} from '@deployer/schema/global/platform/preview-environment'
import type { DatabasePort } from '@deployer/shared/core/modules/database/storage'

import { FleetDb } from '@/core/database/fleet-db'

export type PreviewAccessStateView = {
    previewId: string
    mode: PreviewAccessStateRow['mode']
    status: PreviewAccessStateRow['status']
    enforced: boolean
    reason: string | null
    updatedAt: string
}

/** Map one stored access-state row to the wire view. */
export function toPreviewAccessStateView(
    row: PreviewAccessStateRow
): PreviewAccessStateView {
    return {
        previewId: row.previewId,
        mode: row.mode,
        status: row.status,
        enforced: row.enforced,
        reason: row.reason,
        updatedAt: row.updatedAt.toISOString(),
    }
}

/**
 * The typed refusal for a protection mode that cannot be enforced. `none` has
 * no refusal; any other mode names the missing dependency in one sentence.
 */
export function previewProtectionRefusalReason(
    mode: PreviewPolicy['protection']
): string | null {
    switch (mode) {
        case 'none':
            return null
        case 'sign-in':
            return "preview protection 'sign-in' requires an auth provider config and preview route auth middleware (Traefik); not available, so the preview was refused"
        case 'token':
            return "preview protection 'token' requires preview access token config and preview route auth middleware (Traefik); not available, so the preview was refused"
        default:
            return `preview protection '${String(mode)}' is not supported, so the preview was refused`
    }
}

export type PreviewProtectionServiceShape = {
    readonly evaluate: (input: {
        readonly policy: PreviewPolicy
        readonly preview: PullRequestPreviewRow
    }) => Effect.Effect<
        { decision: 'allow' | 'refuse'; reason: string | null },
        unknown,
        FleetDb | DatabasePort
    >
    readonly getState: (
        previewId: string
    ) => Effect.Effect<
        PreviewAccessStateView | null,
        unknown,
        FleetDb | DatabasePort
    >
}

export class PreviewProtectionService extends Context.Service<
    PreviewProtectionService,
    PreviewProtectionServiceShape
>()('fleet/PreviewProtectionService') {
    static readonly live = class PreviewProtectionServiceImpl implements PreviewProtectionServiceShape {
        evaluate(input: {
            readonly policy: PreviewPolicy
            readonly preview: PullRequestPreviewRow
        }): ReturnType<PreviewProtectionServiceShape['evaluate']> {
            return Effect.gen(function* () {
                const database = yield* FleetDb
                const mode = input.policy.protection
                const reason = previewProtectionRefusalReason(mode)
                const refused = reason !== null
                const values = {
                    mode,
                    status: refused
                        ? ('refused' as const)
                        : ('active' as const),
                    enforced: !refused,
                    reason,
                    tokenHash: null,
                    updatedAt: new Date(),
                }
                yield* database.use(async (db) => {
                    await db
                        .insert(previewAccessStates)
                        .values({
                            previewId: input.preview.id,
                            ...values,
                        })
                        .onConflictDoUpdate({
                            target: previewAccessStates.previewId,
                            set: values,
                        })
                })
                return refused
                    ? { decision: 'refuse' as const, reason }
                    : { decision: 'allow' as const, reason: null }
            })
        }

        getState(
            previewId: string
        ): ReturnType<PreviewProtectionServiceShape['getState']> {
            return Effect.gen(function* () {
                const database = yield* FleetDb
                const row = yield* database.use(async (db) => {
                    const [found] = await db
                        .select()
                        .from(previewAccessStates)
                        .where(eq(previewAccessStates.previewId, previewId))
                        .limit(1)
                    return found ?? null
                })
                return row === null ? null : toPreviewAccessStateView(row)
            })
        }
    }
}

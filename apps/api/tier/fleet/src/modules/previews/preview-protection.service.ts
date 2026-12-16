/**
 * G09 / F05 — preview access protection.
 *
 * `none` stays open. `sign-in` and `token` resolve the service's persisted
 * protection binding through the dedicated adapter, validate the real Traefik
 * auth middleware definition, attach it to the preview route and record the
 * enforced result. A missing or unusable binding (auth-provider ref, Traefik
 * middleware/route, token hash/status) is persisted as `refused` with
 * `enforced=false` and admission refuses the preview.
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

import { enforcePreviewProtection } from './preview-protection.adapter'

export { previewProtectionRefusalReason } from './preview-protection.adapter'

export type PreviewAccessStateView = {
    previewId: string
    mode: PreviewAccessStateRow['mode']
    status: PreviewAccessStateRow['status']
    enforced: boolean
    reason: string | null
    authProviderRef: string | null
    middlewareRef: string | null
    routerRef: string | null
    updatedAt: string
}

/** Map one stored access-state row to the wire view (never carries a token). */
export function toPreviewAccessStateView(
    row: PreviewAccessStateRow
): PreviewAccessStateView {
    return {
        previewId: row.previewId,
        mode: row.mode,
        status: row.status,
        enforced: row.enforced,
        reason: row.reason,
        authProviderRef: row.authProviderRef ?? null,
        middlewareRef: row.middlewareRef ?? null,
        routerRef: row.routerRef ?? null,
        updatedAt: row.updatedAt.toISOString(),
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

                if (mode === 'none') {
                    const values = {
                        mode,
                        status: 'active' as const,
                        enforced: true,
                        reason: null,
                        tokenHash: null,
                        authProviderRef: null,
                        middlewareRef: null,
                        routerRef: null,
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
                    return { decision: 'allow' as const, reason: null }
                }

                const resolution = yield* database.use((db) =>
                    enforcePreviewProtection(db, {
                        mode,
                        preview: input.preview,
                    })
                )
                const values = {
                    mode,
                    status: resolution.status,
                    enforced: resolution.enforced,
                    reason: resolution.reason,
                    tokenHash: resolution.tokenHash,
                    authProviderRef: resolution.authProviderRef,
                    middlewareRef: resolution.middlewareRef,
                    routerRef: resolution.routerRef,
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
                if (resolution.decision === 'refuse') {
                    return {
                        decision: 'refuse' as const,
                        reason: resolution.reason,
                    }
                }
                return { decision: 'allow' as const, reason: null }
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

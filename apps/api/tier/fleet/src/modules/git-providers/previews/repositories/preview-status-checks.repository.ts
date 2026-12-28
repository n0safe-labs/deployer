/**
 * Durable store for the status check published per preview commit
 * (`preview_status_checks`).
 *
 * One row per `(preview, commit)` is the local record of what the provider was
 * TOLD: the state the platform computed, the provider-side check id (GitHub),
 * and the delivery that wrote it. An unchanged `(state, delivery)` pair is
 * deliberately visible to the caller — that is how a retried delivery becomes
 * a no-op instead of a second check.
 */
import { and, desc, eq, inArray } from 'drizzle-orm'
import { Context, Effect } from 'effect'

import {
    previewStatusChecks,
    type PreviewStatusCheckRow,
    type PreviewStatusCheckState,
} from '@deployer/schema/global/platform/preview-status-check'
import {
    StorageFailure,
    storage,
} from '@deployer/shared/core/modules/database/storage'
import type { GlobalDatabase } from '@deployer/shared/core/modules/database/services/global-database.service'

import { FleetDb } from '@/core/database/fleet-db'

export type UpsertPreviewStatusCheckInput = {
    previewId: string
    provider: string
    repositoryFullName: string
    commitSha: string
    state: PreviewStatusCheckState
    context: string
    targetUrl: string | null
    externalCheckId: string | null
    deliveryId: string
    refusalReason: string | null
}

export type UpsertPreviewStatusCheckResult = {
    /** The row as it was before this write; null for the first check of this commit. */
    previous: PreviewStatusCheckRow | null
    row: PreviewStatusCheckRow
}

/**
 * Data access for the status check ledger. Drizzle only: the state mapping and
 * the provider call live in `PreviewStatusService`.
 */
export class PreviewStatusChecksStoreImpl {
    /**
     * Insert or update the check for `(preview, commit)`.
     *
     * `lastDeliveryId` always advances to this delivery; `deliveryId` is the
     * delivery that produced the CURRENT state, which is what the service
     * compares to decide a retry is a no-op. The provider-side id is kept when
     * the store already has one and the caller did not carry it in.
     */
    upsert(input: UpsertPreviewStatusCheckInput) {
        return Effect.gen(function* () {
            const database = yield* FleetDb
            return yield* storage(database, (db) =>
                Effect.gen(function* () {
                    const [previous] = yield* db
                        .select()
                        .from(previewStatusChecks)
                        .where(
                            and(
                                eq(
                                    previewStatusChecks.previewId,
                                    input.previewId
                                ),
                                eq(
                                    previewStatusChecks.commitSha,
                                    input.commitSha
                                )
                            )
                        )
                        .limit(1)

                    const now = new Date()
                    const values = {
                        previewId: input.previewId,
                        provider: input.provider,
                        repositoryFullName: input.repositoryFullName,
                        commitSha: input.commitSha,
                        state: input.state,
                        context: input.context,
                        targetUrl: input.targetUrl,
                        externalCheckId:
                            input.externalCheckId ??
                            previous?.externalCheckId ??
                            null,
                        deliveryId: input.deliveryId,
                        lastDeliveryId: input.deliveryId,
                        refusalReason: input.refusalReason,
                        updatedAt: now,
                    }
                    const [row] = yield* db
                        .insert(previewStatusChecks)
                        .values({ ...values, createdAt: now })
                        .onConflictDoUpdate({
                            target: [
                                previewStatusChecks.previewId,
                                previewStatusChecks.commitSha,
                            ],
                            set: values,
                        })
                        .returning()
                    if (row === undefined) {
                        return yield* Effect.fail(
                            new StorageFailure({
                                cause: new Error(
                                    'preview_status_checks upsert returned no row'
                                ),
                            })
                        )
                    }
                    return { previous: previous ?? null, row }
                })
            )
        })
    }

    /** The newest check of a preview (the close/merge path reads it). */
    findForPreview(previewId: string) {
        return Effect.gen(function* () {
            const database = yield* FleetDb
            return yield* storage(database, (db) =>
                Effect.gen(function* () {
                    const [row] = yield* db
                        .select()
                        .from(previewStatusChecks)
                        .where(eq(previewStatusChecks.previewId, previewId))
                        .orderBy(
                            desc(previewStatusChecks.createdAt),
                            desc(previewStatusChecks.id)
                        )
                        .limit(1)
                    return row ?? null
                })
            )
        })
    }

    findByPreviewAndSha(previewId: string, commitSha: string) {
        return Effect.gen(function* () {
            const database = yield* FleetDb
            return yield* storage(database, (db) =>
                Effect.gen(function* () {
                    const [row] = yield* db
                        .select()
                        .from(previewStatusChecks)
                        .where(
                            and(
                                eq(previewStatusChecks.previewId, previewId),
                                eq(previewStatusChecks.commitSha, commitSha)
                            )
                        )
                        .limit(1)
                    return row ?? null
                })
            )
        })
    }

    /** Persist the provider-side id a write answered with. */
    markExternalId(id: string, externalCheckId: string) {
        return Effect.gen(function* () {
            const database = yield* FleetDb
            return yield* storage(database, (db) =>
                Effect.gen(function* () {
                    const [row] = yield* db
                        .update(previewStatusChecks)
                        .set({ externalCheckId, updatedAt: new Date() })
                        .where(eq(previewStatusChecks.id, id))
                        .returning()
                    return row ?? null
                })
            )
        })
    }

    /** Record a typed refusal instead of pretending the check was published. */
    markRefusal(id: string, reason: string) {
        return Effect.gen(function* () {
            const database = yield* FleetDb
            return yield* storage(database, (db) =>
                Effect.gen(function* () {
                    const [row] = yield* db
                        .update(previewStatusChecks)
                        .set({ refusalReason: reason, updatedAt: new Date() })
                        .where(eq(previewStatusChecks.id, id))
                        .returning()
                    return row ?? null
                })
            )
        })
    }

    /** The newest check of every preview on a page, in one bounded query. */
    latestForPreviews(ids: readonly string[]) {
        if (ids.length === 0) return Effect.succeed([])
        return Effect.gen(function* () {
            const database = yield* FleetDb
            return yield* storage(database, (db) => latestChecks(db, ids))
        })
    }
}

function latestChecks(db: GlobalDatabase, ids: readonly string[]) {
    return db
        .selectDistinctOn([previewStatusChecks.previewId])
        .from(previewStatusChecks)
        .where(inArray(previewStatusChecks.previewId, [...ids]))
        .orderBy(
            previewStatusChecks.previewId,
            desc(previewStatusChecks.createdAt)
        )
}

/**
 * The store's public surface is exactly the implementation's methods, so the
 * requirement channel (`FleetDb`) is inferred instead of re-spelled by hand.
 */
export type PreviewStatusChecksStoreShape = PreviewStatusChecksStoreImpl

/** Effect key = NestJS token. */
export class PreviewStatusChecksStore extends Context.Service<
    PreviewStatusChecksStore,
    PreviewStatusChecksStoreShape
>()('fleet/PreviewStatusChecksStore') {
    /** Resolves the requirements the methods name when a call runs. */
    static readonly live: PreviewStatusChecksStoreShape =
        new PreviewStatusChecksStoreImpl()
}

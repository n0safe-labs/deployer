/**
 * F05 — preview operator controls and action ledger.
 *
 * Extend, retry, redeploy, manual trigger and teardown delegate to the preview
 * lifecycle; every attempt is written to `preview_operator_actions` with a
 * typed outcome. A failed ledger write is logged and never masks the operator
 * result. Reading the ledger is paged and scoped to one preview.
 */
import { and, count, desc, eq } from 'drizzle-orm'
import { Context, Effect, Result } from 'effect'

import {
    previewOperatorActions,
    type PreviewOperatorAction,
    type PreviewOperatorActionOutcome,
    type PreviewOperatorActionRow,
} from '@deployer/schema/global/platform/preview-environment'
import type { DatabasePort } from '@deployer/shared/core/modules/database/storage'

import { describeFailure } from '@deployer/shared/core/utils/effects'
import { FleetDb } from '@/core/database/fleet-db'
import {
    FleetConflict,
    FleetInvalid,
    FleetNotFound,
    FleetUnauthorized,
    FleetUpstreamFailed,
} from '@/core/fleet.errors'

import {
    PreviewLifecycleService,
    type PreviewExtendOutcome,
    type PreviewLifecycleRequirements,
    type PreviewOperatorOutcome,
    type PreviewTeardownOutcome,
    type PreviewTriggerInput,
} from '../git-providers/previews/services/preview-lifecycle/preview-lifecycle.service'

export type PreviewOperatorActionView = {
    id: string
    previewId: string | null
    projectId: string | null
    serviceId: string | null
    action: PreviewOperatorAction
    actorId: string
    outcome: PreviewOperatorActionOutcome
    reason: string | null
    detail: Record<string, unknown> | null
    createdAt: string
}

export type RecordPreviewOperatorActionInput = {
    readonly previewId?: string | null
    readonly projectId?: string | null
    readonly serviceId?: string | null
    readonly action: PreviewOperatorAction
    readonly actorId: string
    readonly outcome: PreviewOperatorActionOutcome
    readonly reason?: string | null
    readonly detail?: Record<string, unknown> | null
}

export type PreviewOperatorActionsQuery = {
    readonly limit: number
    readonly offset: number
}

export function toPreviewOperatorActionView(
    row: PreviewOperatorActionRow
): PreviewOperatorActionView {
    return {
        id: row.id,
        previewId: row.previewId,
        projectId: row.projectId,
        serviceId: row.serviceId,
        action: row.action,
        actorId: row.actorId,
        outcome: row.outcome,
        reason: row.reason,
        detail: row.detail ?? null,
        createdAt: row.createdAt.toISOString(),
    }
}

/** Append one ledger row; a ledger failure is logged, never thrown at the caller. */
export function recordOperatorAction(
    input: RecordPreviewOperatorActionInput
): Effect.Effect<void, never, FleetDb | DatabasePort> {
    return Effect.gen(function* () {
        const database = yield* FleetDb
        yield* database.use(async (db) => {
            await db.insert(previewOperatorActions).values({
                previewId: input.previewId ?? null,
                projectId: input.projectId ?? null,
                serviceId: input.serviceId ?? null,
                action: input.action,
                actorId: input.actorId,
                outcome: input.outcome,
                reason: input.reason ?? null,
                detail: input.detail ?? null,
                createdAt: new Date(),
            })
        })
    }).pipe(
        Effect.catch((error) =>
            Effect.logWarning(
                `Preview operator action '${input.action}' could not be recorded: ${describeFailure(error)}`
            )
        )
    )
}

function isFleetDomainError(error: unknown): boolean {
    return (
        error instanceof FleetNotFound ||
        error instanceof FleetInvalid ||
        error instanceof FleetConflict ||
        error instanceof FleetUnauthorized ||
        error instanceof FleetUpstreamFailed
    )
}

type TrackedPreviewAction = {
    readonly action: PreviewOperatorAction
    readonly actorId: string
    readonly previewId?: string | null
    readonly projectId?: string | null
    readonly serviceId?: string | null
    readonly detail?: Record<string, unknown> | null
}

type TrackedSuccess = {
    readonly previewId?: string | null
    readonly projectId?: string | null
    readonly serviceId?: string | null
    readonly detail?: Record<string, unknown> | null
}

function trackPreviewAction<A, E, R>(
    meta: TrackedPreviewAction,
    run: Effect.Effect<A, E, R>,
    onSuccess: (value: A) => TrackedSuccess
): Effect.Effect<A, E, R | FleetDb | DatabasePort> {
    return Effect.gen(function* () {
        const result = yield* Effect.result(run)
        if (Result.isFailure(result)) {
            const error = result.failure
            yield* recordOperatorAction({
                previewId: meta.previewId ?? null,
                projectId: meta.projectId ?? null,
                serviceId: meta.serviceId ?? null,
                action: meta.action,
                actorId: meta.actorId,
                outcome: isFleetDomainError(error) ? 'refused' : 'failed',
                reason: describeFailure(error),
                detail: meta.detail ?? null,
            })
            return yield* Effect.fail(error)
        }
        const success = onSuccess(result.success)
        yield* recordOperatorAction({
            previewId: success.previewId ?? meta.previewId ?? null,
            projectId: success.projectId ?? meta.projectId ?? null,
            serviceId: success.serviceId ?? meta.serviceId ?? null,
            action: meta.action,
            actorId: meta.actorId,
            outcome: 'succeeded',
            reason: null,
            detail: success.detail ?? meta.detail ?? null,
        })
        return result.success
    })
}

type LifecycleRequirements =
    | FleetDb
    | DatabasePort
    | PreviewLifecycleService
    | PreviewLifecycleRequirements

export type PreviewOperatorServiceShape = {
    readonly extend: (
        id: string,
        hours: number,
        actorId: string
    ) => Effect.Effect<PreviewExtendOutcome, unknown, LifecycleRequirements>
    readonly retry: (
        id: string,
        actorId: string
    ) => Effect.Effect<PreviewOperatorOutcome, unknown, LifecycleRequirements>
    readonly redeploy: (
        id: string,
        actorId: string
    ) => Effect.Effect<PreviewOperatorOutcome, unknown, LifecycleRequirements>
    readonly trigger: (
        input: Omit<PreviewTriggerInput, 'actorId'>,
        actorId: string
    ) => Effect.Effect<PreviewOperatorOutcome, unknown, LifecycleRequirements>
    readonly teardown: (
        id: string,
        reason: string,
        actorId: string
    ) => Effect.Effect<PreviewTeardownOutcome, unknown, LifecycleRequirements>
    readonly actions: (
        previewId: string,
        query: PreviewOperatorActionsQuery
    ) => Effect.Effect<
        {
            actions: PreviewOperatorActionView[]
            total: number
            limit: number
            offset: number
        },
        unknown,
        FleetDb | DatabasePort
    >
}

export class PreviewOperatorService extends Context.Service<
    PreviewOperatorService,
    PreviewOperatorServiceShape
>()('fleet/PreviewOperatorService') {
    static readonly live = class PreviewOperatorServiceImpl implements PreviewOperatorServiceShape {
        extend(
            id: string,
            hours: number,
            actorId: string
        ): ReturnType<PreviewOperatorServiceShape['extend']> {
            return Effect.gen(function* () {
                const lifecycle = yield* PreviewLifecycleService
                return yield* trackPreviewAction(
                    {
                        action: 'extend',
                        actorId,
                        previewId: id,
                        detail: { hours },
                    },
                    lifecycle.extendPreview(id, hours),
                    (outcome) => ({
                        previewId: outcome.id,
                        detail: {
                            hours: outcome.extendedHours,
                            ttlAt: outcome.ttlAt,
                        },
                    })
                )
            })
        }

        retry(
            id: string,
            actorId: string
        ): ReturnType<PreviewOperatorServiceShape['retry']> {
            return Effect.gen(function* () {
                const lifecycle = yield* PreviewLifecycleService
                return yield* trackPreviewAction(
                    {
                        action: 'retry',
                        actorId,
                        previewId: id,
                    },
                    lifecycle.retryPreview(id, actorId),
                    (outcome) => ({
                        previewId: outcome.id,
                        serviceId: outcome.serviceId,
                        detail: {
                            status: outcome.status,
                            reason: outcome.reason,
                            deploymentId: outcome.deploymentId,
                        },
                    })
                )
            })
        }

        redeploy(
            id: string,
            actorId: string
        ): ReturnType<PreviewOperatorServiceShape['redeploy']> {
            return Effect.gen(function* () {
                const lifecycle = yield* PreviewLifecycleService
                return yield* trackPreviewAction(
                    {
                        action: 'redeploy',
                        actorId,
                        previewId: id,
                    },
                    lifecycle.redeployPreview(id, actorId),
                    (outcome) => ({
                        previewId: outcome.id,
                        serviceId: outcome.serviceId,
                        detail: {
                            status: outcome.status,
                            reason: outcome.reason,
                            deploymentId: outcome.deploymentId,
                        },
                    })
                )
            })
        }

        trigger(
            input: Omit<PreviewTriggerInput, 'actorId'>,
            actorId: string
        ): ReturnType<PreviewOperatorServiceShape['trigger']> {
            return Effect.gen(function* () {
                const lifecycle = yield* PreviewLifecycleService
                return yield* trackPreviewAction(
                    {
                        action: 'trigger',
                        actorId,
                        detail: {
                            serviceId: input.serviceId,
                            connectionId: input.connectionId,
                            pullRequestNumber: input.pullRequestNumber,
                            headSha: input.headSha,
                        },
                    },
                    lifecycle.triggerPreview({ ...input, actorId }),
                    (outcome) => ({
                        previewId: outcome.id,
                        serviceId: outcome.serviceId,
                        detail: {
                            status: outcome.status,
                            reason: outcome.reason,
                            pullRequestNumber: input.pullRequestNumber,
                            headSha: input.headSha,
                        },
                    })
                )
            })
        }

        teardown(
            id: string,
            reason: string,
            actorId: string
        ): ReturnType<PreviewOperatorServiceShape['teardown']> {
            return Effect.gen(function* () {
                const lifecycle = yield* PreviewLifecycleService
                return yield* trackPreviewAction(
                    {
                        action: 'teardown',
                        actorId,
                        previewId: id,
                        detail: { reason },
                    },
                    lifecycle.destroyPreview(id, reason),
                    (outcome) => ({
                        previewId: outcome.alreadyGone ? null : outcome.id,
                        detail: {
                            destroyed: outcome.destroyed,
                            resourceRemoved: outcome.resourceRemoved,
                            alreadyGone: outcome.alreadyGone,
                            reason,
                        },
                    })
                )
            })
        }

        actions(
            previewId: string,
            query: PreviewOperatorActionsQuery
        ): ReturnType<PreviewOperatorServiceShape['actions']> {
            return Effect.gen(function* () {
                const database = yield* FleetDb
                const limit = query.limit
                const offset = query.offset
                const [rows, totals] = yield* database.use(async (db) => {
                    const where = and(
                        eq(previewOperatorActions.previewId, previewId)
                    )
                    return Promise.all([
                        db
                            .select()
                            .from(previewOperatorActions)
                            .where(where)
                            .orderBy(
                                desc(previewOperatorActions.createdAt),
                                desc(previewOperatorActions.id)
                            )
                            .limit(limit)
                            .offset(offset),
                        db
                            .select({ count: count() })
                            .from(previewOperatorActions)
                            .where(where),
                    ])
                })
                return {
                    actions: rows.map(toPreviewOperatorActionView),
                    total: Number(totals[0]?.count ?? 0),
                    limit,
                    offset,
                }
            })
        }
    }
}

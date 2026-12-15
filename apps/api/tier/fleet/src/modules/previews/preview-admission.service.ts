/**
 * F05 — preview admission gate and approval queue.
 *
 * Admission evaluates preview protection first (a mode the platform cannot
 * enforce refuses the preview), then the project's approval policy. Without an
 * approval requirement the preview is allowed; with one, a pending row is
 * ensured for the preview's head commit and the caller waits. Rejecting a
 * pending approval marks the preview skipped; approving resumes the preview
 * through the lifecycle's retry path. Every decision is recorded in the
 * preview operator action ledger.
 */
import { and, count, desc, eq, type SQL } from 'drizzle-orm'
import { Context, Effect, Result } from 'effect'

import type { RequirementsOf } from '@n0safe-labs/effect-core'

import { gitProviderSchema } from '@deployer/fleet-contracts/modules/git-providers/index'
import { gitProviderConnections } from '@deployer/schema/global/platform/git-provider-connection'
import {
    previewApprovals,
    pullRequestPreviews,
    type PreviewApprovalStatus,
    type PullRequestPreviewStatus,
} from '@deployer/schema/global/platform/preview-environment'
import { services } from '@deployer/schema/global/project/deployment'
import type { GlobalDatabase } from '@deployer/shared/core/modules/database/services/global-database.service'
import type { DatabasePort } from '@deployer/shared/core/modules/database/storage'
import { describeFailure } from '@deployer/shared/core/utils/effects'

import { FleetDb } from '@/core/database/fleet-db'
import { FleetConflict, FleetNotFound } from '@/core/fleet.errors'

import {
    PullRequestPreviewsStore,
    type PullRequestPreviewsStoreShape,
} from '../git-providers/previews/repositories/pull-request-previews.repository'
import {
    PreviewLifecycleService,
    type PreviewLifecycleRequirements,
    type PreviewOperatorOutcome,
} from '../git-providers/previews/services/preview-lifecycle/preview-lifecycle.service'
import {
    PreviewStatusService,
    type PreviewStatusServiceShape,
} from '../git-providers/previews/services/preview-status/preview-status.service'


import {
    type PreviewAdmissionDecision,
    type PreviewAdmissionGateShape,
} from './preview-admission.gate'
import { recordOperatorAction } from './preview-operator.service'
import { PreviewProtectionService } from './preview-protection.service'

import type { GitProviderName } from '../git-providers/services/git-provider.types'

export type PreviewAdmissionInput = Parameters<
    PreviewAdmissionGateShape['evaluate']
>[0]

export type PreviewApprovalsQuery = {
    readonly projectId?: string
    readonly serviceId?: string
    readonly previewId?: string
    readonly status: PreviewApprovalStatus
    readonly limit: number
    readonly offset: number
}

export type PreviewApprovalView = {
    id: string
    previewId: string
    projectId: string
    serviceId: string
    serviceName: string
    connectionId: string
    connectionName: string
    provider: GitProviderName
    previewName: string
    repositoryFullName: string
    pullRequestNumber: number
    headSha: string
    headBranch: string | null
    baseBranch: string
    previewStatus: PullRequestPreviewStatus
    status: PreviewApprovalStatus
    requestedBy: string
    requestedDeliveryId: string | null
    decidedBy: string | null
    decidedAt: string | null
    decisionReason: string | null
    createdAt: string
    updatedAt: string
}

export type PreviewApprovalDecisionView = {
    approval: PreviewApprovalView
    preview: PreviewOperatorOutcome
}

const approvalProjection = {
    id: previewApprovals.id,
    previewId: previewApprovals.previewId,
    projectId: previewApprovals.projectId,
    serviceId: previewApprovals.serviceId,
    serviceName: services.name,
    connectionId: pullRequestPreviews.connectionId,
    connectionName: gitProviderConnections.name,
    provider: pullRequestPreviews.provider,
    previewName: pullRequestPreviews.previewName,
    repositoryFullName: pullRequestPreviews.repositoryFullName,
    pullRequestNumber: previewApprovals.pullRequestNumber,
    headSha: previewApprovals.headSha,
    headBranch: pullRequestPreviews.headBranch,
    baseBranch: pullRequestPreviews.baseBranch,
    previewStatus: pullRequestPreviews.status,
    status: previewApprovals.status,
    requestedBy: previewApprovals.requestedBy,
    requestedDeliveryId: previewApprovals.requestedDeliveryId,
    decidedBy: previewApprovals.decidedBy,
    decidedAt: previewApprovals.decidedAt,
    decisionReason: previewApprovals.decisionReason,
    createdAt: previewApprovals.createdAt,
    updatedAt: previewApprovals.updatedAt,
} as const

type ApprovalProjectionRow = {
    id: string
    previewId: string
    projectId: string
    serviceId: string
    serviceName: string
    connectionId: string
    connectionName: string
    provider: string
    previewName: string
    repositoryFullName: string
    pullRequestNumber: number
    headSha: string
    headBranch: string | null
    baseBranch: string
    previewStatus: PullRequestPreviewStatus
    status: PreviewApprovalStatus
    requestedBy: string
    requestedDeliveryId: string | null
    decidedBy: string | null
    decidedAt: Date | null
    decisionReason: string | null
    createdAt: Date
    updatedAt: Date
}

export function toPreviewApprovalView(
    row: ApprovalProjectionRow
): PreviewApprovalView {
    return {
        id: row.id,
        previewId: row.previewId,
        projectId: row.projectId,
        serviceId: row.serviceId,
        serviceName: row.serviceName,
        connectionId: row.connectionId,
        connectionName: row.connectionName,
        provider: gitProviderSchema.parse(row.provider),
        previewName: row.previewName,
        repositoryFullName: row.repositoryFullName,
        pullRequestNumber: row.pullRequestNumber,
        headSha: row.headSha,
        headBranch: row.headBranch,
        baseBranch: row.baseBranch,
        previewStatus: row.previewStatus,
        status: row.status,
        requestedBy: row.requestedBy,
        requestedDeliveryId: row.requestedDeliveryId,
        decidedBy: row.decidedBy,
        decidedAt: row.decidedAt === null ? null : row.decidedAt.toISOString(),
        decisionReason: row.decisionReason,
        createdAt: row.createdAt.toISOString(),
        updatedAt: row.updatedAt.toISOString(),
    }
}

async function findApprovalView(
    db: GlobalDatabase,
    approvalId: string
): Promise<PreviewApprovalView | null> {
    const [row] = await db
        .select(approvalProjection)
        .from(previewApprovals)
        .innerJoin(
            pullRequestPreviews,
            eq(pullRequestPreviews.id, previewApprovals.previewId)
        )
        .innerJoin(services, eq(services.id, previewApprovals.serviceId))
        .innerJoin(
            gitProviderConnections,
            eq(gitProviderConnections.id, pullRequestPreviews.connectionId)
        )
        .where(eq(previewApprovals.id, approvalId))
        .limit(1)
    return row === undefined ? null : toPreviewApprovalView(row)
}

function approvalConditions(
    query: Omit<PreviewApprovalsQuery, 'limit' | 'offset'>
): SQL[] {
    const conditions: SQL[] = []
    if (query.projectId !== undefined) {
        conditions.push(eq(previewApprovals.projectId, query.projectId))
    }
    if (query.serviceId !== undefined) {
        conditions.push(eq(previewApprovals.serviceId, query.serviceId))
    }
    if (query.previewId !== undefined) {
        conditions.push(eq(previewApprovals.previewId, query.previewId))
    }
    conditions.push(eq(previewApprovals.status, query.status))
    return conditions
}

type AdmissionRequirements =
    | FleetDb
    | DatabasePort
    | PreviewProtectionService
    | PreviewStatusService
    | RequirementsOf<PreviewStatusServiceShape>
    | PullRequestPreviewsStore
    | RequirementsOf<PullRequestPreviewsStoreShape>
    | PreviewLifecycleService
    | PreviewLifecycleRequirements

export type PreviewAdmissionServiceShape = {
    readonly evaluate: (
        input: PreviewAdmissionInput
    ) => Effect.Effect<
        PreviewAdmissionDecision,
        unknown,
        FleetDb | DatabasePort | PreviewProtectionService
    >
    readonly list: (query: PreviewApprovalsQuery) => Effect.Effect<
        {
            approvals: PreviewApprovalView[]
            total: number
            limit: number
            offset: number
        },
        unknown,
        FleetDb | DatabasePort
    >
    readonly approve: (
        approvalId: string,
        actorId: string
    ) => Effect.Effect<
        PreviewApprovalDecisionView,
        unknown,
        AdmissionRequirements
    >
    readonly reject: (
        approvalId: string,
        actorId: string,
        reason?: string
    ) => Effect.Effect<
        PreviewApprovalDecisionView,
        unknown,
        AdmissionRequirements
    >
}

export class PreviewAdmissionService extends Context.Service<
    PreviewAdmissionService,
    PreviewAdmissionServiceShape
>()('fleet/PreviewAdmissionService') {
    static readonly live = class PreviewAdmissionServiceImpl implements PreviewAdmissionServiceShape {
        evaluate(
            input: PreviewAdmissionInput
        ): ReturnType<PreviewAdmissionServiceShape['evaluate']> {
            return Effect.gen(function* () {
                const protection = yield* PreviewProtectionService
                const verdict = yield* protection.evaluate({
                    policy: input.policy,
                    preview: input.preview,
                })
                if (verdict.decision === 'refuse') {
                    return {
                        decision: 'refuse',
                        reason: verdict.reason ?? 'preview_protection_refused',
                    } satisfies PreviewAdmissionDecision
                }
                if (!input.policy.approval) {
                    return {
                        decision: 'allow',
                    } satisfies PreviewAdmissionDecision
                }

                const database = yield* FleetDb
                const preview = input.preview
                const event = input.event
                const latest = yield* database.use(async (db) => {
                    const [row] = await db
                        .select()
                        .from(previewApprovals)
                        .where(
                            and(
                                eq(previewApprovals.previewId, preview.id),
                                eq(previewApprovals.headSha, preview.headSha)
                            )
                        )
                        .orderBy(
                            desc(previewApprovals.createdAt),
                            desc(previewApprovals.id)
                        )
                        .limit(1)
                    return row ?? null
                })
                if (latest?.status === 'approved') {
                    return {
                        decision: 'allow',
                    } satisfies PreviewAdmissionDecision
                }
                if (latest?.status === 'rejected') {
                    return {
                        decision: 'refuse',
                        reason: 'approval_rejected',
                    } satisfies PreviewAdmissionDecision
                }
                if (latest?.status === 'pending') {
                    return {
                        decision: 'awaiting_approval',
                        approvalId: latest.id,
                        reason: 'awaiting_approval',
                    } satisfies PreviewAdmissionDecision
                }

                // The partial unique index keeps one pending approval per preview;
                // reuse a pending row for another commit of the same preview too.
                const ensured = yield* database.use(async (db) => {
                    const [pending] = await db
                        .select({ id: previewApprovals.id })
                        .from(previewApprovals)
                        .where(
                            and(
                                eq(previewApprovals.previewId, preview.id),
                                eq(previewApprovals.status, 'pending')
                            )
                        )
                        .orderBy(
                            desc(previewApprovals.createdAt),
                            desc(previewApprovals.id)
                        )
                        .limit(1)
                    if (pending !== undefined) return pending
                    const now = new Date()
                    const inserted = await db
                        .insert(previewApprovals)
                        .values({
                            previewId: preview.id,
                            projectId: preview.projectId,
                            serviceId: preview.serviceId,
                            status: 'pending',
                            requestedBy: 'system:preview-lifecycle',
                            requestedDeliveryId: event.deliveryId,
                            headSha: preview.headSha,
                            pullRequestNumber: preview.pullRequestNumber,
                            createdAt: now,
                            updatedAt: now,
                        })
                        .onConflictDoNothing()
                        .returning({ id: previewApprovals.id })
                    if (inserted[0] !== undefined) return inserted[0]
                    const [conflicted] = await db
                        .select({ id: previewApprovals.id })
                        .from(previewApprovals)
                        .where(
                            and(
                                eq(previewApprovals.previewId, preview.id),
                                eq(previewApprovals.status, 'pending')
                            )
                        )
                        .orderBy(
                            desc(previewApprovals.createdAt),
                            desc(previewApprovals.id)
                        )
                        .limit(1)
                    return conflicted ?? null
                })
                if (ensured !== null) {
                    return {
                        decision: 'awaiting_approval',
                        approvalId: ensured.id,
                        reason: 'awaiting_approval',
                    } satisfies PreviewAdmissionDecision
                }
                const rechecked = yield* database.use(async (db) => {
                    const [row] = await db
                        .select()
                        .from(previewApprovals)
                        .where(
                            and(
                                eq(previewApprovals.previewId, preview.id),
                                eq(previewApprovals.headSha, preview.headSha)
                            )
                        )
                        .orderBy(
                            desc(previewApprovals.createdAt),
                            desc(previewApprovals.id)
                        )
                        .limit(1)
                    return row ?? null
                })
                if (rechecked?.status === 'approved') {
                    return {
                        decision: 'allow',
                    } satisfies PreviewAdmissionDecision
                }
                if (rechecked?.status === 'rejected') {
                    return {
                        decision: 'refuse',
                        reason: 'approval_rejected',
                    } satisfies PreviewAdmissionDecision
                }
                if (rechecked?.status === 'pending') {
                    return {
                        decision: 'awaiting_approval',
                        approvalId: rechecked.id,
                        reason: 'awaiting_approval',
                    } satisfies PreviewAdmissionDecision
                }
                return {
                    decision: 'refuse',
                    reason: 'approval_queue_unavailable',
                } satisfies PreviewAdmissionDecision
            })
        }

        list(
            query: PreviewApprovalsQuery
        ): ReturnType<PreviewAdmissionServiceShape['list']> {
            return Effect.gen(function* () {
                const database = yield* FleetDb
                const conditions = approvalConditions(query)
                const [rows, totals] = yield* database.use(async (db) => {
                    const where = and(...conditions)
                    return Promise.all([
                        db
                            .select(approvalProjection)
                            .from(previewApprovals)
                            .innerJoin(
                                pullRequestPreviews,
                                eq(
                                    pullRequestPreviews.id,
                                    previewApprovals.previewId
                                )
                            )
                            .innerJoin(
                                services,
                                eq(services.id, previewApprovals.serviceId)
                            )
                            .innerJoin(
                                gitProviderConnections,
                                eq(
                                    gitProviderConnections.id,
                                    pullRequestPreviews.connectionId
                                )
                            )
                            .where(where)
                            .orderBy(
                                desc(previewApprovals.createdAt),
                                desc(previewApprovals.id)
                            )
                            .limit(query.limit)
                            .offset(query.offset),
                        db
                            .select({ total: count() })
                            .from(previewApprovals)
                            .innerJoin(
                                pullRequestPreviews,
                                eq(
                                    pullRequestPreviews.id,
                                    previewApprovals.previewId
                                )
                            )
                            .innerJoin(
                                services,
                                eq(services.id, previewApprovals.serviceId)
                            )
                            .innerJoin(
                                gitProviderConnections,
                                eq(
                                    gitProviderConnections.id,
                                    pullRequestPreviews.connectionId
                                )
                            )
                            .where(where),
                    ])
                })
                return {
                    approvals: rows.map(toPreviewApprovalView),
                    total: Number(totals[0]?.total ?? 0),
                    limit: query.limit,
                    offset: query.offset,
                }
            })
        }

        approve(
            approvalId: string,
            actorId: string
        ): ReturnType<PreviewAdmissionServiceShape['approve']> {
            return Effect.gen(function* () {
                const database = yield* FleetDb
                const approval = yield* database.use(async (db) => {
                    const [row] = await db
                        .select()
                        .from(previewApprovals)
                        .where(eq(previewApprovals.id, approvalId))
                        .limit(1)
                    return row ?? null
                })
                if (approval === null) {
                    yield* recordOperatorAction({
                        action: 'approve',
                        actorId,
                        outcome: 'refused',
                        reason: `No preview approval '${approvalId}'`,
                        detail: { approvalId },
                    })
                    return yield* new FleetNotFound({
                        reason: `No preview approval '${approvalId}'`,
                    })
                }
                if (approval.status !== 'pending') {
                    yield* recordOperatorAction({
                        previewId: approval.previewId,
                        projectId: approval.projectId,
                        serviceId: approval.serviceId,
                        action: 'approve',
                        actorId,
                        outcome: 'refused',
                        reason: 'preview_approval_not_pending',
                        detail: { approvalId, status: approval.status },
                    })
                    return yield* new FleetConflict({
                        reason: 'preview_approval_not_pending',
                    })
                }
                const now = new Date()
                const updated = yield* database.use(async (db) => {
                    const [row] = await db
                        .update(previewApprovals)
                        .set({
                            status: 'approved',
                            decidedBy: actorId,
                            decidedAt: now,
                            decisionReason: null,
                            updatedAt: now,
                        })
                        .where(
                            and(
                                eq(previewApprovals.id, approvalId),
                                eq(previewApprovals.status, 'pending')
                            )
                        )
                        .returning()
                    return row ?? null
                })
                if (updated === null) {
                    yield* recordOperatorAction({
                        previewId: approval.previewId,
                        projectId: approval.projectId,
                        serviceId: approval.serviceId,
                        action: 'approve',
                        actorId,
                        outcome: 'refused',
                        reason: 'preview_approval_not_pending',
                        detail: { approvalId },
                    })
                    return yield* new FleetConflict({
                        reason: 'preview_approval_not_pending',
                    })
                }

                const lifecycle = yield* PreviewLifecycleService
                const resumed = yield* Effect.result(
                    lifecycle.resumePreviewAfterApproval(
                        updated.previewId,
                        updated.id,
                        actorId
                    )
                )
                if (Result.isFailure(resumed)) {
                    const reason = describeFailure(resumed.failure)
                    yield* recordOperatorAction({
                        previewId: updated.previewId,
                        projectId: updated.projectId,
                        serviceId: updated.serviceId,
                        action: 'approve',
                        actorId,
                        outcome: 'failed',
                        reason,
                        detail: { approvalId: updated.id },
                    })
                    return yield* Effect.fail(resumed.failure)
                }
                const view = yield* database.use((db) =>
                    findApprovalView(db, updated.id)
                )
                if (view === null) {
                    throw new Error(
                        `preview approval '${updated.id}' disappeared after approve`
                    )
                }
                yield* recordOperatorAction({
                    previewId: updated.previewId,
                    projectId: updated.projectId,
                    serviceId: updated.serviceId,
                    action: 'approve',
                    actorId,
                    outcome: 'succeeded',
                    reason: null,
                    detail: {
                        approvalId: updated.id,
                        previewStatus: resumed.success.status,
                    },
                })
                return { approval: view, preview: resumed.success }
            })
        }

        reject(
            approvalId: string,
            actorId: string,
            reason?: string
        ): ReturnType<PreviewAdmissionServiceShape['reject']> {
            return Effect.gen(function* () {
                const database = yield* FleetDb
                const approval = yield* database.use(async (db) => {
                    const [row] = await db
                        .select()
                        .from(previewApprovals)
                        .where(eq(previewApprovals.id, approvalId))
                        .limit(1)
                    return row ?? null
                })
                if (approval === null) {
                    yield* recordOperatorAction({
                        action: 'reject',
                        actorId,
                        outcome: 'refused',
                        reason: `No preview approval '${approvalId}'`,
                        detail: { approvalId },
                    })
                    return yield* new FleetNotFound({
                        reason: `No preview approval '${approvalId}'`,
                    })
                }
                if (approval.status !== 'pending') {
                    yield* recordOperatorAction({
                        previewId: approval.previewId,
                        projectId: approval.projectId,
                        serviceId: approval.serviceId,
                        action: 'reject',
                        actorId,
                        outcome: 'refused',
                        reason: 'preview_approval_not_pending',
                        detail: { approvalId, status: approval.status },
                    })
                    return yield* new FleetConflict({
                        reason: 'preview_approval_not_pending',
                    })
                }
                const now = new Date()
                const decisionReason = reason ?? 'rejected_by_operator'
                const updated = yield* database.use(async (db) => {
                    const [row] = await db
                        .update(previewApprovals)
                        .set({
                            status: 'rejected',
                            decidedBy: actorId,
                            decidedAt: now,
                            decisionReason,
                            updatedAt: now,
                        })
                        .where(
                            and(
                                eq(previewApprovals.id, approvalId),
                                eq(previewApprovals.status, 'pending')
                            )
                        )
                        .returning()
                    return row ?? null
                })
                if (updated === null) {
                    yield* recordOperatorAction({
                        previewId: approval.previewId,
                        projectId: approval.projectId,
                        serviceId: approval.serviceId,
                        action: 'reject',
                        actorId,
                        outcome: 'refused',
                        reason: 'preview_approval_not_pending',
                        detail: { approvalId },
                    })
                    return yield* new FleetConflict({
                        reason: 'preview_approval_not_pending',
                    })
                }

                const previews = yield* PullRequestPreviewsStore
                const preview = yield* previews.findById(updated.previewId)
                const outcomeResult = yield* Effect.result(
                    Effect.gen(function* () {
                        if (
                            preview === null ||
                            preview.status === 'destroyed' ||
                            preview.status === 'destroying'
                        ) {
                            return {
                                id: preview?.id ?? updated.previewId,
                                serviceId:
                                    preview?.serviceId ?? updated.serviceId,
                                status: preview?.status ?? 'skipped',
                                reason: 'approval_rejected',
                                deploymentId: preview?.deploymentId ?? null,
                            } satisfies PreviewOperatorOutcome
                        }
                        const marked = yield* previews.markSkipped(
                            preview.id,
                            'approval_rejected'
                        )
                        const status = yield* PreviewStatusService
                        const published = yield* Effect.result(
                            status.transition(preview, 'failure', {
                                description: 'Preview rejected',
                                targetUrl: null,
                                deliveryId: `approval-reject-${updated.id}`,
                            })
                        )
                        if (Result.isFailure(published)) {
                            yield* Effect.logWarning(
                                `Preview rejection status not published for ${preview.previewName}: ${describeFailure(published.failure)}`
                            )
                        }
                        return {
                            id: marked?.id ?? preview.id,
                            serviceId: marked?.serviceId ?? preview.serviceId,
                            status: marked?.status ?? 'skipped',
                            reason: 'approval_rejected',
                            deploymentId:
                                marked?.deploymentId ?? preview.deploymentId,
                        } satisfies PreviewOperatorOutcome
                    })
                )
                if (Result.isFailure(outcomeResult)) {
                    const failureReason = describeFailure(outcomeResult.failure)
                    yield* recordOperatorAction({
                        previewId: updated.previewId,
                        projectId: updated.projectId,
                        serviceId: updated.serviceId,
                        action: 'reject',
                        actorId,
                        outcome: 'failed',
                        reason: failureReason,
                        detail: { approvalId: updated.id },
                    })
                    return yield* Effect.fail(outcomeResult.failure)
                }
                const view = yield* database.use((db) =>
                    findApprovalView(db, updated.id)
                )
                if (view === null) {
                    throw new Error(
                        `preview approval '${updated.id}' disappeared after reject`
                    )
                }
                yield* recordOperatorAction({
                    previewId: updated.previewId,
                    projectId: updated.projectId,
                    serviceId: updated.serviceId,
                    action: 'reject',
                    actorId,
                    outcome: 'succeeded',
                    reason: decisionReason,
                    detail: {
                        approvalId: updated.id,
                        previewStatus: outcomeResult.success.status,
                    },
                })
                return { approval: view, preview: outcomeResult.success }
            })
        }
    }
}

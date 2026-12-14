import { oc } from '@orpc/contract'
import { openapi } from '@orpc/openapi'
import z from 'zod/v4'

import { deploymentStatusSchema } from '@deployer/contracts-entities'
import { standard, standardDomainErrorContracts } from '@deployer/orpc-utils'

/**
 * E04 — deployment depth: the node-step timeline, the timeline comparison, and
 * redeploy-from-source.
 *
 * ── WHY THE TIMELINE RECORDS ABSENCES ────────────────────────────────────────
 * The runtime persists queue claims, build/deploy stamps, a container-start log,
 * a readiness-gate log and a promotion ledger row — but no checkout stamp and no
 * scheduler placement stamp. A stage the rows do not prove is `not_recorded`
 * with the reason named, never interpolated: the screen must show the hole
 * instead of inventing a duration.
 *
 * ── WHY REDEPLOY PINS THE RECORDED COMMIT ────────────────────────────────────
 * A redeploy re-runs the recorded source, not the branch head: the sha the
 * original attempt built is fetched again, while the saved service configuration
 * (builder, env, resources) is reused as it stands today. A custom trigger
 * records no reproducible source, so the plan refuses it instead of guessing.
 */

export const deploymentTimelineStageKeySchema = z.enum([
    'queued',
    'source_pulled',
    'built',
    'scheduled',
    'started',
    'health_checked',
    'promoted',
])
export type DeploymentTimelineStageKey = z.output<
    typeof deploymentTimelineStageKeySchema
>

export const deploymentTimelineStageSchema = z.object({
    key: deploymentTimelineStageKeySchema,
    label: z.string(),
    state: z.enum(['recorded', 'not_recorded', 'skipped']),
    startedAt: z.string().nullable(),
    endedAt: z.string().nullable(),
    durationMs: z.number().int().nonnegative().nullable(),
    evidence: z.array(z.string()),
    detail: z.string().nullable(),
})
export type DeploymentTimelineStage = z.output<
    typeof deploymentTimelineStageSchema
>

export const deploymentTimelineSchema = z.object({
    deploymentId: z.uuid(),
    serviceId: z.uuid(),
    environment: z.string(),
    environmentId: z.uuid().nullable(),
    status: deploymentStatusSchema,
    commit: z.string().nullable(),
    createdAt: z.string(),
    completedAt: z.string().nullable(),
    wallClockMs: z.number().int().nullable(),
    stages: z.array(deploymentTimelineStageSchema),
    recordedStages: z.number().int().nonnegative(),
    unrecordedStages: z.number().int().nonnegative(),
    generatedAt: z.string(),
})
export type DeploymentTimeline = z.output<typeof deploymentTimelineSchema>

export const deploymentTimelineComparisonStageSchema = z.object({
    key: deploymentTimelineStageKeySchema,
    label: z.string(),
    leftDurationMs: z.number().int().nonnegative().nullable(),
    rightDurationMs: z.number().int().nonnegative().nullable(),
    // right − left; null unless BOTH durations were recorded, because a delta
    // against an invented zero would read as a measured regression.
    deltaMs: z.number().int().nullable(),
    state: z.enum(['both_recorded', 'one_recorded', 'not_recorded']),
})
export type DeploymentTimelineComparisonStage = z.output<
    typeof deploymentTimelineComparisonStageSchema
>

export const deploymentTimelineComparisonSchema = z.object({
    serviceId: z.uuid(),
    left: deploymentTimelineSchema,
    right: deploymentTimelineSchema,
    stages: z.array(deploymentTimelineComparisonStageSchema),
    wallClockDeltaMs: z.number().int().nullable(),
    generatedAt: z.string(),
})
export type DeploymentTimelineComparison = z.output<
    typeof deploymentTimelineComparisonSchema
>

export const deploymentRedeployCommitSchema = z.object({
    sha: z.string(),
    url: z.string().nullable(),
    authorName: z.string().nullable(),
    authorKnown: z.boolean(),
    authorReason: z.string(),
})
export type DeploymentRedeployCommit = z.output<
    typeof deploymentRedeployCommitSchema
>

export const deploymentRedeployBlockedSchema = z.object({
    code: z.enum([
        'source_unavailable',
        'status_running',
        'environment_paused',
    ]),
    reason: z.string(),
})
export type DeploymentRedeployBlocked = z.output<
    typeof deploymentRedeployBlockedSchema
>

export const deploymentRedeployPlanSchema = z.object({
    deploymentId: z.uuid(),
    serviceId: z.uuid(),
    environment: z.string(),
    environmentId: z.uuid().nullable(),
    commit: deploymentRedeployCommitSchema.nullable(),
    blocked: deploymentRedeployBlockedSchema.nullable(),
    reused: z.array(z.string()),
    rebuilt: z.array(z.string()),
    generatedAt: z.string(),
})
export type DeploymentRedeployPlan = z.output<
    typeof deploymentRedeployPlanSchema
>

export const deploymentRedeployResultSchema = z.object({
    deploymentId: z.uuid(),
    status: deploymentStatusSchema,
    message: z.string(),
    sourceDeploymentId: z.uuid(),
    commit: deploymentRedeployCommitSchema.nullable(),
    reused: z.array(z.string()),
    rebuilt: z.array(z.string()),
})
export type DeploymentRedeployResult = z.output<
    typeof deploymentRedeployResultSchema
>

const timelineOps = standard.zod(deploymentTimelineSchema, 'deploymentTimeline')

/** The node-step timeline of one attempt: what the rows prove, stage by stage. */
export const deploymentTimelineContract = timelineOps
    .read()
    .path('/:id/timeline')
    .summary('Read the deployment timeline')
    .input((b) => b.params(z.object({ id: z.uuid() })))
    .output(deploymentTimelineSchema)
    .errors((e) => [
        ...standardDomainErrorContracts(e, { without: ['conflict'] }),
    ])
    .build()

const compareOps = standard.zod(
    deploymentTimelineComparisonSchema,
    'deploymentCompare'
)

/** Two attempts of one service, stage by stage (delta = right − left). */
export const deploymentCompareContract = compareOps
    .read()
    .path('/:id/compare/:otherId')
    .summary('Compare two deployment timelines of the same service')
    .input((b) => b.params(z.object({ id: z.uuid(), otherId: z.uuid() })))
    .output(deploymentTimelineComparisonSchema)
    .errors((e) => [
        ...standardDomainErrorContracts(e, { without: ['conflict'] }),
    ])
    .build()

const redeployPlanOps = standard.zod(
    deploymentRedeployPlanSchema,
    'deploymentRedeployPlan'
)

/** What a redeploy from the recorded source would reuse and rebuild — or why it refuses. */
export const deploymentRedeployPlanContract = redeployPlanOps
    .read()
    .path('/:id/redeploy-source')
    .summary('Read the redeploy-from-source plan for a deployment')
    .input((b) => b.params(z.object({ id: z.uuid() })))
    .output(deploymentRedeployPlanSchema)
    .errors((e) => [
        ...standardDomainErrorContracts(e, { without: ['conflict'] }),
    ])
    .build()

const redeployOps = standard.zod(
    deploymentRedeployResultSchema,
    'deploymentRedeploy'
)

/**
 * Queue a fresh attempt from the recorded source (the pinned commit or the
 * stored upload) into the deployment's own environment. The saved service
 * configuration is reused as it stands; only the image and release plan are rebuilt.
 */
export const deploymentRedeployContract = redeployOps
    .create()
    .path('/:id/redeploy-source')
    .summary('Redeploy a deployment from its recorded source')
    .input((b) =>
        b.params(z.object({ id: z.uuid() })).body(
            z.object({
                reason: z.string().max(500).optional(),
            })
        )
    )
    .output(deploymentRedeployResultSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

/**
 * The four depth procedures as their own router, so the BFF can mount them
 * without importing the aggregate deployment router. Paths stay relative; the
 * prefix supplies `/deployments`.
 */
export const deploymentDepthRouter = oc
    .meta(openapi({ tags: ['Deployment'], prefix: '/deployments' }))
    .router({
        timeline: deploymentTimelineContract,
        compare: deploymentCompareContract,
        redeployPlan: deploymentRedeployPlanContract,
        redeploy: deploymentRedeployContract,
    })

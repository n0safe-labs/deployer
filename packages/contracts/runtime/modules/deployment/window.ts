import z from 'zod/v4'

import { standard, standardDomainErrorContracts } from '@deployer/orpc-utils'

import { deploymentStatusSchema, rollbackStatusSchema } from './schemas'

/**
 * The window summary behind the release chart: exact per-key counts plus every
 * deploy/rollback event in one range.
 *
 * ── WHY THIS EXISTS NEXT TO `deployment.list` ───────────────────────────────
 * The chart needs two facts a page of rows cannot give it:
 *
 *  1. Exact per-key counts for a window. A page of 100 undercounts row 101, and
 *     folding a page into "per environment" would quietly turn "the rest" into
 *     "nothing".
 *  2. The deploy and rollback events of the same window, newest first. A list
 *     ordered by `createdAt` cannot stop at a range boundary without walking
 *     pages until it passes `from`.
 *
 * Both are one SQL aggregate plus one ordered read here. Neither recomputes the
 * series identity owns: the bar heights stay identity's answer, and this read
 * only annotates them.
 *
 * ── ATTRIBUTION ─────────────────────────────────────────────────────────────
 * A deployment is grouped by its own `service`/`environment`/`status` and by the
 * UTC day it was created. A rollback is grouped through the deployment it
 * reverted for `service`/`environment`/`status` (a rollback has no environment of
 * its own), and by the UTC day it was created for `day` (a rollback is an event on
 * that day, even when the deployment it reverts is older). `from_deployment_id` is
 * NOT NULL with a cascading foreign key, so every rollback has a deployment to
 * attribute — there is no "unattributed" key here, unlike identity's series fold.
 */
export const deploymentWindowGroupBySchema = z.enum([
    'service',
    'environment',
    'status',
    'day',
])
export type DeploymentWindowGroupBy = z.infer<
    typeof deploymentWindowGroupBySchema
>

export const deploymentWindowQuerySchema = z.object({
    /** Inclusive start of the window. */
    from: z.coerce.date(),
    /** Inclusive end of the window. */
    to: z.coerce.date(),
    groupBy: deploymentWindowGroupBySchema.default('status'),
    /**
     * Narrow to these services. Each id is checked against the caller's membership.
     * At least one id when the key is present: an EMPTY list must not arrive, because
     * the read treats "no filter" as every service and two access checks disagree about
     * what an empty scope means — `assertReadAccess` resolves it without checking
     * anything, so accepting it here would widen a scoped caller to the whole platform.
     */
    serviceIds: z.array(z.uuid()).min(1).max(200).optional(),
    /** A scope the caller can name instead of a service list; checked the same way. */
    projectId: z.uuid().optional(),
    /** Newest events to return; the lane says how many it is showing. */
    markerLimit: z.coerce.number().int().min(1).max(1000).default(300),
})
export type DeploymentWindowQuery = z.infer<typeof deploymentWindowQuerySchema>

export const deploymentWindowCountSchema = z.object({
    /** The grouping key: service id, environment name, deployment status or `YYYY-MM-DD`. */
    key: z.string(),
    deployments: z.number().int().min(0),
    rollbacks: z.number().int().min(0),
})

export const deploymentWindowEventSchema = z.object({
    id: z.uuid(),
    kind: z.enum(['deploy', 'rollback']),
    /** When the event was created — the axis position of its marker. */
    at: z.coerce.date(),
    /** The deployment's status or the rollback's status; never a derived verdict. */
    outcome: z.union([deploymentStatusSchema, rollbackStatusSchema]),
    /**
     * The deployment the marker belongs to. For a rollback this is the deployment
     * it reverted (`from_deployment_id`), not the target it restored.
     */
    deploymentId: z.uuid(),
    serviceId: z.uuid(),
    environment: z.string(),
})
export type DeploymentWindowEvent = z.infer<typeof deploymentWindowEventSchema>

export const deploymentWindowSummarySchema = z.object({
    from: z.coerce.date(),
    to: z.coerce.date(),
    groupBy: deploymentWindowGroupBySchema,
    breakdown: z.array(deploymentWindowCountSchema),
    events: z.array(deploymentWindowEventSchema),
    /** True when `events` is a prefix of a longer lane: the UI must say so. */
    eventsTruncated: z.boolean(),
})
export type DeploymentWindowSummary = z.infer<
    typeof deploymentWindowSummarySchema
>

const deploymentWindowOps = standard.zod(
    deploymentWindowSummarySchema,
    'deploymentWindowSummary'
)

export const deploymentWindowContract = deploymentWindowOps
    .list()
    .path('/window-summary')
    .input((b) => b.query(deploymentWindowQuerySchema))
    .output(deploymentWindowSummarySchema)
    .errors((e) => [
        // 404/403 for the caller's access to the named scope; a pure read cannot
        // refuse with a state conflict, so no 409 is declared.
        ...standardDomainErrorContracts(e, { without: ['conflict'] }),
    ])
    .build()

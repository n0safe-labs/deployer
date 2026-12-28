import { oc } from '@orpc/contract'
import { openapi } from '@orpc/openapi'
import z from 'zod/v4'

import {
    deploymentStatusSchema,
    rollbackStatusSchema,
} from '@deployer/contracts-entities'
import { standard, standardDomainErrorContracts } from '@deployer/orpc-utils'

import {
    serviceScheduleKindSchema,
    serviceScheduleOverlapSchema,
    serviceScheduleStepSchema,
} from '../schedule/schemas'

/**
 * Peer-only runtime reads.
 *
 * Runtime owns `deployments`, `deployment_rollbacks` and `service_schedules`.
 * Peers (identity analytics, project, health, fleet, BFF) read those rows
 * through this contract instead of opening runtime tables; the signed system
 * actor audience is `runtime`.
 */

const MAX_SERVICE_IDS = 500

const serviceIdsSchema = z.array(z.uuid()).max(MAX_SERVICE_IDS)

export const runtimeDeploymentsByIdsInputSchema = z.object({
    ids: z.array(z.uuid()).max(MAX_SERVICE_IDS),
})
export type RuntimeDeploymentsByIdsInput = z.infer<
    typeof runtimeDeploymentsByIdsInputSchema
>

export const runtimeDeploymentsByIdsRowSchema = z.object({
    id: z.uuid(),
    serviceId: z.uuid(),
    status: deploymentStatusSchema,
    environment: z.string(),
    environmentId: z.uuid().nullable(),
    containerName: z.string().nullable(),
    containerImage: z.string().nullable(),
    createdAt: z.date(),
    deployCompletedAt: z.date().nullable(),
    errorMessage: z.string().nullable(),
})
export type RuntimeDeploymentsByIdsRow = z.infer<
    typeof runtimeDeploymentsByIdsRowSchema
>

export const runtimeDeploymentsByIdsOutputSchema = z.object({
    rows: z.array(runtimeDeploymentsByIdsRowSchema),
})
export type RuntimeDeploymentsByIdsOutput = z.infer<
    typeof runtimeDeploymentsByIdsOutputSchema
>

export const runtimeDeploymentSummaryRowSchema = z.object({
    id: z.uuid(),
    serviceId: z.uuid(),
    status: deploymentStatusSchema,
    createdAt: z.date(),
    deployCompletedAt: z.date().nullable(),
    errorMessage: z.string().nullable(),
})
export type RuntimeDeploymentSummaryRow = z.infer<
    typeof runtimeDeploymentSummaryRowSchema
>

export const runtimeLatestDeploymentsByServiceInputSchema = z.object({
    serviceIds: serviceIdsSchema,
})
export type RuntimeLatestDeploymentsByServiceInput = z.infer<
    typeof runtimeLatestDeploymentsByServiceInputSchema
>

export const runtimeLatestDeploymentsByServiceOutputSchema = z.object({
    rows: z.array(runtimeDeploymentSummaryRowSchema),
})
export type RuntimeLatestDeploymentsByServiceOutput = z.infer<
    typeof runtimeLatestDeploymentsByServiceOutputSchema
>

export const runtimeDeploymentsInRangeInputSchema = z.object({
    start: z.coerce.date(),
    end: z.coerce.date(),
    serviceIds: serviceIdsSchema.optional(),
})
export type RuntimeDeploymentsInRangeInput = z.infer<
    typeof runtimeDeploymentsInRangeInputSchema
>

export const runtimeDeploymentsInRangeOutputSchema = z.object({
    rows: z.array(runtimeDeploymentSummaryRowSchema),
})
export type RuntimeDeploymentsInRangeOutput = z.infer<
    typeof runtimeDeploymentsInRangeOutputSchema
>

export const runtimeRollbacksInRangeInputSchema = z.object({
    start: z.coerce.date(),
    end: z.coerce.date(),
})
export type RuntimeRollbacksInRangeInput = z.infer<
    typeof runtimeRollbacksInRangeInputSchema
>

export const runtimeRollbacksInRangeRowSchema = z.object({
    fromDeploymentId: z.uuid(),
    status: rollbackStatusSchema,
    startedAt: z.date().nullable(),
    completedAt: z.date().nullable(),
})
export type RuntimeRollbacksInRangeRow = z.infer<
    typeof runtimeRollbacksInRangeRowSchema
>

export const runtimeRollbacksInRangeOutputSchema = z.object({
    rows: z.array(runtimeRollbacksInRangeRowSchema),
})
export type RuntimeRollbacksInRangeOutput = z.infer<
    typeof runtimeRollbacksInRangeOutputSchema
>

export const runtimeDeploymentStatsByServiceInputSchema = z.object({
    serviceIds: serviceIdsSchema,
    monthStart: z.coerce.date(),
})
export type RuntimeDeploymentStatsByServiceInput = z.infer<
    typeof runtimeDeploymentStatsByServiceInputSchema
>

export const runtimeDeploymentStatsByServiceStatSchema = z.object({
    serviceId: z.uuid(),
    latest: z
        .object({
            id: z.uuid(),
            status: deploymentStatusSchema,
            createdAt: z.date(),
        })
        .nullable(),
    thisMonth: z.number().int().nonnegative(),
    live: z.number().int().nonnegative(),
})
export type RuntimeDeploymentStatsByServiceStat = z.infer<
    typeof runtimeDeploymentStatsByServiceStatSchema
>

export const runtimeDeploymentStatsByServiceOutputSchema = z.object({
    stats: z.array(runtimeDeploymentStatsByServiceStatSchema),
})
export type RuntimeDeploymentStatsByServiceOutput = z.infer<
    typeof runtimeDeploymentStatsByServiceOutputSchema
>

export const runtimeLatestSuccessfulDeploymentAtInputSchema = z.object({
    environmentId: z.uuid(),
    serviceId: z.uuid().optional(),
    organizationId: z.string().optional(),
})
export type RuntimeLatestSuccessfulDeploymentAtInput = z.infer<
    typeof runtimeLatestSuccessfulDeploymentAtInputSchema
>

export const runtimeLatestSuccessfulDeploymentAtOutputSchema = z.object({
    deployment: z
        .object({
            id: z.uuid(),
            status: deploymentStatusSchema,
            createdAt: z.date(),
            deployCompletedAt: z.date().nullable(),
        })
        .nullable(),
})
export type RuntimeLatestSuccessfulDeploymentAtOutput = z.infer<
    typeof runtimeLatestSuccessfulDeploymentAtOutputSchema
>

export const runtimeEnvironmentDeploymentStatusesInputSchema = z.object({
    environmentId: z.uuid(),
    serviceIds: serviceIdsSchema,
})
export type RuntimeEnvironmentDeploymentStatusesInput = z.infer<
    typeof runtimeEnvironmentDeploymentStatusesInputSchema
>

export const runtimeEnvironmentDeploymentStatusRowSchema = z.object({
    serviceId: z.uuid(),
    status: deploymentStatusSchema,
    environmentId: z.uuid(),
    createdAt: z.date(),
})
export type RuntimeEnvironmentDeploymentStatusRow = z.infer<
    typeof runtimeEnvironmentDeploymentStatusRowSchema
>

export const runtimeEnvironmentDeploymentStatusesOutputSchema = z.object({
    rows: z.array(runtimeEnvironmentDeploymentStatusRowSchema),
})
export type RuntimeEnvironmentDeploymentStatusesOutput = z.infer<
    typeof runtimeEnvironmentDeploymentStatusesOutputSchema
>

export const runtimeLatestSuccessfulEnvironmentByServiceInputSchema = z.object({
    serviceIds: serviceIdsSchema,
})
export type RuntimeLatestSuccessfulEnvironmentByServiceInput = z.infer<
    typeof runtimeLatestSuccessfulEnvironmentByServiceInputSchema
>

export const runtimeLatestSuccessfulEnvironmentByServiceRowSchema = z.object({
    serviceId: z.uuid(),
    environmentId: z.uuid().nullable(),
    environment: z.string(),
    status: deploymentStatusSchema,
    createdAt: z.date(),
})
export type RuntimeLatestSuccessfulEnvironmentByServiceRow = z.infer<
    typeof runtimeLatestSuccessfulEnvironmentByServiceRowSchema
>

export const runtimeLatestSuccessfulEnvironmentByServiceOutputSchema = z.object({
    rows: z.array(runtimeLatestSuccessfulEnvironmentByServiceRowSchema),
})
export type RuntimeLatestSuccessfulEnvironmentByServiceOutput = z.infer<
    typeof runtimeLatestSuccessfulEnvironmentByServiceOutputSchema
>

export const runtimeContainerServiceMapOutputSchema = z.object({
    rows: z.array(
        z.object({
            containerName: z.string(),
            serviceId: z.uuid(),
        })
    ),
})
export type RuntimeContainerServiceMapOutput = z.infer<
    typeof runtimeContainerServiceMapOutputSchema
>

export const runtimeDeploymentRouteFactRowSchema = z.object({
    id: z.uuid(),
    serviceId: z.uuid(),
    status: deploymentStatusSchema,
    environment: z.string(),
    containerName: z.string().nullable(),
    metadata: z.record(z.string(), z.unknown()).nullable(),
    createdAt: z.date(),
})
export type RuntimeDeploymentRouteFactRow = z.infer<
    typeof runtimeDeploymentRouteFactRowSchema
>

export const runtimeDeploymentRouteFactsOutputSchema = z.object({
    rows: z.array(runtimeDeploymentRouteFactRowSchema),
})
export type RuntimeDeploymentRouteFactsOutput = z.infer<
    typeof runtimeDeploymentRouteFactsOutputSchema
>

export const runtimeDeploymentAccessRouteFactsOutputSchema = z.object({
    rows: z.array(runtimeDeploymentRouteFactRowSchema),
})
export type RuntimeDeploymentAccessRouteFactsOutput = z.infer<
    typeof runtimeDeploymentAccessRouteFactsOutputSchema
>

export const runtimeDeploymentEventContextInputSchema = z.object({
    deploymentId: z.uuid(),
})
export type RuntimeDeploymentEventContextInput = z.infer<
    typeof runtimeDeploymentEventContextInputSchema
>

export const runtimeDeploymentEventContextOutputSchema = z.object({
    row: z
        .object({
            serviceId: z.uuid(),
            environment: z.string(),
            environmentId: z.uuid().nullable(),
        })
        .nullable(),
})
export type RuntimeDeploymentEventContextOutput = z.infer<
    typeof runtimeDeploymentEventContextOutputSchema
>

export const runtimeSchedulesByServiceIdsInputSchema = z.object({
    serviceIds: serviceIdsSchema,
})
export type RuntimeSchedulesByServiceIdsInput = z.infer<
    typeof runtimeSchedulesByServiceIdsInputSchema
>

export const runtimeSchedulesByServiceIdsRowSchema = z.object({
    id: z.uuid(),
    serviceId: z.uuid(),
    name: z.string(),
    enabled: z.boolean(),
    scheduleKind: serviceScheduleKindSchema,
    expression: z.string(),
    timezone: z.string(),
    overlap: serviceScheduleOverlapSchema,
    command: z.string().nullable(),
    steps: z.array(serviceScheduleStepSchema).nullable(),
    retries: z.number().int().min(0),
    timeoutSeconds: z.number().int().positive(),
    ttlSeconds: z.number().int().positive(),
})
export type RuntimeSchedulesByServiceIdsRow = z.infer<
    typeof runtimeSchedulesByServiceIdsRowSchema
>

export const runtimeSchedulesByServiceIdsOutputSchema = z.object({
    rows: z.array(runtimeSchedulesByServiceIdsRowSchema),
})
export type RuntimeSchedulesByServiceIdsOutput = z.infer<
    typeof runtimeSchedulesByServiceIdsOutputSchema
>

export const runtimeEncryptedColumnKeyCountsOutputSchema = z.object({
    columns: z.array(
        z.object({
            table: z.string(),
            column: z.string(),
            byKey: z.record(z.string(), z.number()),
        })
    ),
    totals: z.record(z.string(), z.number()),
})
export type RuntimeEncryptedColumnKeyCountsOutput = z.infer<
    typeof runtimeEncryptedColumnKeyCountsOutputSchema
>

const deploymentsByIdsOps = standard.zod(
    runtimeDeploymentsByIdsOutputSchema,
    'runtimeDeploymentsByIds'
)
const latestDeploymentsByServiceOps = standard.zod(
    runtimeLatestDeploymentsByServiceOutputSchema,
    'runtimeLatestDeploymentsByService'
)
const deploymentsInRangeOps = standard.zod(
    runtimeDeploymentsInRangeOutputSchema,
    'runtimeDeploymentsInRange'
)
const rollbacksInRangeOps = standard.zod(
    runtimeRollbacksInRangeOutputSchema,
    'runtimeRollbacksInRange'
)
const deploymentStatsByServiceOps = standard.zod(
    runtimeDeploymentStatsByServiceOutputSchema,
    'runtimeDeploymentStatsByService'
)
const latestSuccessfulDeploymentAtOps = standard.zod(
    runtimeLatestSuccessfulDeploymentAtOutputSchema,
    'runtimeLatestSuccessfulDeploymentAt'
)
const environmentDeploymentStatusesOps = standard.zod(
    runtimeEnvironmentDeploymentStatusesOutputSchema,
    'runtimeEnvironmentDeploymentStatuses'
)
const latestSuccessfulEnvironmentByServiceOps = standard.zod(
    runtimeLatestSuccessfulEnvironmentByServiceOutputSchema,
    'runtimeLatestSuccessfulEnvironmentByService'
)
const containerServiceMapOps = standard.zod(
    runtimeContainerServiceMapOutputSchema,
    'runtimeContainerServiceMap'
)
const deploymentRouteFactsOps = standard.zod(
    runtimeDeploymentRouteFactsOutputSchema,
    'runtimeDeploymentRouteFacts'
)
const deploymentAccessRouteFactsOps = standard.zod(
    runtimeDeploymentAccessRouteFactsOutputSchema,
    'runtimeDeploymentAccessRouteFacts'
)
const deploymentEventContextOps = standard.zod(
    runtimeDeploymentEventContextOutputSchema,
    'runtimeDeploymentEventContext'
)
const schedulesByServiceIdsOps = standard.zod(
    runtimeSchedulesByServiceIdsOutputSchema,
    'runtimeSchedulesByServiceIds'
)
const encryptedColumnKeyCountsOps = standard.zod(
    runtimeEncryptedColumnKeyCountsOutputSchema,
    'runtimeEncryptedColumnKeyCounts'
)

const errors = (e: Parameters<typeof standardDomainErrorContracts>[0]) => [
    ...standardDomainErrorContracts(e),
]

export const runtimeInternalReadsContract = oc
    .meta(
        openapi({
            tags: ['Runtime internal reads'],
            prefix: '/internal/runtime/reads',
        })
    )
    .router({
        deploymentsByIds: deploymentsByIdsOps
            .create()
            .path('/deployments/by-ids')
            .input((b) => b.body(runtimeDeploymentsByIdsInputSchema))
            .output(runtimeDeploymentsByIdsOutputSchema)
            .errors(errors)
            .build(),
        latestDeploymentsByService: latestDeploymentsByServiceOps
            .create()
            .path('/deployments/latest-by-service')
            .input((b) =>
                b.body(runtimeLatestDeploymentsByServiceInputSchema)
            )
            .output(runtimeLatestDeploymentsByServiceOutputSchema)
            .errors(errors)
            .build(),
        deploymentsInRange: deploymentsInRangeOps
            .create()
            .path('/deployments/in-range')
            .input((b) => b.body(runtimeDeploymentsInRangeInputSchema))
            .output(runtimeDeploymentsInRangeOutputSchema)
            .errors(errors)
            .build(),
        rollbacksInRange: rollbacksInRangeOps
            .create()
            .path('/rollbacks/in-range')
            .input((b) => b.body(runtimeRollbacksInRangeInputSchema))
            .output(runtimeRollbacksInRangeOutputSchema)
            .errors(errors)
            .build(),
        deploymentStatsByService: deploymentStatsByServiceOps
            .create()
            .path('/deployments/stats-by-service')
            .input((b) => b.body(runtimeDeploymentStatsByServiceInputSchema))
            .output(runtimeDeploymentStatsByServiceOutputSchema)
            .errors(errors)
            .build(),
        latestSuccessfulDeploymentAt: latestSuccessfulDeploymentAtOps
            .create()
            .path('/deployments/latest-successful-at')
            .input((b) =>
                b.body(runtimeLatestSuccessfulDeploymentAtInputSchema)
            )
            .output(runtimeLatestSuccessfulDeploymentAtOutputSchema)
            .errors(errors)
            .build(),
        environmentDeploymentStatuses: environmentDeploymentStatusesOps
            .create()
            .path('/deployments/environment-statuses')
            .input((b) =>
                b.body(runtimeEnvironmentDeploymentStatusesInputSchema)
            )
            .output(runtimeEnvironmentDeploymentStatusesOutputSchema)
            .errors(errors)
            .build(),
        latestSuccessfulEnvironmentByService:
            latestSuccessfulEnvironmentByServiceOps
                .create()
                .path('/deployments/latest-successful-environment-by-service')
                .input((b) =>
                    b.body(
                        runtimeLatestSuccessfulEnvironmentByServiceInputSchema
                    )
                )
                .output(
                    runtimeLatestSuccessfulEnvironmentByServiceOutputSchema
                )
                .errors(errors)
                .build(),
        containerServiceMap: containerServiceMapOps
            .create()
            .path('/deployments/container-service-map')
            .input((b) => b.body(z.object({})))
            .output(runtimeContainerServiceMapOutputSchema)
            .errors(errors)
            .build(),
        deploymentRouteFacts: deploymentRouteFactsOps
            .create()
            .path('/deployments/route-facts')
            .input((b) => b.body(z.object({})))
            .output(runtimeDeploymentRouteFactsOutputSchema)
            .errors(errors)
            .build(),
        deploymentAccessRouteFacts: deploymentAccessRouteFactsOps
            .create()
            .path('/deployments/access-route-facts')
            .input((b) => b.body(z.object({})))
            .output(runtimeDeploymentAccessRouteFactsOutputSchema)
            .errors(errors)
            .build(),
        deploymentEventContext: deploymentEventContextOps
            .create()
            .path('/deployments/event-context')
            .input((b) => b.body(runtimeDeploymentEventContextInputSchema))
            .output(runtimeDeploymentEventContextOutputSchema)
            .errors(errors)
            .build(),
        schedulesByServiceIds: schedulesByServiceIdsOps
            .create()
            .path('/schedules/by-service-ids')
            .input((b) => b.body(runtimeSchedulesByServiceIdsInputSchema))
            .output(runtimeSchedulesByServiceIdsOutputSchema)
            .errors(errors)
            .build(),
        encryptedColumnKeyCounts: encryptedColumnKeyCountsOps
            .create()
            .path('/encrypted-column-key-counts')
            .input((b) => b.body(z.object({})))
            .output(runtimeEncryptedColumnKeyCountsOutputSchema)
            .errors(errors)
            .build(),
    })

export type RuntimeInternalReadsContract = typeof runtimeInternalReadsContract

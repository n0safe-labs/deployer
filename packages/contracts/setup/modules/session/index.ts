import { oc } from '@orpc/contract'
import { openapi } from '@orpc/openapi'
import z from 'zod/v4'

import { standard, standardDomainErrorContracts } from '@deployer/orpc-utils'

import {
    setupApplyInputSchema,
    setupCancelInputSchema,
    setupConfigurationUpdateSchema,
    setupDestinationViewSchema,
    setupEventSchema,
    setupMeshJoinInputSchema,
    setupMeshJoinResultSchema,
    setupMeshStatusSchema,
    setupMeshTokenInputSchema,
    setupMeshTokenResultSchema,
    setupPreflightReportSchema,
    setupProbeDbResultSchema,
    setupRetryInputSchema,
    setupSessionDraftSchema,
    setupSessionHealthSchema,
    setupSnapshotSchema,
    setupValidationViewSchema,
} from './schemas'

const snapshotOps = standard.zod(setupSnapshotSchema, 'setupSnapshot')
const updateOps = standard.zod(
    setupConfigurationUpdateSchema,
    'setupConfigurationUpdate'
)
const validateOps = standard.zod(setupValidationViewSchema, 'setupValidation')
const applyOps = standard.zod(setupSnapshotSchema, 'setupApply')
const retryOps = standard.zod(setupSnapshotSchema, 'setupRetry')
const cancelOps = standard.zod(setupSnapshotSchema, 'setupCancel')
const preflightOps = standard.zod(setupPreflightReportSchema, 'setupPreflight')
const probeOps = standard.zod(setupProbeDbResultSchema, 'setupProbeDb')
const destinationOps = standard.zod(
    setupDestinationViewSchema,
    'setupDestination'
)
const healthOps = standard.zod(setupSessionHealthSchema, 'setupSessionHealth')
const meshStatusOps = standard.zod(setupMeshStatusSchema, 'setupMeshStatus')
const meshJoinOps = standard.zod(setupMeshJoinResultSchema, 'setupMeshJoin')
const meshTokenOps = standard.zod(setupMeshTokenResultSchema, 'setupMeshToken')

export const setupSessionContract = oc
    .meta(openapi({ tags: ['SetupSession'], prefix: '/setup/session' }))
    .router({
        session: {
            health: healthOps
                .list()
                .path('/health')
                .input(z.object({}))
                .output(setupSessionHealthSchema)
                .errors((e) => [...standardDomainErrorContracts(e)])
                .build(),

            snapshot: snapshotOps
                .list()
                .path('/snapshot')
                .input(z.object({}))
                .output(setupSnapshotSchema)
                .errors((e) => [...standardDomainErrorContracts(e)])
                .build(),

            update: updateOps
                .create()
                .path('/update')
                .input(setupConfigurationUpdateSchema)
                .output(setupSnapshotSchema)
                .errors((e) => [...standardDomainErrorContracts(e)])
                .build(),

            validate: validateOps
                .create()
                .path('/validate')
                .input(
                    z.object({
                        revision: z.number().int().positive(),
                    })
                )
                .output(setupValidationViewSchema)
                .errors((e) => [...standardDomainErrorContracts(e)])
                .build(),

            draft: snapshotOps
                .list()
                .path('/draft')
                .input(z.object({}))
                .output(setupSessionDraftSchema)
                .errors((e) => [...standardDomainErrorContracts(e)])
                .build(),

            apply: applyOps
                .create()
                .path('/apply')
                .input(setupApplyInputSchema)
                .output(setupSnapshotSchema)
                .errors((e) => [...standardDomainErrorContracts(e)])
                .build(),

            retry: retryOps
                .create()
                .path('/retry')
                .input(setupRetryInputSchema)
                .output(setupSnapshotSchema)
                .errors((e) => [...standardDomainErrorContracts(e)])
                .build(),

            cancel: cancelOps
                .create()
                .path('/cancel')
                .input(setupCancelInputSchema)
                .output(setupSnapshotSchema)
                .errors((e) => [...standardDomainErrorContracts(e)])
                .build(),

            events: snapshotOps
                .list()
                .path('/events')
                .input(
                    z.object({
                        afterSequence: z
                            .number()
                            .int()
                            .nonnegative()
                            .optional(),
                    })
                )
                .output((b) => b.observable(setupEventSchema))
                .errors((e) => [...standardDomainErrorContracts(e)])
                .build(),

            preflight: preflightOps
                .list()
                .path('/preflight')
                .input(z.object({}))
                .output(setupPreflightReportSchema)
                .errors((e) => [...standardDomainErrorContracts(e)])
                .build(),

            probeDatabase: probeOps
                .create()
                .path('/probe')
                .input(z.object({ url: z.string().min(1) }))
                .output(setupProbeDbResultSchema)
                .errors((e) => [...standardDomainErrorContracts(e)])
                .build(),

            destination: destinationOps
                .list()
                .path('/destination')
                .input(z.object({}))
                .output(setupDestinationViewSchema)
                .errors((e) => [...standardDomainErrorContracts(e)])
                .build(),

            mesh: {
                status: meshStatusOps
                    .list()
                    .path('/mesh/status')
                    .input(z.object({}))
                    .output(setupMeshStatusSchema)
                    .errors((e) => [...standardDomainErrorContracts(e)])
                    .build(),
                join: meshJoinOps
                    .create()
                    .path('/mesh/join')
                    .input(setupMeshJoinInputSchema)
                    .output(setupMeshJoinResultSchema)
                    .errors((e) => [...standardDomainErrorContracts(e)])
                    .build(),
                token: meshTokenOps
                    .create()
                    .path('/mesh/token')
                    .input(setupMeshTokenInputSchema)
                    .output(setupMeshTokenResultSchema)
                    .errors((e) => [...standardDomainErrorContracts(e)])
                    .build(),
            },
        },
    })

export type SetupSessionContract = typeof setupSessionContract

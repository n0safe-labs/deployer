import { oc } from '@orpc/contract'
import { openapi } from '@orpc/openapi'

import {
    standard,
    standardDomainErrorContracts,
    type ErrorDefinitionBuilder,
} from '@deployer/orpc-utils'

import {
    buildAttestationInvalidPayloadSchema,
    buildSandboxDependencyPayloadSchema,
    buildSandboxRefusedPayloadSchema,
    buildWorkerSchema,
    buildSandboxJobSchema,
    completeBuildJobOutputSchema,
    dispatchNextOutputSchema,
    registerBuilderInputSchema,
    buildWorkerParamsSchema,
    heartbeatWorkerInputSchema,
    enqueueBuildJobInputSchema,
    dispatchNextInputSchema,
    completeBuildJobInputSchema,
    failBuildJobInputSchema,
    cancelBuildJobInputSchema,
} from './schemas'

export const BUILD_SANDBOX_REFUSED_CODE = 'BUILD_SANDBOX_REFUSED'
export const BUILD_SANDBOX_DEPENDENCY_CODE = 'BUILD_SANDBOX_DEPENDENCY_MISSING'
export const BUILD_ATTESTATION_INVALID_CODE = 'BUILD_ATTESTATION_INVALID'

export function buildSandboxRefusedError(
    e: (code?: string) => ErrorDefinitionBuilder
) {
    return e(BUILD_SANDBOX_REFUSED_CODE)
        .message('Build sandbox request was refused')
        .status(409)
        .data(buildSandboxRefusedPayloadSchema)
}

export function buildSandboxDependencyError(
    e: (code?: string) => ErrorDefinitionBuilder
) {
    return e(BUILD_SANDBOX_DEPENDENCY_CODE)
        .message('Build sandbox dependency is missing')
        .status(424)
        .data(buildSandboxDependencyPayloadSchema)
}

export function buildAttestationInvalidError(
    e: (code?: string) => ErrorDefinitionBuilder
) {
    return e(BUILD_ATTESTATION_INVALID_CODE)
        .message('Build attestation is invalid')
        .status(400)
        .data(buildAttestationInvalidPayloadSchema)
}

const sandboxErrors = (e: (code?: string) => ErrorDefinitionBuilder) => [
    ...standardDomainErrorContracts(e),
    buildSandboxRefusedError(e),
    buildSandboxDependencyError(e),
    buildAttestationInvalidError(e),
]

const registerOps = standard.zod(buildWorkerSchema, 'registerBuildWorker')
const heartbeatOps = standard.zod(buildWorkerSchema, 'heartbeatBuildWorker')
const enqueueOps = standard.zod(buildSandboxJobSchema, 'enqueueBuildSandboxJob')
const dispatchOps = standard.zod(
    dispatchNextOutputSchema,
    'dispatchNextBuildSandboxJob'
)
const completeOps = standard.zod(
    completeBuildJobOutputSchema,
    'completeBuildSandboxJob'
)
const failOps = standard.zod(buildSandboxJobSchema, 'failBuildSandboxJob')
const cancelOps = standard.zod(buildSandboxJobSchema, 'cancelBuildSandboxJob')

export const registerBuildWorkerContract = registerOps
    .create()
    .path('/build-workers')
    .summary('Register a rootless BuildKit builder worker')
    .input((b) => b.body(registerBuilderInputSchema))
    .output(buildWorkerSchema)
    .tags('Build sandbox')
    .errors(sandboxErrors)
    .build()

export const heartbeatBuildWorkerContract = heartbeatOps
    .create()
    .path('/build-workers/{workerId}/heartbeat')
    .summary('Heartbeat a builder worker and refresh its capabilities')
    .input((b) =>
        b.params(buildWorkerParamsSchema).body(heartbeatWorkerInputSchema)
    )
    .output(buildWorkerSchema)
    .tags('Build sandbox')
    .errors(sandboxErrors)
    .build()

export const enqueueBuildSandboxJobContract = enqueueOps
    .create()
    .path('/build-jobs')
    .summary('Idempotently enqueue one isolated build job')
    .input((b) => b.body(enqueueBuildJobInputSchema))
    .output(buildSandboxJobSchema)
    .tags('Build sandbox')
    .errors(sandboxErrors)
    .build()

export const dispatchNextBuildSandboxJobContract = dispatchOps
    .create()
    .path('/build-jobs/dispatch')
    .summary('Lease the next queued build job to an eligible builder')
    .input((b) => b.body(dispatchNextInputSchema))
    .output(dispatchNextOutputSchema)
    .tags('Build sandbox')
    .errors(sandboxErrors)
    .build()

export const completeBuildSandboxJobContract = completeOps
    .create()
    .path('/build-jobs/complete')
    .summary('Complete a leased build job with a verified attestation')
    .input((b) => b.body(completeBuildJobInputSchema))
    .output(completeBuildJobOutputSchema)
    .tags('Build sandbox')
    .errors(sandboxErrors)
    .build()

export const failBuildSandboxJobContract = failOps
    .create()
    .path('/build-jobs/fail')
    .summary('Fail a leased build job')
    .input((b) => b.body(failBuildJobInputSchema))
    .output(buildSandboxJobSchema)
    .tags('Build sandbox')
    .errors(sandboxErrors)
    .build()

export const cancelBuildSandboxJobContract = cancelOps
    .create()
    .path('/build-jobs/cancel')
    .summary('Cancel a queued or leased build job')
    .input((b) => b.body(cancelBuildJobInputSchema))
    .output(buildSandboxJobSchema)
    .tags('Build sandbox')
    .errors(sandboxErrors)
    .build()

/** The runtime's isolated build sandbox procedures. */
export const buildSandboxContract = oc
    .meta(openapi({ tags: ['Build sandbox'], prefix: '/build-sandbox' }))
    .router({
        registerBuilder: registerBuildWorkerContract,
        heartbeat: heartbeatBuildWorkerContract,
        enqueueJob: enqueueBuildSandboxJobContract,
        dispatchNext: dispatchNextBuildSandboxJobContract,
        completeJob: completeBuildSandboxJobContract,
        failJob: failBuildSandboxJobContract,
        cancelJob: cancelBuildSandboxJobContract,
    })

export type BuildSandboxContract = typeof buildSandboxContract

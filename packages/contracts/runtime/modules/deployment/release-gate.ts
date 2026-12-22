import { oc } from '@orpc/contract'
import { openapi } from '@orpc/openapi'
import z from 'zod/v4'

import {
    standard,
    standardDomainErrorContracts,
    type ErrorDefinitionBuilder,
} from '@deployer/orpc-utils'

// ─── Errors ──────────────────────────────────────────────────────────────────

export const releaseGateRefusedPayloadSchema = z.object({
    code: z.string(),
    message: z.string(),
    reason: z.string(),
    dependency: z.string().nullable(),
    manualPath: z.string().nullable(),
})
export type ReleaseGateRefusedPayload = z.output<
    typeof releaseGateRefusedPayloadSchema
>

export const smokeGateFailedPayloadSchema = z.object({
    code: z.literal('smoke_gate_failed'),
    message: z.string(),
    reason: z.string(),
    deploymentId: z.uuid(),
    runId: z.uuid().nullable(),
    failedChecks: z.array(z.string()),
})
export type SmokeGateFailedPayload = z.output<
    typeof smokeGateFailedPayloadSchema
>

export const smokeGateNotRunPayloadSchema = z.object({
    code: z.literal('smoke_gate_not_run'),
    message: z.string(),
    reason: z.string(),
    deploymentId: z.uuid(),
    runId: z.uuid().nullable(),
    status: z.enum([
        'not_run',
        'not_configured',
        'refused',
        'pending',
        'running',
    ]),
    refusalCode: z.string().nullable(),
})
export type SmokeGateNotRunPayload = z.output<
    typeof smokeGateNotRunPayloadSchema
>

export const trafficShadowRefusedPayloadSchema = z.object({
    code: z.string(),
    message: z.string(),
    reason: z.string(),
    dependency: z.string().nullable(),
    manualPath: z.string().nullable(),
})
export type TrafficShadowRefusedPayload = z.output<
    typeof trafficShadowRefusedPayloadSchema
>

export const RELEASE_GATE_REFUSED_CODE = 'RELEASE_GATE_REFUSED'
export const SMOKE_GATE_FAILED_CODE = 'SMOKE_GATE_FAILED'
export const SMOKE_GATE_NOT_RUN_CODE = 'SMOKE_GATE_NOT_RUN'
export const TRAFFIC_SHADOW_REFUSED_CODE = 'TRAFFIC_SHADOW_REFUSED'

export function releaseGateRefusedError(
    e: (code?: string) => ErrorDefinitionBuilder
) {
    return e(RELEASE_GATE_REFUSED_CODE)
        .message('Release gate request was refused')
        .status(400)
        .data(releaseGateRefusedPayloadSchema)
}

export function smokeGateFailedError(
    e: (code?: string) => ErrorDefinitionBuilder
) {
    return e(SMOKE_GATE_FAILED_CODE)
        .message('Smoke gate failed; the weight flip is blocked')
        .status(409)
        .data(smokeGateFailedPayloadSchema)
}

export function smokeGateNotRunError(
    e: (code?: string) => ErrorDefinitionBuilder
) {
    return e(SMOKE_GATE_NOT_RUN_CODE)
        .message('Smoke gate has not passed; the weight flip is blocked')
        .status(409)
        .data(smokeGateNotRunPayloadSchema)
}

export function trafficShadowRefusedError(
    e: (code?: string) => ErrorDefinitionBuilder
) {
    return e(TRAFFIC_SHADOW_REFUSED_CODE)
        .message('Traffic shadow request was refused')
        .status(400)
        .data(trafficShadowRefusedPayloadSchema)
}

// ─── Candidate + checks ──────────────────────────────────────────────────────

export const releaseGateCandidateTargetSchema = z
    .object({
        /** Private-lane host or IP, without scheme. */
        host: z.string().trim().min(1).max(255).optional(),
        /** Explicit private URL; http/https only. */
        url: z.url().max(2048).optional(),
        /** Docker candidate container on the private lane/network. */
        containerName: z.string().trim().min(1).max(255).optional(),
        /** Swarm candidate service created by the canary runner. */
        swarmServiceName: z.string().trim().min(1).max(255).optional(),
        /** Private network both candidate and probe join, when named. */
        network: z.string().trim().min(1).max(128).optional(),
        port: z.number().int().min(1).max(65535).optional(),
    })
    .refine(
        (value) =>
            value.host !== undefined ||
            value.url !== undefined ||
            value.containerName !== undefined ||
            value.swarmServiceName !== undefined,
        {
            message:
                'A candidate target needs at least one of host, url, containerName or swarmServiceName',
        }
    )
export type ReleaseGateCandidateTarget = z.output<
    typeof releaseGateCandidateTargetSchema
>

export const releaseGateHttpMethodSchema = z.enum([
    'GET',
    'HEAD',
    'POST',
    'PUT',
    'PATCH',
    'DELETE',
    'OPTIONS',
])
export type ReleaseGateHttpMethod = z.output<typeof releaseGateHttpMethodSchema>

export const releaseGateStatusRangeSchema = z
    .object({
        min: z.number().int().min(100).max(599),
        max: z.number().int().min(100).max(599),
    })
    .refine((value) => value.min <= value.max, {
        message: 'Status range min must be <= max',
    })
export type ReleaseGateStatusRange = z.output<
    typeof releaseGateStatusRangeSchema
>

export const releaseGateExpectedStatusSchema = z.union([
    z.number().int().min(100).max(599),
    releaseGateStatusRangeSchema,
])
export type ReleaseGateExpectedStatus = z.output<
    typeof releaseGateExpectedStatusSchema
>

export const releaseGateHttpCheckSchema = z.object({
    kind: z.literal('http'),
    name: z.string().trim().min(1).max(120),
    method: releaseGateHttpMethodSchema.default('GET'),
    /** Absolute URL overrides candidate URL/host+port/path resolution. */
    url: z.url().max(2048).optional(),
    path: z.string().trim().min(1).max(2048).optional(),
    headers: z.record(z.string(), z.string()).optional(),
    body: z.string().max(16_384).optional(),
    /** Exact status or inclusive range. Defaults to 2xx. */
    expectedStatus: releaseGateExpectedStatusSchema.optional(),
    expectedBodyContains: z.string().min(1).max(2048).optional(),
    expectedBodyNotContains: z.string().min(1).max(2048).optional(),
    timeoutMs: z.number().int().min(100).max(60_000).default(5_000),
    retries: z.number().int().min(0).max(5).default(0),
})
export type ReleaseGateHttpCheck = z.output<typeof releaseGateHttpCheckSchema>

export const releaseGateTcpCheckSchema = z.object({
    kind: z.literal('tcp'),
    name: z.string().trim().min(1).max(120),
    host: z.string().trim().min(1).max(255).optional(),
    port: z.number().int().min(1).max(65535).optional(),
    timeoutMs: z.number().int().min(100).max(60_000).default(5_000),
    retries: z.number().int().min(0).max(5).default(0),
})
export type ReleaseGateTcpCheck = z.output<typeof releaseGateTcpCheckSchema>

export const releaseGateScriptCheckSchema = z.object({
    kind: z.literal('script'),
    name: z.string().trim().min(1).max(120),
    /** Argv directly, or a shell command run as `/bin/sh -lc` inside the candidate. */
    command: z.union([
        z.array(z.string().min(1).max(4096)).min(1).max(64),
        z.string().trim().min(1).max(4096),
    ]),
    expectedExitCode: z.number().int().min(0).max(255).default(0),
    timeoutMs: z.number().int().min(100).max(60_000).default(5_000),
    retries: z.number().int().min(0).max(5).default(0),
    /** Overrides the candidate container target when provided. */
    containerName: z.string().trim().min(1).max(255).optional(),
})
export type ReleaseGateScriptCheck = z.output<
    typeof releaseGateScriptCheckSchema
>

export const releaseGateCheckSchema = z.discriminatedUnion('kind', [
    releaseGateHttpCheckSchema,
    releaseGateTcpCheckSchema,
    releaseGateScriptCheckSchema,
])
export type ReleaseGateCheckInput = z.output<typeof releaseGateCheckSchema>

// ─── Persisted gate result view ──────────────────────────────────────────────

export const releaseGateRunStatusSchema = z.enum([
    'pending',
    'running',
    'passed',
    'failed',
    'refused',
    'not_configured',
])
export type ReleaseGateRunStatus = z.output<typeof releaseGateRunStatusSchema>

export const releaseGateCheckStatusSchema = z.enum([
    'passed',
    'failed',
    'refused',
])
export type ReleaseGateCheckStatus = z.output<
    typeof releaseGateCheckStatusSchema
>

export const releaseGateCheckResultSchema = z.object({
    name: z.string(),
    kind: z.enum(['http', 'tcp', 'script']),
    status: releaseGateCheckStatusSchema,
    attempts: z.number().int().nonnegative(),
    durationMs: z.number().int().nonnegative(),
    startedAt: z.iso.datetime(),
    finishedAt: z.iso.datetime(),
    message: z.string().nullable(),
    refusalCode: z.string().nullable(),
    detail: z.record(z.string(), z.unknown()).nullable(),
})
export type ReleaseGateCheckResult = z.output<
    typeof releaseGateCheckResultSchema
>

export const releaseGateRunSchema = z.object({
    id: z.uuid(),
    organizationId: z.string(),
    projectId: z.uuid(),
    deploymentId: z.uuid(),
    serviceId: z.uuid(),
    environment: z.string(),
    status: releaseGateRunStatusSchema,
    candidate: releaseGateCandidateTargetSchema,
    checks: z.array(releaseGateCheckResultSchema),
    refusalCode: z.string().nullable(),
    error: z.string().nullable(),
    startedAt: z.iso.datetime(),
    finishedAt: z.iso.datetime().nullable(),
    durationMs: z.number().int().nonnegative().nullable(),
    actorId: z.string().nullable(),
    createdAt: z.iso.datetime(),
    updatedAt: z.iso.datetime(),
})
export type ReleaseGateRun = z.output<typeof releaseGateRunSchema>

export const releaseGateDeploymentParamsSchema = z.object({
    deploymentId: z.uuid(),
})
export type ReleaseGateDeploymentParams = z.output<
    typeof releaseGateDeploymentParamsSchema
>

export const releaseGateRunRequestSchema = z.object({
    serviceId: z.uuid(),
    environment: z.string().trim().min(1).max(128),
    candidate: releaseGateCandidateTargetSchema,
    checks: z.array(releaseGateCheckSchema).max(50),
})
export type ReleaseGateRunRequest = z.output<typeof releaseGateRunRequestSchema>

export const releaseGatePlannedCheckSchema = z.object({
    name: z.string(),
    kind: z.enum(['http', 'tcp', 'script']),
    timeoutMs: z.number().int().positive(),
    retries: z.number().int().nonnegative(),
    /** URL, host:port or container/swarm target; never headers/body. */
    target: z.string(),
})
export type ReleaseGatePlannedCheck = z.output<
    typeof releaseGatePlannedCheckSchema
>

export const releaseGatePreviewSchema = z.object({
    deploymentId: z.uuid(),
    serviceId: z.uuid(),
    environment: z.string(),
    ready: z.boolean(),
    status: z.enum(['ready', 'not_configured', 'refused']),
    refusalCode: z.string().nullable(),
    reason: z.string().nullable(),
    checks: z.array(releaseGatePlannedCheckSchema),
})
export type ReleaseGatePreview = z.output<typeof releaseGatePreviewSchema>

export const releaseGateListSchema = z.object({
    items: z.array(releaseGateRunSchema),
})
export type ReleaseGateList = z.output<typeof releaseGateListSchema>

export const releaseGateListQuerySchema = z.object({
    limit: z.coerce.number().int().min(1).max(100).default(20),
})
export type ReleaseGateListQuery = z.output<typeof releaseGateListQuerySchema>

// ─── Traffic shadowing ───────────────────────────────────────────────────────

export const trafficShadowPolicyStatusSchema = z.enum([
    'disabled',
    'configured',
    'refused',
    'unknown',
    'observed',
])
export type TrafficShadowPolicyStatus = z.output<
    typeof trafficShadowPolicyStatusSchema
>

export const trafficShadowPolicyUpsertSchema = z.object({
    environment: z.string().trim().min(1).max(128),
    enabled: z.boolean(),
    candidate: releaseGateCandidateTargetSchema,
    /** Mirror weight sent to the candidate; 1-100. Defaults to 100. */
    samplePercent: z.number().int().min(1).max(100).default(100),
    headerMatches: z.record(z.string(), z.string()).nullable().optional(),
    methods: z.array(releaseGateHttpMethodSchema).max(10).nullable().optional(),
    pathPrefix: z
        .string()
        .trim()
        .min(1)
        .max(255)
        .refine((value) => value.startsWith('/'), {
            message: 'pathPrefix must start with /',
        })
        .nullable()
        .optional(),
})
export type TrafficShadowPolicyUpsertInput = z.output<
    typeof trafficShadowPolicyUpsertSchema
>

export const trafficShadowPolicySchema = z.object({
    id: z.uuid(),
    organizationId: z.string(),
    projectId: z.uuid(),
    serviceId: z.uuid(),
    environment: z.string(),
    enabled: z.boolean(),
    candidate: releaseGateCandidateTargetSchema,
    samplePercent: z.number().int().min(1).max(100),
    headerMatches: z.record(z.string(), z.string()).nullable(),
    methods: z.array(releaseGateHttpMethodSchema).nullable(),
    pathPrefix: z.string().nullable(),
    updatedBy: z.string().nullable(),
    createdAt: z.iso.datetime(),
    updatedAt: z.iso.datetime(),
})
export type TrafficShadowPolicy = z.output<typeof trafficShadowPolicySchema>

export const trafficShadowMatchSchema = z.object({
    headers: z.record(z.string(), z.string()),
    methods: z.array(releaseGateHttpMethodSchema),
    pathPrefix: z.string().nullable(),
})
export type TrafficShadowMatch = z.output<typeof trafficShadowMatchSchema>

export const trafficShadowDescriptorSchema = z.object({
    kind: z.literal('traefik_mirroring'),
    /** Key the ingress services map must publish the mirroring service under. */
    serviceName: z.string(),
    primaryServiceName: z.string(),
    mirrorServiceName: z.string(),
    /** Exact Traefik `http.services[serviceName]` mirroring config. */
    config: z.object({
        mirroring: z.object({
            service: z.string(),
            mirrors: z
                .array(
                    z.object({
                        name: z.string(),
                        percent: z.number().int().min(1).max(100),
                    })
                )
                .min(1),
        }),
    }),
    mirrorBackend: z.object({
        name: z.string(),
        url: z.string(),
    }),
    match: trafficShadowMatchSchema.nullable(),
})
export type TrafficShadowDescriptor = z.output<
    typeof trafficShadowDescriptorSchema
>

export const trafficShadowStateSchema = z.object({
    id: z.uuid(),
    organizationId: z.string(),
    projectId: z.uuid(),
    serviceId: z.uuid(),
    environment: z.string(),
    policyId: z.uuid(),
    enabled: z.boolean(),
    status: trafficShadowPolicyStatusSchema,
    descriptor: trafficShadowDescriptorSchema.nullable(),
    refusalCode: z.string().nullable(),
    refusalReason: z.string().nullable(),
    dependency: z.string().nullable(),
    manualPath: z.string().nullable(),
    /** Null when no observation source answered; never a fabricated zero. */
    mirroredRequests: z.number().int().nonnegative().nullable(),
    totalRequests: z.number().int().nonnegative().nullable(),
    windowStartedAt: z.iso.datetime().nullable(),
    windowEndedAt: z.iso.datetime().nullable(),
    observedAt: z.iso.datetime().nullable(),
    createdAt: z.iso.datetime(),
    updatedAt: z.iso.datetime(),
})
export type TrafficShadowState = z.output<typeof trafficShadowStateSchema>

export const trafficShadowPolicyResultSchema = z.object({
    policy: trafficShadowPolicySchema,
    state: trafficShadowStateSchema,
})
export type TrafficShadowPolicyResult = z.output<
    typeof trafficShadowPolicyResultSchema
>

export const trafficShadowDescriptorResultSchema = z.object({
    serviceId: z.uuid(),
    environment: z.string(),
    enabled: z.boolean(),
    policy: trafficShadowPolicySchema,
    state: trafficShadowStateSchema,
    descriptor: trafficShadowDescriptorSchema.nullable(),
})
export type TrafficShadowDescriptorResult = z.output<
    typeof trafficShadowDescriptorResultSchema
>

export const trafficShadowServiceParamsSchema = z.object({
    serviceId: z.uuid(),
})
export type TrafficShadowServiceParams = z.output<
    typeof trafficShadowServiceParamsSchema
>

export const trafficShadowEnvironmentQuerySchema = z.object({
    environment: z.string().trim().min(1).max(128),
})
export type TrafficShadowEnvironmentQuery = z.output<
    typeof trafficShadowEnvironmentQuerySchema
>

export const trafficShadowDescriptorQuerySchema =
    trafficShadowEnvironmentQuerySchema.extend({
        /** Override the conventional primary lane service key when needed. */
        primaryServiceName: z.string().trim().min(1).max(160).optional(),
    })
export type TrafficShadowDescriptorQuery = z.output<
    typeof trafficShadowDescriptorQuerySchema
>

export const trafficShadowObserveBodySchema = z.object({
    environment: z.string().trim().min(1).max(128),
    windowSeconds: z.number().int().min(60).max(3600).default(300),
})
export type TrafficShadowObserveBody = z.output<
    typeof trafficShadowObserveBodySchema
>

// ─── Contracts ───────────────────────────────────────────────────────────────

const releaseGateRunOps = standard.zod(releaseGateRunSchema, 'releaseGateRun')
const releaseGatePreviewOps = standard.zod(
    releaseGatePreviewSchema,
    'releaseGatePreview'
)
const releaseGateLatestOps = standard.zod(
    releaseGateRunSchema,
    'releaseGateLatest'
)
const releaseGateListOps = standard.zod(
    releaseGateListSchema,
    'releaseGateList'
)

const releaseGateErrors = (e: (code?: string) => ErrorDefinitionBuilder) => [
    ...standardDomainErrorContracts(e),
    releaseGateRefusedError(e),
]

export const releaseGateRunContract = releaseGateRunOps
    .create()
    .path('/deployments/{deploymentId}/release-gate/run')
    .summary('Run the verify-before-flip smoke gate for a deployment')
    .input((b) =>
        b
            .params(releaseGateDeploymentParamsSchema)
            .body(releaseGateRunRequestSchema)
    )
    .output(releaseGateRunSchema)
    .errors(releaseGateErrors)
    .build()

export const releaseGatePreviewContract = releaseGatePreviewOps
    .create()
    .path('/deployments/{deploymentId}/release-gate/preview')
    .summary('Preview the smoke gate plan without executing checks')
    .input((b) =>
        b
            .params(releaseGateDeploymentParamsSchema)
            .body(releaseGateRunRequestSchema)
    )
    .output(releaseGatePreviewSchema)
    .errors(releaseGateErrors)
    .build()

export const releaseGateLatestContract = releaseGateLatestOps
    .read()
    .path('/deployments/{deploymentId}/release-gate')
    .summary('Read the latest smoke gate result for a deployment')
    .input((b) => b.params(releaseGateDeploymentParamsSchema))
    .output(releaseGateRunSchema.nullable())
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const releaseGateListContract = releaseGateListOps
    .list()
    .path('/deployments/{deploymentId}/release-gate/runs')
    .summary('List persisted smoke gate runs for a deployment')
    .input((b) =>
        b
            .params(releaseGateDeploymentParamsSchema)
            .query(releaseGateListQuerySchema)
    )
    .output(releaseGateListSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const releaseGateContract = oc
    .meta(openapi({ tags: ['Release gates'] }))
    .router({
        run: releaseGateRunContract,
        preview: releaseGatePreviewContract,
        latest: releaseGateLatestContract,
        list: releaseGateListContract,
    })

const shadowPolicyOps = standard.zod(
    trafficShadowPolicySchema,
    'trafficShadowPolicy'
)
const shadowPolicyResultOps = standard.zod(
    trafficShadowPolicyResultSchema,
    'trafficShadowPolicyResult'
)
const shadowStateOps = standard.zod(
    trafficShadowStateSchema,
    'trafficShadowState'
)
const shadowDescriptorOps = standard.zod(
    trafficShadowDescriptorResultSchema,
    'trafficShadowDescriptor'
)

const trafficShadowErrors = (e: (code?: string) => ErrorDefinitionBuilder) => [
    ...standardDomainErrorContracts(e),
    trafficShadowRefusedError(e),
]

export const trafficShadowPolicyGetContract = shadowPolicyOps
    .read()
    .path('/services/{serviceId}/traffic-shadow')
    .summary('Read one service/environment traffic shadow policy')
    .input((b) =>
        b
            .params(trafficShadowServiceParamsSchema)
            .query(trafficShadowEnvironmentQuerySchema)
    )
    .output(trafficShadowPolicySchema.nullable())
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const trafficShadowPolicyUpsertContract = shadowPolicyResultOps
    .create()
    .path('/services/{serviceId}/traffic-shadow/policy')
    .summary('Configure or disable traffic shadowing for a service/environment')
    .input((b) =>
        b
            .params(trafficShadowServiceParamsSchema)
            .body(trafficShadowPolicyUpsertSchema)
    )
    .output(trafficShadowPolicyResultSchema)
    .errors(trafficShadowErrors)
    .build()

export const trafficShadowStateGetContract = shadowStateOps
    .read()
    .path('/services/{serviceId}/traffic-shadow/state')
    .summary('Read the persisted traffic shadow state and latest observation')
    .input((b) =>
        b
            .params(trafficShadowServiceParamsSchema)
            .query(trafficShadowEnvironmentQuerySchema)
    )
    .output(trafficShadowStateSchema.nullable())
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const trafficShadowDescriptorContract = shadowDescriptorOps
    .read()
    .path('/services/{serviceId}/traffic-shadow/descriptor')
    .summary(
        'Return the Traefik mirroring descriptor for a service/environment'
    )
    .input((b) =>
        b
            .params(trafficShadowServiceParamsSchema)
            .query(trafficShadowDescriptorQuerySchema)
    )
    .output(trafficShadowDescriptorResultSchema)
    .errors(trafficShadowErrors)
    .build()

export const trafficShadowObserveContract = shadowStateOps
    .create()
    .path('/services/{serviceId}/traffic-shadow/observe')
    .summary('Record a traffic shadow observation from the configured source')
    .input((b) =>
        b
            .params(trafficShadowServiceParamsSchema)
            .body(trafficShadowObserveBodySchema)
    )
    .output(trafficShadowStateSchema)
    .errors(trafficShadowErrors)
    .build()

export const trafficShadowContract = oc
    .meta(openapi({ tags: ['Traffic shadow'] }))
    .router({
        getPolicy: trafficShadowPolicyGetContract,
        upsertPolicy: trafficShadowPolicyUpsertContract,
        getState: trafficShadowStateGetContract,
        descriptor: trafficShadowDescriptorContract,
        observe: trafficShadowObserveContract,
    })

export const releaseSafetyContract = oc.router({
    releaseGate: releaseGateContract,
    trafficShadow: trafficShadowContract,
})

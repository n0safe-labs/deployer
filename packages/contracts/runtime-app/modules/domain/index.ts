import { createHmac, timingSafeEqual } from 'node:crypto'

import { eventIterator, oc } from '@orpc/contract'
import z from 'zod/v4'

import {
    RouteBuilder,
    standard,
    ZodPluginTransformer,
} from '@deployer/orpc-utils'

import { runtimeDomainAppAccessLogContract } from '../access-log'
import {
    runtimeConfigSnapshotSchema,
    runtimeConfigWatchEventSchema,
    runtimeConfigWatchQuerySchema,
} from '../config'
import {
    runtimeDatabaseBranchCreateInputSchema,
    runtimeDatabaseBranchDeleteParamsSchema,
    runtimeDatabaseBranchDeleteSchema,
    runtimeDatabaseBranchSchema,
    runtimeDatabaseBranchesListQuerySchema,
    runtimeDatabaseBranchesListSchema,
    runtimeDatabaseConnectionHelperQuerySchema,
    runtimeDatabaseConnectionHelperSchema,
    runtimeDatabaseRotateInputSchema,
    runtimeDatabaseRotateSchema,
    runtimeDatabasesListSchema,
} from '../databases'
import {
    runtimeEventPublishInputSchema,
    runtimeEventPublishSchema,
    runtimeLifecycleEventSchema,
    runtimeLifecycleStreamQuerySchema,
} from '../events'
import {
    runtimeFlagEvaluateInputSchema,
    runtimeFlagEvaluationSchema,
    runtimeFlagSnapshotSchema,
    runtimeFlagWatchEventSchema,
    runtimeFlagWatchQuerySchema,
} from '../flags'
import {
    runtimeHealthHistoryPageSchema,
    runtimeHealthHistoryQuerySchema,
    runtimeHealthReportInputSchema,
    runtimeHealthReportSchema,
} from '../health'
import {
    runtimeJobAwaitInputSchema,
    runtimeJobEnqueueInputSchema,
    runtimeJobIdParamsSchema,
    runtimeJobSchema,
    runtimeJobsListQuerySchema,
    runtimeJobsListSchema,
} from '../jobs'
import {
    runtimeLogEmitInputSchema,
    runtimeLogEmitResultSchema,
    runtimeLogHistoryLineSchema,
    runtimeLogHistoryPageSchema,
    runtimeLogHistoryQuerySchema,
    runtimeLogHistoryStreamQuerySchema,
} from '../logs'
import {
    runtimeMetricsCatalogSchema,
    runtimeMetricsScrapeSchema,
    runtimeMetricsSeriesQuerySchema,
    runtimeMetricsSeriesSchema,
} from '../metrics'
import {
    runtimePeerDomainAssertionContract,
    runtimePeerDomainVerifyContract,
} from '../peer'
import {
    runtimeProcessCreateInputSchema,
    runtimeProcessExecInputSchema,
    runtimeProcessExecSchema,
    runtimeProcessIdParamsSchema,
    runtimeProcessLogLineSchema,
    runtimeProcessLogsQuerySchema,
    runtimeProcessSchema,
    runtimeProcessTaskIdParamsSchema,
    runtimeProcessTaskInputSchema,
    runtimeProcessTaskSchema,
    runtimeProcessListSchema,
} from '../processes'
import {
    runtimeScheduleActionInputSchema,
    runtimeScheduleCreateInputSchema,
    runtimeScheduleIdParamsSchema,
    runtimeScheduleListSchema,
    runtimeScheduleRunParamsSchema,
    runtimeScheduleRunSchema,
    runtimeScheduleRunsListQuerySchema,
    runtimeScheduleRunsListSchema,
    runtimeScheduleSchema,
    runtimeScheduleUpdateInputSchema,
} from '../schedules'
import {
    runtimeSecretReadInputSchema,
    runtimeSecretReadSchema,
    runtimeSecretRotateInputSchema,
    runtimeSecretRotateSchema,
    runtimeSecretsListQuerySchema,
    runtimeSecretsListSchema,
} from '../secrets'
import {
    runtimeStorageCredentialRedeemInputSchema,
    runtimeStorageCredentialRedeemSchema,
    runtimeStoragePresignInputSchema,
    runtimeStoragePresignSchema,
    runtimeStorageVolumesSchema,
} from '../storage'
import {
    runtimeDeploymentSchema,
    runtimeErrorContracts,
    runtimeFeatureSchema,
    runtimePayloadTooLargeError,
    runtimeScopeSchema,
} from '../meta/protocol'
import {
    runtimeUsageQuerySchema,
    runtimeUsageReadSchema,
    runtimeUsageRecordInputSchema,
    runtimeUsageRecordResultSchema,
} from '../usage'

/** Header carrying the node agent's delegation assertion for a domain app call. */
export const WORKLOAD_ASSERTION_HEADER = 'x-deployer-workload-assertion'

/** Delegation assertions live for one call; the default TTL is 60 seconds. */
export const WORKLOAD_ASSERTION_TTL_SECONDS = 60
export const WORKLOAD_ASSERTION_MAX_TTL_SECONDS = 120

const WORKLOAD_ASSERTION_KEY_PURPOSE = 'deployer:workload-assertion:v1'
const MAX_FUTURE_SKEW_SECONDS = 5

export const workloadAssertionAudienceSchema = z.enum([
    'runtime',
    'project',
    'fleet',
    'health',
    'identity',
])

export type WorkloadAssertionAudience = z.infer<
    typeof workloadAssertionAudienceSchema
>

export const workloadAssertionClaimsSchema = z.object({
    v: z.literal(1),
    kind: z.literal('workload-delegation'),
    aud: workloadAssertionAudienceSchema,
    sub: z.string().min(1),
    serviceId: z.string().min(1),
    deploymentId: z.string().min(1),
    node: z.string().min(1),
    projectId: z.string().min(1),
    organizationId: z.string().min(1),
    environment: z.string().min(1),
    environmentId: z.uuid(),
    scopes: z.array(runtimeScopeSchema),
    act: z.literal('node-agent'),
    jti: z.string().min(1),
    requestId: z.string().min(1),
    traceparent: z.string().nullable(),
    iat: z.number().int().nonnegative(),
    exp: z.number().int(),
})

export type WorkloadAssertionClaims = z.infer<
    typeof workloadAssertionClaimsSchema
>

export type WorkloadAssertionInput = Omit<
    WorkloadAssertionClaims,
    'v' | 'kind' | 'act' | 'iat' | 'exp'
>

export type WorkloadAssertionVerifyFailureReason =
    'malformed' | 'signature_invalid' | 'wrong_audience' | 'expired'

export type WorkloadAssertionVerifyResult =
    | { readonly ok: true; readonly claims: WorkloadAssertionClaims }
    | {
          readonly ok: false
          readonly reason: WorkloadAssertionVerifyFailureReason
      }

const deriveKey = (secret: string): Buffer =>
    createHmac('sha256', secret).update(WORKLOAD_ASSERTION_KEY_PURPOSE).digest()

const signPayload = (payload: string, secret: string): string =>
    createHmac('sha256', deriveKey(secret)).update(payload).digest('base64url')

/** Sign a short-lived workload delegation assertion as `payload.signature`. */
export function signWorkloadAssertion(
    secret: string,
    input: WorkloadAssertionInput,
    nowSeconds: number = Math.floor(Date.now() / 1000)
): string {
    if (typeof secret !== 'string' || secret.trim() === '') {
        throw new Error('Workload assertion secret must not be empty')
    }
    const iat = Math.floor(nowSeconds)
    const claims = workloadAssertionClaimsSchema.parse({
        ...input,
        v: 1,
        kind: 'workload-delegation',
        act: 'node-agent',
        iat,
        exp: iat + WORKLOAD_ASSERTION_TTL_SECONDS,
    })
    const payload = Buffer.from(JSON.stringify(claims), 'utf8').toString(
        'base64url'
    )
    return `${payload}.${signPayload(payload, secret)}`
}

/** Verify a delegation assertion against one or more rotating secrets. */
export function verifyWorkloadAssertion(
    token: string,
    secrets: string | readonly string[],
    audience: string,
    nowSeconds: number = Math.floor(Date.now() / 1000)
): WorkloadAssertionVerifyResult {
    const parts = token.split('.')
    if (parts.length !== 2) return { ok: false, reason: 'malformed' }
    const payload = parts[0] ?? ''
    const signature = parts[1] ?? ''
    if (payload === '' || signature === '') {
        return { ok: false, reason: 'malformed' }
    }

    let decoded: unknown
    try {
        decoded = JSON.parse(
            Buffer.from(payload, 'base64url').toString('utf8')
        ) as unknown
    } catch {
        return { ok: false, reason: 'malformed' }
    }

    const candidates = typeof secrets === 'string' ? [secrets] : secrets
    const actualSignature = Buffer.from(signature, 'utf8')
    let signerFound = false
    for (const secret of candidates) {
        if (typeof secret !== 'string' || secret.trim() === '') continue
        const expectedSignature = Buffer.from(
            signPayload(payload, secret),
            'utf8'
        )
        if (
            expectedSignature.length === actualSignature.length &&
            timingSafeEqual(expectedSignature, actualSignature)
        ) {
            signerFound = true
            break
        }
    }
    if (!signerFound) return { ok: false, reason: 'signature_invalid' }

    const parsed = workloadAssertionClaimsSchema.safeParse(decoded)
    if (!parsed.success) return { ok: false, reason: 'malformed' }
    const claims = parsed.data

    if (claims.aud !== audience) return { ok: false, reason: 'wrong_audience' }

    const now = Math.floor(nowSeconds)
    if (
        claims.exp <= now ||
        claims.exp <= claims.iat ||
        claims.exp - claims.iat > WORKLOAD_ASSERTION_MAX_TTL_SECONDS ||
        claims.iat > now + MAX_FUTURE_SKEW_SECONDS
    ) {
        return { ok: false, reason: 'expired' }
    }

    return { ok: true, claims }
}

/** Context every domain app call receives after verifying its assertion. */
export const domainAppContextSchema = z.object({
    service: workloadAssertionAudienceSchema,
    audience: workloadAssertionAudienceSchema,
    organizationId: z.string(),
    projectId: z.string(),
    environmentId: z.uuid(),
    environment: z.string(),
    deploymentId: z.string(),
    serviceId: z.string(),
    workloadId: z.string(),
    scopes: z.array(runtimeScopeSchema),
    requestId: z.string(),
    traceparent: z.string().nullable(),
})

export const domainAppDeploymentSchema = runtimeDeploymentSchema
export const domainAppConfigSchema = runtimeConfigSnapshotSchema
export const domainAppFlagsSnapshotSchema = runtimeFlagSnapshotSchema
export const domainAppFlagEvaluateSchema = runtimeFlagEvaluateInputSchema
export const domainAppFlagEvaluateInputSchema = runtimeFlagEvaluateInputSchema
export const domainAppFlagEvaluationSchema = runtimeFlagEvaluationSchema
export const domainAppFlagEvaluateOutputSchema = runtimeFlagEvaluationSchema
export const domainAppEnvironmentSchema = z.object({
    organizationId: z.string(),
    projectId: z.string(),
    environmentId: z.uuid(),
    name: z.string(),
    slug: z.string(),
})

export const domainAppNodeSchema = z.object({
    nodeId: z.string(),
    organizationId: z.string(),
    projectId: z.string(),
    deploymentId: z.string(),
    node: z.string(),
})

export const domainAppHealthSchema = z.object({
    serviceId: z.string(),
    status: z.enum(['healthy', 'unhealthy', 'unknown', 'starting']),
    checkedAt: z.iso.datetime().nullable(),
})

export const domainAppOrganizationSchema = z.object({
    organizationId: z.string(),
    name: z.string(),
})

export const domainAppPolicySchema = z.object({
    organizationId: z.string(),
    scopeKind: z.enum(['organization', 'project', 'deployment']),
    scopeRef: z.string(),
    allowedFeatures: z.array(runtimeFeatureSchema),
    deniedProcedures: z.array(z.string()),
    allowedScopes: z.array(runtimeScopeSchema),
    revision: z.number().int().min(1),
})

export const domainAppContextContract = standard
    .zod(domainAppContextSchema, 'domainAppContext')
    .read()
    .path('/app/v1/context')
    .input(z.object({}))
    .output(domainAppContextSchema)
    .errors((e) => [...runtimeErrorContracts(e)])
    .build()

export const runtimeDomainAppDeploymentContract = standard
    .zod(domainAppDeploymentSchema, 'runtimeDeployment')
    .read()
    .path('/app/v1/runtime/deployment')
    .input(z.object({}))
    .output(domainAppDeploymentSchema)
    .errors((e) => [...runtimeErrorContracts(e)])
    .build()

export const runtimeDomainAppConfigContract = standard
    .zod(domainAppConfigSchema, 'runtimeConfigSnapshot')
    .read()
    .path('/app/v1/runtime/config')
    .input(z.object({}))
    .output(domainAppConfigSchema)
    .errors((e) => [...runtimeErrorContracts(e)])
    .build()

export const runtimeDomainAppFlagsContract = standard
    .zod(domainAppFlagsSnapshotSchema, 'runtimeFlagSnapshot')
    .read()
    .path('/app/v1/runtime/flags')
    .input(z.object({}))
    .output(domainAppFlagsSnapshotSchema)
    .errors((e) => [...runtimeErrorContracts(e)])
    .build()

export const runtimeDomainAppFlagEvaluateContract = new RouteBuilder({
    method: 'POST',
    path: '/app/v1/runtime/flags/evaluate',
})
    .input((b) => b.body(domainAppFlagEvaluateSchema))
    .output(domainAppFlagEvaluationSchema)
    .errors((e) => [...runtimeErrorContracts(e)])
    .build()

export const runtimeDomainAppConfigWatchContract = standard
    .zod(runtimeConfigWatchEventSchema, 'domainAppConfigWatchEvent')
    .list()
    .path('/app/v1/runtime/config/watch')
    .input((b) => b.query(runtimeConfigWatchQuerySchema))
    .output(eventIterator(runtimeConfigWatchEventSchema))
    .errors((e) => [...runtimeErrorContracts(e)])
    .build()

export const runtimeDomainAppFlagsWatchContract = standard
    .zod(runtimeFlagWatchEventSchema, 'domainAppFlagsWatchEvent')
    .list()
    .path('/app/v1/runtime/flags/watch')
    .input((b) => b.query(runtimeFlagWatchQuerySchema))
    .output(eventIterator(runtimeFlagWatchEventSchema))
    .errors((e) => [...runtimeErrorContracts(e)])
    .build()

export const runtimeDomainAppPolicyContract = standard
    .zod(domainAppPolicySchema, 'domainAppPolicy')
    .read()
    .path('/app/v1/runtime/policy')
    .input(z.object({}))
    .output(domainAppPolicySchema)
    .errors((e) => [...runtimeErrorContracts(e)])
    .build()

export const domainAppLogsEmitContract = new RouteBuilder({
    method: 'POST',
    path: '/app/v1/runtime/logs/emit',
})
    .input((b) => b.body(runtimeLogEmitInputSchema))
    .output(runtimeLogEmitResultSchema)
    .errors((e) => [
        ...runtimeErrorContracts(e),
        runtimePayloadTooLargeError(e),
    ])
    .build()

export const domainAppLogsHistoryContract = standard
    .zod(runtimeLogHistoryPageSchema, 'domainAppLogHistoryPage')
    .list()
    .path('/app/v1/runtime/logs/history')
    .input((b) => b.query(runtimeLogHistoryQuerySchema))
    .output(runtimeLogHistoryPageSchema)
    .errors((e) => [...runtimeErrorContracts(e)])
    .build()

export const domainAppLogsHistoryStreamContract = standard
    .zod(runtimeLogHistoryLineSchema, 'domainAppLogHistoryLine')
    .list()
    .path('/app/v1/runtime/logs/history/stream')
    .input((b) => b.query(runtimeLogHistoryStreamQuerySchema))
    .output(eventIterator(runtimeLogHistoryLineSchema))
    .errors((e) => [...runtimeErrorContracts(e)])
    .build()

export const domainAppMetricsCatalogContract = standard
    .zod(runtimeMetricsCatalogSchema, 'domainAppMetricsCatalog')
    .read()
    .path('/app/v1/runtime/metrics')
    .input(z.object({}))
    .output(runtimeMetricsCatalogSchema)
    .errors((e) => [...runtimeErrorContracts(e)])
    .build()

export const domainAppMetricsSeriesContract = standard
    .zod(runtimeMetricsSeriesSchema, 'domainAppMetricsSeries')
    .list()
    .path('/app/v1/runtime/metrics/series')
    .input((b) => b.query(runtimeMetricsSeriesQuerySchema))
    .output(runtimeMetricsSeriesSchema)
    .errors((e) => [...runtimeErrorContracts(e)])
    .build()

export const domainAppMetricsScrapeContract = standard
    .zod(runtimeMetricsScrapeSchema, 'domainAppMetricsScrape')
    .read()
    .path('/app/v1/runtime/metrics/scrape')
    .input(z.object({}))
    .output(runtimeMetricsScrapeSchema)
    .errors((e) => [...runtimeErrorContracts(e)])
    .build()

export const domainAppUsageRecordContract = new RouteBuilder({
    method: 'POST',
    path: '/app/v1/runtime/usage/record',
})
    .input((b) => b.body(runtimeUsageRecordInputSchema))
    .output(runtimeUsageRecordResultSchema)
    .errors((e) => [...runtimeErrorContracts(e)])
    .build()

export const domainAppUsageGetContract = standard
    .zod(runtimeUsageReadSchema, 'domainAppUsageRead')
    .list()
    .path('/app/v1/runtime/usage')
    .input((b) => b.query(runtimeUsageQuerySchema))
    .output(runtimeUsageReadSchema)
    .errors((e) => [...runtimeErrorContracts(e)])
    .build()

export const domainAppStorageVolumesContract = standard
    .zod(runtimeStorageVolumesSchema, 'domainAppStorageVolumes')
    .read()
    .path('/app/v1/runtime/storage/volumes')
    .input(z.object({}))
    .output(runtimeStorageVolumesSchema)
    .errors((e) => [...runtimeErrorContracts(e)])
    .build()

export const domainAppStoragePresignGetContract = new RouteBuilder({
    method: 'POST',
    path: '/app/v1/runtime/storage/presign/get',
})
    .input((b) => b.body(runtimeStoragePresignInputSchema))
    .output(runtimeStoragePresignSchema)
    .errors((e) => [...runtimeErrorContracts(e)])
    .build()

export const domainAppStoragePresignPutContract = new RouteBuilder({
    method: 'POST',
    path: '/app/v1/runtime/storage/presign/put',
})
    .input((b) => b.body(runtimeStoragePresignInputSchema))
    .output(runtimeStoragePresignSchema)
    .errors((e) => [...runtimeErrorContracts(e)])
    .build()

export const domainAppStorageCredentialRedeemContract = new RouteBuilder({
    method: 'POST',
    path: '/app/v1/runtime/storage/credentials/redeem',
})
    .input((b) => b.body(runtimeStorageCredentialRedeemInputSchema))
    .output(runtimeStorageCredentialRedeemSchema)
    .errors((e) => [...runtimeErrorContracts(e)])
    .build()

export const domainAppDatabasesListContract = standard
    .zod(runtimeDatabasesListSchema, 'domainAppDatabasesList')
    .read()
    .path('/app/v1/runtime/databases')
    .input(z.object({}))
    .output(runtimeDatabasesListSchema)
    .errors((e) => [...runtimeErrorContracts(e)])
    .build()

export const domainAppDatabaseConnectionHelperContract = standard
    .zod(
        runtimeDatabaseConnectionHelperSchema,
        'domainAppDatabaseConnectionHelper'
    )
    .list()
    .path('/app/v1/runtime/databases/connection-helper')
    .input((b) => b.query(runtimeDatabaseConnectionHelperQuerySchema))
    .output(runtimeDatabaseConnectionHelperSchema)
    .errors((e) => [...runtimeErrorContracts(e)])
    .build()

export const domainAppDatabaseRotateContract = new RouteBuilder({
    method: 'POST',
    path: '/app/v1/runtime/databases/rotate-credentials',
})
    .input((b) => b.body(runtimeDatabaseRotateInputSchema))
    .output(runtimeDatabaseRotateSchema)
    .errors((e) => [...runtimeErrorContracts(e)])
    .build()

export const domainAppDatabaseBranchesListContract = standard
    .zod(runtimeDatabaseBranchesListSchema, 'domainAppDatabaseBranchesList')
    .list()
    .path('/app/v1/runtime/databases/branches')
    .input((b) => b.query(runtimeDatabaseBranchesListQuerySchema))
    .output(runtimeDatabaseBranchesListSchema)
    .errors((e) => [...runtimeErrorContracts(e)])
    .build()

export const domainAppDatabaseBranchCreateContract = new RouteBuilder({
    method: 'POST',
    path: '/app/v1/runtime/databases/branches',
})
    .input((b) => b.body(runtimeDatabaseBranchCreateInputSchema))
    .output(runtimeDatabaseBranchSchema)
    .errors((e) => [...runtimeErrorContracts(e)])
    .build()

export const domainAppDatabaseBranchDeleteContract = new RouteBuilder({
    method: 'DELETE',
    path: '/app/v1/runtime/databases/branches/{branchId}',
    use: new ZodPluginTransformer(),
})
    .input((b) => b.params(runtimeDatabaseBranchDeleteParamsSchema))
    .output(runtimeDatabaseBranchDeleteSchema)
    .errors((e) => [...runtimeErrorContracts(e)])
    .build()

export const domainAppSecretsListContract = standard
    .zod(runtimeSecretsListSchema, 'domainAppSecretsList')
    .list()
    .path('/app/v1/runtime/secrets')
    .input((b) => b.query(runtimeSecretsListQuerySchema))
    .output(runtimeSecretsListSchema)
    .errors((e) => [...runtimeErrorContracts(e)])
    .build()

export const domainAppSecretReadContract = new RouteBuilder({
    method: 'POST',
    path: '/app/v1/runtime/secrets/read',
})
    .input((b) => b.body(runtimeSecretReadInputSchema))
    .output(runtimeSecretReadSchema)
    .errors((e) => [...runtimeErrorContracts(e)])
    .build()

export const domainAppSecretRotateContract = new RouteBuilder({
    method: 'POST',
    path: '/app/v1/runtime/secrets/rotate',
})
    .input((b) => b.body(runtimeSecretRotateInputSchema))
    .output(runtimeSecretRotateSchema)
    .errors((e) => [...runtimeErrorContracts(e)])
    .build()

export const domainAppProcessesListContract = standard
    .zod(runtimeProcessListSchema, 'domainAppProcessesList')
    .read()
    .path('/app/v1/runtime/processes')
    .input(z.object({}))
    .output(runtimeProcessListSchema)
    .errors((e) => [...runtimeErrorContracts(e)])
    .build()

export const domainAppProcessCreateContract = new RouteBuilder({
    method: 'POST',
    path: '/app/v1/runtime/processes',
})
    .input((b) => b.body(runtimeProcessCreateInputSchema))
    .output(runtimeProcessSchema)
    .errors((e) => [...runtimeErrorContracts(e)])
    .build()

export const domainAppProcessGetContract = standard
    .zod(runtimeProcessSchema, 'domainAppProcess')
    .list()
    .path('/app/v1/runtime/processes/{processId}')
    .input((b) => b.params(runtimeProcessIdParamsSchema))
    .output(runtimeProcessSchema)
    .errors((e) => [...runtimeErrorContracts(e)])
    .build()

export const domainAppProcessStopContract = new RouteBuilder({
    method: 'POST',
    path: '/app/v1/runtime/processes/{processId}/stop',
    use: new ZodPluginTransformer(),
})
    .input((b) => b.params(runtimeProcessIdParamsSchema))
    .output(runtimeProcessSchema)
    .errors((e) => [...runtimeErrorContracts(e)])
    .build()

export const domainAppProcessRestartContract = new RouteBuilder({
    method: 'POST',
    path: '/app/v1/runtime/processes/{processId}/restart',
    use: new ZodPluginTransformer(),
})
    .input((b) => b.params(runtimeProcessIdParamsSchema))
    .output(runtimeProcessSchema)
    .errors((e) => [...runtimeErrorContracts(e)])
    .build()

export const domainAppProcessLogsContract = standard
    .zod(runtimeProcessLogLineSchema, 'domainAppProcessLogLine')
    .list()
    .path('/app/v1/runtime/processes/{processId}/logs')
    .input((b) =>
        b
            .params(runtimeProcessIdParamsSchema)
            .query(runtimeProcessLogsQuerySchema)
    )
    .output(eventIterator(runtimeProcessLogLineSchema))
    .errors((e) => [...runtimeErrorContracts(e)])
    .build()

export const domainAppProcessExecContract = new RouteBuilder({
    method: 'POST',
    path: '/app/v1/runtime/processes/exec',
})
    .input((b) => b.body(runtimeProcessExecInputSchema))
    .output(runtimeProcessExecSchema)
    .errors((e) => [...runtimeErrorContracts(e)])
    .build()

export const domainAppProcessTaskRunContract = new RouteBuilder({
    method: 'POST',
    path: '/app/v1/runtime/processes/tasks',
})
    .input((b) => b.body(runtimeProcessTaskInputSchema))
    .output(runtimeProcessTaskSchema)
    .errors((e) => [...runtimeErrorContracts(e)])
    .build()

export const domainAppProcessTaskGetContract = standard
    .zod(runtimeProcessTaskSchema, 'domainAppProcessTask')
    .list()
    .path('/app/v1/runtime/processes/tasks/{taskId}')
    .input((b) => b.params(runtimeProcessTaskIdParamsSchema))
    .output(runtimeProcessTaskSchema)
    .errors((e) => [...runtimeErrorContracts(e)])
    .build()

export const domainAppJobsListContract = standard
    .zod(runtimeJobsListSchema, 'domainAppJobsList')
    .list()
    .path('/app/v1/runtime/jobs')
    .input((b) => b.query(runtimeJobsListQuerySchema))
    .output(runtimeJobsListSchema)
    .errors((e) => [...runtimeErrorContracts(e)])
    .build()

export const domainAppJobGetContract = standard
    .zod(runtimeJobSchema, 'domainAppJob')
    .list()
    .path('/app/v1/runtime/jobs/{jobId}')
    .input((b) => b.params(runtimeJobIdParamsSchema))
    .output(runtimeJobSchema)
    .errors((e) => [...runtimeErrorContracts(e)])
    .build()

export const domainAppJobCreateContract = new RouteBuilder({
    method: 'POST',
    path: '/app/v1/runtime/jobs',
})
    .input((b) => b.body(runtimeJobEnqueueInputSchema))
    .output(runtimeJobSchema)
    .errors((e) => [...runtimeErrorContracts(e)])
    .build()

export const domainAppJobAwaitContract = new RouteBuilder({
    method: 'POST',
    path: '/app/v1/runtime/jobs/{jobId}/await',
    use: new ZodPluginTransformer(),
})
    .input((b) =>
        b.params(runtimeJobIdParamsSchema).body(runtimeJobAwaitInputSchema)
    )
    .output(runtimeJobSchema)
    .errors((e) => [...runtimeErrorContracts(e)])
    .build()

export const domainAppJobCancelContract = new RouteBuilder({
    method: 'DELETE',
    path: '/app/v1/runtime/jobs/{jobId}',
    use: new ZodPluginTransformer(),
})
    .input((b) => b.params(runtimeJobIdParamsSchema))
    .output(runtimeJobSchema)
    .errors((e) => [...runtimeErrorContracts(e)])
    .build()

export const domainAppSchedulesListContract = standard
    .zod(runtimeScheduleListSchema, 'domainAppSchedulesList')
    .read()
    .path('/app/v1/runtime/schedules')
    .input(z.object({}))
    .output(runtimeScheduleListSchema)
    .errors((e) => [...runtimeErrorContracts(e)])
    .build()

export const domainAppScheduleGetContract = standard
    .zod(runtimeScheduleSchema, 'domainAppSchedule')
    .list()
    .path('/app/v1/runtime/schedules/{scheduleId}')
    .input((b) => b.params(runtimeScheduleIdParamsSchema))
    .output(runtimeScheduleSchema)
    .errors((e) => [...runtimeErrorContracts(e)])
    .build()

export const domainAppScheduleCreateContract = new RouteBuilder({
    method: 'POST',
    path: '/app/v1/runtime/schedules',
})
    .input((b) => b.body(runtimeScheduleCreateInputSchema))
    .output(runtimeScheduleSchema)
    .errors((e) => [...runtimeErrorContracts(e)])
    .build()

export const domainAppScheduleUpdateContract = new RouteBuilder({
    method: 'POST',
    path: '/app/v1/runtime/schedules/{scheduleId}/update',
    use: new ZodPluginTransformer(),
})
    .input((b) =>
        b
            .params(runtimeScheduleIdParamsSchema)
            .body(runtimeScheduleUpdateInputSchema)
    )
    .output(runtimeScheduleSchema)
    .errors((e) => [...runtimeErrorContracts(e)])
    .build()

export const domainAppScheduleDeleteContract = new RouteBuilder({
    method: 'DELETE',
    path: '/app/v1/runtime/schedules/{scheduleId}',
    use: new ZodPluginTransformer(),
})
    .input((b) => b.params(runtimeScheduleIdParamsSchema))
    .output(runtimeScheduleSchema)
    .errors((e) => [...runtimeErrorContracts(e)])
    .build()

export const domainAppSchedulePauseContract = new RouteBuilder({
    method: 'POST',
    path: '/app/v1/runtime/schedules/{scheduleId}/pause',
    use: new ZodPluginTransformer(),
})
    .input((b) =>
        b
            .params(runtimeScheduleIdParamsSchema)
            .body(runtimeScheduleActionInputSchema)
    )
    .output(runtimeScheduleSchema)
    .errors((e) => [...runtimeErrorContracts(e)])
    .build()

export const domainAppScheduleResumeContract = new RouteBuilder({
    method: 'POST',
    path: '/app/v1/runtime/schedules/{scheduleId}/resume',
    use: new ZodPluginTransformer(),
})
    .input((b) =>
        b
            .params(runtimeScheduleIdParamsSchema)
            .body(runtimeScheduleActionInputSchema)
    )
    .output(runtimeScheduleSchema)
    .errors((e) => [...runtimeErrorContracts(e)])
    .build()

export const domainAppScheduleRunNowContract = new RouteBuilder({
    method: 'POST',
    path: '/app/v1/runtime/schedules/{scheduleId}/run-now',
    use: new ZodPluginTransformer(),
})
    .input((b) =>
        b
            .params(runtimeScheduleIdParamsSchema)
            .body(runtimeScheduleActionInputSchema)
    )
    .output(runtimeScheduleRunSchema)
    .errors((e) => [...runtimeErrorContracts(e)])
    .build()

export const domainAppScheduleRunsContract = standard
    .zod(runtimeScheduleRunsListSchema, 'domainAppScheduleRunsList')
    .list()
    .path('/app/v1/runtime/schedules/{scheduleId}/runs')
    .input((b) =>
        b
            .params(runtimeScheduleIdParamsSchema)
            .query(runtimeScheduleRunsListQuerySchema)
    )
    .output(runtimeScheduleRunsListSchema)
    .errors((e) => [...runtimeErrorContracts(e)])
    .build()

export const domainAppScheduleRunGetContract = standard
    .zod(runtimeScheduleRunSchema, 'domainAppScheduleRun')
    .list()
    .path('/app/v1/runtime/schedules/{scheduleId}/runs/{runId}')
    .input((b) => b.params(runtimeScheduleRunParamsSchema))
    .output(runtimeScheduleRunSchema)
    .errors((e) => [...runtimeErrorContracts(e)])
    .build()

export const domainAppEventsPublishContract = new RouteBuilder({
    method: 'POST',
    path: '/app/v1/runtime/events',
})
    .input((b) => b.body(runtimeEventPublishInputSchema))
    .output(runtimeEventPublishSchema)
    .errors((e) => [
        ...runtimeErrorContracts(e),
        runtimePayloadTooLargeError(e),
    ])
    .build()

export const domainAppEventsLifecycleContract = standard
    .zod(runtimeLifecycleEventSchema, 'domainAppLifecycleEvent')
    .list()
    .path('/app/v1/runtime/events/lifecycle')
    .input((b) => b.query(runtimeLifecycleStreamQuerySchema))
    .output(eventIterator(runtimeLifecycleEventSchema))
    .errors((e) => [...runtimeErrorContracts(e)])
    .build()

export const runtimeDomainAppContract = oc.router({
    context: domainAppContextContract,
    deployment: runtimeDomainAppDeploymentContract,
    config: runtimeDomainAppConfigContract,
    configWatch: runtimeDomainAppConfigWatchContract,
    flags: runtimeDomainAppFlagsContract,
    flagsWatch: runtimeDomainAppFlagsWatchContract,
    flagEvaluate: runtimeDomainAppFlagEvaluateContract,
    policy: runtimeDomainAppPolicyContract,
    logsEmit: domainAppLogsEmitContract,
    logsHistory: domainAppLogsHistoryContract,
    logsHistoryStream: domainAppLogsHistoryStreamContract,
    metricsCatalog: domainAppMetricsCatalogContract,
    metricsSeries: domainAppMetricsSeriesContract,
    metricsScrape: domainAppMetricsScrapeContract,
    usageRecord: domainAppUsageRecordContract,
    usageGet: domainAppUsageGetContract,
    storageVolumes: domainAppStorageVolumesContract,
    storagePresignGet: domainAppStoragePresignGetContract,
    storagePresignPut: domainAppStoragePresignPutContract,
    storageCredentialRedeem: domainAppStorageCredentialRedeemContract,
    databases: domainAppDatabasesListContract,
    databaseConnectionHelper: domainAppDatabaseConnectionHelperContract,
    databaseRotateCredentials: domainAppDatabaseRotateContract,
    databaseBranchesList: domainAppDatabaseBranchesListContract,
    databaseBranchCreate: domainAppDatabaseBranchCreateContract,
    databaseBranchDelete: domainAppDatabaseBranchDeleteContract,
    secrets: domainAppSecretsListContract,
    secretRead: domainAppSecretReadContract,
    secretRotate: domainAppSecretRotateContract,
    processesList: domainAppProcessesListContract,
    processesGet: domainAppProcessGetContract,
    processesCreate: domainAppProcessCreateContract,
    processesStop: domainAppProcessStopContract,
    processesRestart: domainAppProcessRestartContract,
    processesLogs: domainAppProcessLogsContract,
    processesExec: domainAppProcessExecContract,
    processesTaskRun: domainAppProcessTaskRunContract,
    processesTaskGet: domainAppProcessTaskGetContract,
    jobsList: domainAppJobsListContract,
    jobsGet: domainAppJobGetContract,
    jobsCreate: domainAppJobCreateContract,
    jobsAwait: domainAppJobAwaitContract,
    jobsCancel: domainAppJobCancelContract,
    schedulesList: domainAppSchedulesListContract,
    schedulesGet: domainAppScheduleGetContract,
    schedulesCreate: domainAppScheduleCreateContract,
    schedulesUpdate: domainAppScheduleUpdateContract,
    schedulesDelete: domainAppScheduleDeleteContract,
    schedulesPause: domainAppSchedulePauseContract,
    schedulesResume: domainAppScheduleResumeContract,
    schedulesRunNow: domainAppScheduleRunNowContract,
    schedulesRuns: domainAppScheduleRunsContract,
    schedulesRunGet: domainAppScheduleRunGetContract,
    eventsPublish: domainAppEventsPublishContract,
    eventsLifecycle: domainAppEventsLifecycleContract,
    peerAssertion: runtimePeerDomainAssertionContract,
    peerVerify: runtimePeerDomainVerifyContract,
    accessLog: runtimeDomainAppAccessLogContract,
})

export type RuntimeDomainAppContract = typeof runtimeDomainAppContract

export const projectDomainAppEnvironmentContract = standard
    .zod(domainAppEnvironmentSchema, 'domainAppEnvironment')
    .read()
    .path('/app/v1/project/environment')
    .input(z.object({}))
    .output(domainAppEnvironmentSchema)
    .errors((e) => [...runtimeErrorContracts(e)])
    .build()

export const projectDomainAppContract = oc.router({
    context: domainAppContextContract,
    environment: projectDomainAppEnvironmentContract,
})

export type ProjectDomainAppContract = typeof projectDomainAppContract

export const fleetDomainAppNodeContract = standard
    .zod(domainAppNodeSchema, 'domainAppNode')
    .read()
    .path('/app/v1/fleet/node')
    .input(z.object({}))
    .output(domainAppNodeSchema)
    .errors((e) => [...runtimeErrorContracts(e)])
    .build()

export const fleetDomainAppContract = oc.router({
    context: domainAppContextContract,
    node: fleetDomainAppNodeContract,
})

export type FleetDomainAppContract = typeof fleetDomainAppContract

export const healthDomainAppServiceContract = standard
    .zod(domainAppHealthSchema, 'domainAppHealth')
    .read()
    .path('/app/v1/health/service')
    .input(z.object({}))
    .output(domainAppHealthSchema)
    .errors((e) => [...runtimeErrorContracts(e)])
    .build()

export const domainAppHealthReportContract = new RouteBuilder({
    method: 'POST',
    path: '/app/v1/health/report',
})
    .input((b) => b.body(runtimeHealthReportInputSchema))
    .output(runtimeHealthReportSchema)
    .errors((e) => [
        ...runtimeErrorContracts(e),
        runtimePayloadTooLargeError(e),
    ])
    .build()

export const domainAppHealthHistoryContract = standard
    .zod(runtimeHealthHistoryPageSchema, 'domainAppHealthHistoryPage')
    .list()
    .path('/app/v1/health/history')
    .input((b) => b.query(runtimeHealthHistoryQuerySchema))
    .output(runtimeHealthHistoryPageSchema)
    .errors((e) => [...runtimeErrorContracts(e)])
    .build()

export const healthDomainAppContract = oc.router({
    context: domainAppContextContract,
    service: healthDomainAppServiceContract,
    report: domainAppHealthReportContract,
    history: domainAppHealthHistoryContract,
})

export type HealthDomainAppContract = typeof healthDomainAppContract

export const identityDomainAppOrganizationContract = standard
    .zod(domainAppOrganizationSchema, 'domainAppOrganization')
    .read()
    .path('/app/v1/identity/organization')
    .input(z.object({}))
    .output(domainAppOrganizationSchema)
    .errors((e) => [...runtimeErrorContracts(e)])
    .build()

export const identityDomainAppContract = oc.router({
    context: domainAppContextContract,
    organization: identityDomainAppOrganizationContract,
})

export type IdentityDomainAppContract = typeof identityDomainAppContract

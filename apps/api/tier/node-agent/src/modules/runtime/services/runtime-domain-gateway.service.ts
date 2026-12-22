import { randomUUID } from 'node:crypto'

import { Context, Effect } from 'effect'

import type { WorkloadPrincipal } from '@deployer/effect-unix'
import { apiServiceUrl } from '@deployer/env'
import {
    RUNTIME_SUBJECT_HEADER,
    WORKLOAD_ASSERTION_HEADER,
    domainAppConfigSchema,
    domainAppContextSchema,
    domainAppDeploymentSchema,
    domainAppEnvironmentSchema,
    domainAppFlagEvaluationSchema,
    domainAppFlagsSnapshotSchema,
    domainAppHealthSchema,
    domainAppNodeSchema,
    domainAppOrganizationSchema,
    domainAppPolicySchema,
    runtimeAppHostnameAddSchema,
    runtimeAppHostnameRemoveSchema,
    runtimeAppHostnameVerifySchema,
    runtimeAppPortPublicationSchema,
    runtimeAppPortsListSchema,
    runtimeAppUrlsSchema,
    runtimeCdnPurgeCreateSchema,
    runtimeCdnPurgeListSchema,
    runtimeCdnPurgeRequestSchema,
    runtimeConfigHistoryPageSchema,
    runtimeConfigWatchEventSchema,
    runtimeConfigWatchPollResponseSchema,
    runtimeFlagEvaluateBatchOutputSchema,
    runtimeFlagHistoryPageSchema,
    runtimeFlagWatchPollResponseSchema,
    runtimeMetricEmitResultSchema,
    runtimeMetricScrapeConfigDeleteResultSchema,
    runtimeMetricScrapeConfigSchema,
    runtimeMetricStreamEventSchema,
    runtimeWebhookEndpointCreateSchema,
    runtimeWebhookEndpointDeleteSchema,
    runtimeWebhookEndpointRotateSecretSchema,
    runtimeWebhookEndpointsListSchema,
    runtimeWebhookInboundDeliveriesSchema,
    runtimeWebhookOutboundDeliveriesSchema,
    runtimeWebhookSubscriptionCreateSchema,
    runtimeWebhookSubscriptionDeleteSchema,
    runtimeWebhookSubscriptionsListSchema,
    runtimeSidecarLogsSchema,
    runtimeSidecarRemoveSchema,
    runtimeSidecarSchema,
    runtimeSidecarsListSchema,
    type RuntimeAppHostnameAddInput,
    type RuntimeAppPortAllocateInput,
    type RuntimeAppPortExposeInput,
    type RuntimeCdnPurgeCreateInput,
    type RuntimeCdnPurgeListQuery,
    type RuntimeSidecarCreateInput,
    type RuntimeSidecarLogsQuery,
    type RuntimeWebhookEndpointCreateInput,
    type RuntimeWebhookEndpointRotateSecretInput,
    type RuntimeWebhookInboundDeliveriesQuery,
    type RuntimeWebhookOutboundDeliveriesQuery,
    type RuntimeWebhookSubscriptionCreateInput,
    runtimeEventPublishInputSchema,
    runtimeEventPublishSchema,
    runtimeFlagWatchEventSchema,
    runtimeHealthHistoryPageSchema,
    runtimeHealthHistoryQuerySchema,
    runtimeHealthReportInputSchema,
    runtimeHealthReportSchema,
    runtimeJobAwaitInputSchema,
    runtimeJobEnqueueInputSchema,
    runtimeJobSchema,
    runtimeJobsListQuerySchema,
    runtimeJobsListSchema,
    runtimeLifecycleEventSchema,
    runtimeLifecycleStreamQuerySchema,
    runtimeLogEmitInputSchema,
    runtimeLogEmitResultSchema,
    runtimeLogHistoryPageSchema,
    runtimeLogHistoryQuerySchema,
    runtimeMetricsCatalogSchema,
    runtimeMetricsScrapeSchema,
    runtimeProcessCreateInputSchema,
    runtimeProcessExecInputSchema,
    runtimeProcessExecSchema,
    runtimeProcessListSchema,
    runtimeProcessLogLineSchema,
    runtimeProcessLogsQuerySchema,
    runtimeProcessPolicySchema,
    runtimeProcessPolicyUpdateInputSchema,
    runtimeProcessSchema,
    runtimeProcessSignalSchema,
    runtimeProcessTaskInputSchema,
    runtimeProcessTaskSchema,
    runtimeScheduleActionInputSchema,
    runtimeScheduleCreateInputSchema,
    runtimeScheduleListSchema,
    runtimeScheduleRunSchema,
    runtimeScheduleRunsListQuerySchema,
    runtimeScheduleRunsListSchema,
    runtimeScheduleSchema,
    runtimeScheduleUpdateInputSchema,
    runtimeDatabaseBranchesListQuerySchema,
    runtimeDatabaseBranchesListSchema,
    runtimeDatabaseBranchCreateInputSchema,
    runtimeDatabaseBranchDeleteSchema,
    runtimeDatabaseBranchSchema,
    runtimeDatabaseConnectionHelperQuerySchema,
    runtimeDatabaseConnectionHelperSchema,
    runtimeDatabaseRotateInputSchema,
    runtimeDatabaseRotateSchema,
    runtimeDatabasesListSchema,
    runtimeMetricsSeriesQuerySchema,
    runtimeMetricsSeriesSchema,
    runtimeSecretReadInputSchema,
    runtimeSecretReadSchema,
    runtimeSecretRotateInputSchema,
    runtimeSecretRotateSchema,
    runtimeSecretsListQuerySchema,
    runtimeSecretsListSchema,
    runtimeStorageCredentialRedeemInputSchema,
    runtimeStorageCredentialRedeemSchema,
    runtimeStoragePresignInputSchema,
    runtimeStoragePresignSchema,
    runtimeStorageVolumesSchema,
    runtimeUsageQuerySchema,
    runtimeUsageReadSchema,
    runtimeUsageRecordInputSchema,
    runtimeUsageRecordResultSchema,
    signWorkloadAssertion,
    type RuntimeConfigHistoryPage,
    type RuntimeConfigSnapshot,
    type RuntimeConfigWatchEvent,
    type RuntimeConfigWatchPollResponse,
    type RuntimeFlagEvaluateBatchInput,
    type RuntimeFlagEvaluateBatchOutput,
    type RuntimeFlagHistoryPage,
    type RuntimeFlagWatchPollResponse,
    type RuntimeMetricEmitInput,
    type RuntimeMetricEmitResult,
    type RuntimeMetricScrapeConfig,
    type RuntimeMetricScrapeConfigDeleteResult,
    type RuntimeMetricScrapeConfigSetInput,
    type RuntimeMetricStreamEvent,
    type RuntimeMetricStreamQuery,
    type RuntimeDeployment,
    type RuntimeFlagEvaluateInput,
    type RuntimeFlagEvaluation,
    type RuntimeFlagSnapshot,
    type RuntimeFlagWatchEvent,
    type RuntimeScope,
} from '@deployer/runtime-app-contracts'

import { NodeState } from '../../node/services/node-state/node-state.service'

import { parseDomainSseStream } from './runtime-domain-sse'

import type { z } from 'zod/v4'

export type RuntimeDomainTarget =
    'runtime' | 'project' | 'fleet' | 'health' | 'identity'

export type RuntimeDomainContext = z.infer<typeof domainAppContextSchema>
export type RuntimeDomainEnvironment = z.infer<
    typeof domainAppEnvironmentSchema
>
export type RuntimeDomainNode = z.infer<typeof domainAppNodeSchema>
export type RuntimeDomainHealth = z.infer<typeof domainAppHealthSchema>
export type RuntimeDomainOrganization = z.infer<
    typeof domainAppOrganizationSchema
>
export type RuntimeDomainPolicy = z.infer<typeof domainAppPolicySchema>

export type RuntimeLogEmitInput = z.infer<typeof runtimeLogEmitInputSchema>
export type RuntimeLogEmitResult = z.infer<typeof runtimeLogEmitResultSchema>
export type RuntimeLogHistoryPage = z.infer<typeof runtimeLogHistoryPageSchema>
export type RuntimeLogHistoryQuery = z.infer<
    typeof runtimeLogHistoryQuerySchema
>
export type RuntimeMetricsCatalog = z.infer<typeof runtimeMetricsCatalogSchema>
export type RuntimeMetricsSeriesQuery = z.infer<
    typeof runtimeMetricsSeriesQuerySchema
>
export type RuntimeMetricsSeries = z.infer<typeof runtimeMetricsSeriesSchema>
export type RuntimeMetricsScrape = z.infer<typeof runtimeMetricsScrapeSchema>
export type RuntimeUsageRecordInput = z.infer<
    typeof runtimeUsageRecordInputSchema
>
export type RuntimeUsageRecordResult = z.infer<
    typeof runtimeUsageRecordResultSchema
>
export type RuntimeUsageQuery = z.infer<typeof runtimeUsageQuerySchema>
export type RuntimeUsageRead = z.infer<typeof runtimeUsageReadSchema>
export type RuntimeHealthHistoryQuery = z.infer<
    typeof runtimeHealthHistoryQuerySchema
>
export type RuntimeHealthHistoryPage = z.infer<
    typeof runtimeHealthHistoryPageSchema
>
export type RuntimeHealthReportInput = z.infer<
    typeof runtimeHealthReportInputSchema
>
export type RuntimeHealthReport = z.infer<typeof runtimeHealthReportSchema>
export type RuntimeStorageVolumes = z.infer<typeof runtimeStorageVolumesSchema>
export type RuntimeStoragePresignInput = z.infer<
    typeof runtimeStoragePresignInputSchema
>
export type RuntimeStoragePresign = z.infer<typeof runtimeStoragePresignSchema>
export type RuntimeStorageCredentialRedeemInput = z.infer<
    typeof runtimeStorageCredentialRedeemInputSchema
>
export type RuntimeStorageCredentialRedeem = z.infer<
    typeof runtimeStorageCredentialRedeemSchema
>
export type RuntimeDatabasesList = z.infer<typeof runtimeDatabasesListSchema>
export type RuntimeDatabaseConnectionHelperQuery = z.infer<
    typeof runtimeDatabaseConnectionHelperQuerySchema
>
export type RuntimeDatabaseConnectionHelper = z.infer<
    typeof runtimeDatabaseConnectionHelperSchema
>
export type RuntimeDatabaseRotateInput = z.infer<
    typeof runtimeDatabaseRotateInputSchema
>
export type RuntimeDatabaseRotate = z.infer<typeof runtimeDatabaseRotateSchema>
export type RuntimeDatabaseBranchesListQuery = z.infer<
    typeof runtimeDatabaseBranchesListQuerySchema
>
export type RuntimeDatabaseBranchesList = z.infer<
    typeof runtimeDatabaseBranchesListSchema
>
export type RuntimeDatabaseBranchCreateInput = z.infer<
    typeof runtimeDatabaseBranchCreateInputSchema
>
export type RuntimeDatabaseBranch = z.infer<typeof runtimeDatabaseBranchSchema>
export type RuntimeDatabaseBranchDelete = z.infer<
    typeof runtimeDatabaseBranchDeleteSchema
>
export type RuntimeSecretsListQuery = z.infer<
    typeof runtimeSecretsListQuerySchema
>
export type RuntimeSecretsList = z.infer<typeof runtimeSecretsListSchema>
export type RuntimeSecretReadInput = z.infer<
    typeof runtimeSecretReadInputSchema
>
export type RuntimeSecretRead = z.infer<typeof runtimeSecretReadSchema>
export type RuntimeSecretRotateInput = z.infer<
    typeof runtimeSecretRotateInputSchema
>
export type RuntimeSecretRotate = z.infer<typeof runtimeSecretRotateSchema>

export type RuntimeProcess = z.infer<typeof runtimeProcessSchema>
export type RuntimeProcessPolicy = z.infer<typeof runtimeProcessPolicySchema>
export type RuntimeProcessPolicyUpdateInput = z.input<
    typeof runtimeProcessPolicyUpdateInputSchema
>
export type RuntimeProcessSignal = z.infer<typeof runtimeProcessSignalSchema>
export type RuntimeProcessList = z.infer<typeof runtimeProcessListSchema>
export type RuntimeProcessCreateInput = z.infer<
    typeof runtimeProcessCreateInputSchema
>
export type RuntimeProcessExecInput = z.infer<
    typeof runtimeProcessExecInputSchema
>
export type RuntimeProcessExec = z.infer<typeof runtimeProcessExecSchema>
export type RuntimeProcessLogLine = z.infer<typeof runtimeProcessLogLineSchema>
export type RuntimeProcessLogsQuery = z.infer<
    typeof runtimeProcessLogsQuerySchema
>
export type RuntimeProcessTaskInput = z.infer<
    typeof runtimeProcessTaskInputSchema
>
export type RuntimeProcessTask = z.infer<typeof runtimeProcessTaskSchema>

export type RuntimeJobsListQuery = z.infer<typeof runtimeJobsListQuerySchema>
export type RuntimeJobsList = z.infer<typeof runtimeJobsListSchema>
export type RuntimeJob = z.infer<typeof runtimeJobSchema>
export type RuntimeJobEnqueueInput = z.infer<
    typeof runtimeJobEnqueueInputSchema
>
export type RuntimeJobAwaitInput = z.infer<typeof runtimeJobAwaitInputSchema>

export type RuntimeScheduleList = z.infer<typeof runtimeScheduleListSchema>
export type RuntimeSchedule = z.infer<typeof runtimeScheduleSchema>
export type RuntimeScheduleCreateInput = z.infer<
    typeof runtimeScheduleCreateInputSchema
>
export type RuntimeScheduleUpdateInput = z.infer<
    typeof runtimeScheduleUpdateInputSchema
>
export type RuntimeScheduleActionInput = z.infer<
    typeof runtimeScheduleActionInputSchema
>
export type RuntimeScheduleRun = z.infer<typeof runtimeScheduleRunSchema>
export type RuntimeScheduleRunsListQuery = z.infer<
    typeof runtimeScheduleRunsListQuerySchema
>
export type RuntimeScheduleRunsList = z.infer<
    typeof runtimeScheduleRunsListSchema
>

export type RuntimeEventPublishInput = z.infer<
    typeof runtimeEventPublishInputSchema
>
export type RuntimeEventPublish = z.infer<typeof runtimeEventPublishSchema>
export type RuntimeLifecycleEvent = z.infer<typeof runtimeLifecycleEventSchema>
export type RuntimeLifecycleStreamQuery = z.infer<
    typeof runtimeLifecycleStreamQuerySchema
>

export class RuntimeDomainUnavailableError extends Error {
    readonly code = 'DOMAIN_UNAVAILABLE' as const

    constructor(
        readonly target: RuntimeDomainTarget,
        readonly reason: string,
        readonly status?: number,
        readonly details?: Record<string, unknown>
    ) {
        super(`Runtime domain "${target}" is unavailable (${reason}).`)
        this.name = 'RuntimeDomainUnavailableError'
    }
}

export class RuntimeDomainNotFoundError extends Error {
    readonly code = 'DOMAIN_NOT_FOUND' as const

    constructor(
        readonly target: RuntimeDomainTarget,
        readonly reason = 'not_found'
    ) {
        super(`Runtime domain "${target}" resource was not found.`)
        this.name = 'RuntimeDomainNotFoundError'
    }
}

export class RuntimeDomainCursorExpiredError extends Error {
    readonly code = 'CURSOR_EXPIRED' as const

    constructor(readonly target: RuntimeDomainTarget) {
        super(`Runtime domain "${target}" cursor expired.`)
        this.name = 'RuntimeDomainCursorExpiredError'
    }
}

export class RuntimeDomainInvalidCursorError extends Error {
    readonly code = 'INVALID_CURSOR' as const

    constructor(readonly target: RuntimeDomainTarget) {
        super(`Runtime domain "${target}" cursor is invalid.`)
        this.name = 'RuntimeDomainInvalidCursorError'
    }
}

export class RuntimeDomainPreconditionError extends Error {
    readonly code = 'FAILED_PRECONDITION' as const

    constructor(
        readonly target: RuntimeDomainTarget,
        readonly reason = 'precondition_failed',
        readonly details?: Record<string, unknown>
    ) {
        super(`Runtime domain "${target}" precondition failed (${reason}).`)
        this.name = 'RuntimeDomainPreconditionError'
    }
}

export class RuntimeDomainInvalidArgumentError extends Error {
    readonly code = 'INVALID_ARGUMENT' as const

    constructor(
        readonly target: RuntimeDomainTarget,
        readonly reason = 'invalid_argument'
    ) {
        super(`Runtime domain "${target}" rejected the request (${reason}).`)
        this.name = 'RuntimeDomainInvalidArgumentError'
    }
}

export class RuntimeDomainDeadlineExceededError extends Error {
    readonly code = 'DEADLINE_EXCEEDED' as const

    constructor(
        readonly target: RuntimeDomainTarget,
        readonly reason = 'deadline_exceeded'
    ) {
        super(
            `Runtime domain "${target}" request deadline exceeded (${reason}).`
        )
        this.name = 'RuntimeDomainDeadlineExceededError'
    }
}

export class RuntimeDomainPayloadTooLargeError extends Error {
    readonly code = 'PAYLOAD_TOO_LARGE' as const

    constructor(
        readonly target: RuntimeDomainTarget,
        readonly reason = 'payload_too_large'
    ) {
        super(`Runtime domain "${target}" rejected an oversized payload.`)
        this.name = 'RuntimeDomainPayloadTooLargeError'
    }
}

export class RuntimeDomainPermissionDeniedError extends Error {
    readonly code = 'DOMAIN_PERMISSION_DENIED' as const

    constructor(
        readonly target: RuntimeDomainTarget,
        readonly reason: string
    ) {
        super(`Runtime domain "${target}" denied the request (${reason}).`)
        this.name = 'RuntimeDomainPermissionDeniedError'
    }
}

export class RuntimeDomainConflictError extends Error {
    readonly code = 'DOMAIN_CONFLICT' as const

    constructor(
        readonly target: RuntimeDomainTarget,
        readonly reason = 'conflict',
        readonly details?: Record<string, unknown>
    ) {
        super(`Runtime domain "${target}" reported a conflict (${reason}).`)
        this.name = 'RuntimeDomainConflictError'
    }
}

export class RuntimeDomainResourceExhaustedError extends Error {
    readonly code = 'DOMAIN_RESOURCE_EXHAUSTED' as const

    constructor(
        readonly target: RuntimeDomainTarget,
        readonly reason = 'resource_exhausted',
        readonly retryAfterMs?: number
    ) {
        super(`Runtime domain "${target}" exhausted a resource (${reason}).`)
        this.name = 'RuntimeDomainResourceExhaustedError'
    }
}

export type RuntimeDomainError =
    | RuntimeDomainUnavailableError
    | RuntimeDomainNotFoundError
    | RuntimeDomainCursorExpiredError
    | RuntimeDomainInvalidCursorError
    | RuntimeDomainPreconditionError
    | RuntimeDomainInvalidArgumentError
    | RuntimeDomainDeadlineExceededError
    | RuntimeDomainPayloadTooLargeError
    | RuntimeDomainPermissionDeniedError
    | RuntimeDomainConflictError
    | RuntimeDomainResourceExhaustedError

export type RuntimeDomainCall = {
    readonly workload: WorkloadPrincipal
    readonly requestId: string
    readonly traceparent?: string | null
    readonly subjectId?: string | null
    readonly idempotencyKey?: string | null
    readonly signal?: AbortSignal
}

export type RuntimeDomainWatchChunk<T> = {
    readonly cursor: string
    readonly event: T
}

export type RuntimeDomainConfigHistoryQuery = {
    readonly after?: string
    readonly limit?: number
}

export type RuntimeDomainConfigWatchPollQuery = {
    readonly after?: string
    readonly waitMs?: number
    readonly ifNoneMatch?: string
    readonly ifModifiedSince?: string
}

export type RuntimeDomainFlagsHistoryQuery = {
    readonly after?: string
    readonly limit?: number
    readonly subjectId?: string
}

export type RuntimeDomainFlagsWatchPollQuery = {
    readonly after?: string
    readonly waitMs?: number
    readonly subjectId?: string
    readonly ifNoneMatch?: string
    readonly ifModifiedSince?: string
}

type FetchLike = (input: string, init?: RequestInit) => Promise<Response>

export type RuntimeDomainGatewayOptions = {
    readonly origins?: Partial<Record<RuntimeDomainTarget, string>>
    readonly fetchImpl?: FetchLike
    readonly timeoutMs?: number
    readonly now?: () => number
}

export type JsonSchema<T> = {
    readonly safeParse: (
        value: unknown
    ) =>
        | { readonly success: true; readonly data: T }
        | { readonly success: false }
}

type NodeStateLike = {
    readonly state: () => Effect.Effect<
        {
            readonly config: {
                readonly platformSecret: string | null
            } | null
        },
        unknown
    >
}

export type RuntimeDomainGatewayShape = {
    readonly mintAssertion: (
        call: RuntimeDomainCall,
        target: RuntimeDomainTarget,
        scopes: readonly RuntimeScope[]
    ) => Effect.Effect<string, RuntimeDomainUnavailableError, NodeState>
    readonly requestDomainJson: <T>(
        call: RuntimeDomainCall,
        target: RuntimeDomainTarget,
        options: {
            readonly path: string
            readonly method?: 'GET' | 'POST' | 'DELETE'
            readonly scopes: readonly RuntimeScope[]
            readonly schema: JsonSchema<T>
            readonly body?: unknown
            readonly query?: Readonly<
                Record<string, string | number | boolean | undefined>
            >
            readonly subjectHeader?: boolean
            readonly timeoutMs?: number
        }
    ) => Effect.Effect<T, RuntimeDomainError, NodeState>
    readonly getContext: (
        target: RuntimeDomainTarget,
        call: RuntimeDomainCall
    ) => Effect.Effect<RuntimeDomainContext, RuntimeDomainError, NodeState>
    readonly getDeployment: (
        call: RuntimeDomainCall
    ) => Effect.Effect<RuntimeDeployment, RuntimeDomainError, NodeState>
    readonly getConfig: (
        call: RuntimeDomainCall
    ) => Effect.Effect<RuntimeConfigSnapshot, RuntimeDomainError, NodeState>
    readonly getFlags: (
        call: RuntimeDomainCall
    ) => Effect.Effect<RuntimeFlagSnapshot, RuntimeDomainError, NodeState>
    readonly evaluateFlag: (
        call: RuntimeDomainCall,
        input: RuntimeFlagEvaluateInput
    ) => Effect.Effect<RuntimeFlagEvaluation, RuntimeDomainError, NodeState>
    readonly getPolicy: (
        call: RuntimeDomainCall
    ) => Effect.Effect<RuntimeDomainPolicy, RuntimeDomainError, NodeState>
    readonly getProjectEnvironment: (
        call: RuntimeDomainCall
    ) => Effect.Effect<RuntimeDomainEnvironment, RuntimeDomainError, NodeState>
    readonly getFleetNode: (
        call: RuntimeDomainCall
    ) => Effect.Effect<RuntimeDomainNode, RuntimeDomainError, NodeState>
    readonly getHealthService: (
        call: RuntimeDomainCall
    ) => Effect.Effect<RuntimeDomainHealth, RuntimeDomainError, NodeState>
    readonly getIdentityOrganization: (
        call: RuntimeDomainCall
    ) => Effect.Effect<RuntimeDomainOrganization, RuntimeDomainError, NodeState>
    readonly emitLogs: (
        call: RuntimeDomainCall,
        input: RuntimeLogEmitInput
    ) => Effect.Effect<RuntimeLogEmitResult, RuntimeDomainError, NodeState>
    readonly getLogsHistory: (
        call: RuntimeDomainCall,
        query: RuntimeLogHistoryQuery
    ) => Effect.Effect<RuntimeLogHistoryPage, RuntimeDomainError, NodeState>
    readonly getMetricsCatalog: (
        call: RuntimeDomainCall
    ) => Effect.Effect<RuntimeMetricsCatalog, RuntimeDomainError, NodeState>
    readonly getMetricsSeries: (
        call: RuntimeDomainCall,
        query: RuntimeMetricsSeriesQuery
    ) => Effect.Effect<RuntimeMetricsSeries, RuntimeDomainError, NodeState>
    readonly getMetricsScrape: (
        call: RuntimeDomainCall
    ) => Effect.Effect<RuntimeMetricsScrape, RuntimeDomainError, NodeState>
    readonly emitMetric: (
        call: RuntimeDomainCall,
        input: RuntimeMetricEmitInput
    ) => Effect.Effect<RuntimeMetricEmitResult, RuntimeDomainError, NodeState>
    readonly streamMetrics: (
        call: RuntimeDomainCall,
        query: RuntimeMetricStreamQuery
    ) => Effect.Effect<
        AsyncIterable<RuntimeMetricStreamEvent>,
        RuntimeDomainError,
        NodeState
    >
    readonly getMetricScrapeConfig: (
        call: RuntimeDomainCall
    ) => Effect.Effect<RuntimeMetricScrapeConfig, RuntimeDomainError, NodeState>
    readonly setMetricScrapeConfig: (
        call: RuntimeDomainCall,
        input: RuntimeMetricScrapeConfigSetInput
    ) => Effect.Effect<RuntimeMetricScrapeConfig, RuntimeDomainError, NodeState>
    readonly deleteMetricScrapeConfig: (
        call: RuntimeDomainCall
    ) => Effect.Effect<
        RuntimeMetricScrapeConfigDeleteResult,
        RuntimeDomainError,
        NodeState
    >
    readonly configHistory: (
        call: RuntimeDomainCall,
        query: RuntimeDomainConfigHistoryQuery
    ) => Effect.Effect<RuntimeConfigHistoryPage, RuntimeDomainError, NodeState>
    readonly configWatchPoll: (
        call: RuntimeDomainCall,
        query: RuntimeDomainConfigWatchPollQuery
    ) => Effect.Effect<
        RuntimeConfigWatchPollResponse,
        RuntimeDomainError,
        NodeState
    >
    readonly flagsHistory: (
        call: RuntimeDomainCall,
        query: RuntimeDomainFlagsHistoryQuery
    ) => Effect.Effect<RuntimeFlagHistoryPage, RuntimeDomainError, NodeState>
    readonly flagsWatchPoll: (
        call: RuntimeDomainCall,
        query: RuntimeDomainFlagsWatchPollQuery
    ) => Effect.Effect<
        RuntimeFlagWatchPollResponse,
        RuntimeDomainError,
        NodeState
    >
    readonly flagsEvaluateBatch: (
        call: RuntimeDomainCall,
        input: RuntimeFlagEvaluateBatchInput
    ) => Effect.Effect<
        RuntimeFlagEvaluateBatchOutput,
        RuntimeDomainError,
        NodeState
    >
    readonly recordUsage: (
        call: RuntimeDomainCall,
        input: RuntimeUsageRecordInput
    ) => Effect.Effect<RuntimeUsageRecordResult, RuntimeDomainError, NodeState>
    readonly getUsage: (
        call: RuntimeDomainCall,
        query: RuntimeUsageQuery
    ) => Effect.Effect<RuntimeUsageRead, RuntimeDomainError, NodeState>
    readonly getHealthHistory: (
        call: RuntimeDomainCall,
        query: RuntimeHealthHistoryQuery
    ) => Effect.Effect<RuntimeHealthHistoryPage, RuntimeDomainError, NodeState>
    readonly reportHealth: (
        call: RuntimeDomainCall,
        input: RuntimeHealthReportInput
    ) => Effect.Effect<RuntimeHealthReport, RuntimeDomainError, NodeState>
    readonly getStorageVolumes: (
        call: RuntimeDomainCall
    ) => Effect.Effect<RuntimeStorageVolumes, RuntimeDomainError, NodeState>
    readonly presignStorageGet: (
        call: RuntimeDomainCall,
        input: RuntimeStoragePresignInput
    ) => Effect.Effect<RuntimeStoragePresign, RuntimeDomainError, NodeState>
    readonly presignStoragePut: (
        call: RuntimeDomainCall,
        input: RuntimeStoragePresignInput
    ) => Effect.Effect<RuntimeStoragePresign, RuntimeDomainError, NodeState>
    readonly redeemStorageCredential: (
        call: RuntimeDomainCall,
        input: RuntimeStorageCredentialRedeemInput
    ) => Effect.Effect<
        RuntimeStorageCredentialRedeem,
        RuntimeDomainError,
        NodeState
    >
    readonly getDatabases: (
        call: RuntimeDomainCall
    ) => Effect.Effect<RuntimeDatabasesList, RuntimeDomainError, NodeState>
    readonly getDatabaseConnectionHelper: (
        call: RuntimeDomainCall,
        query: RuntimeDatabaseConnectionHelperQuery
    ) => Effect.Effect<
        RuntimeDatabaseConnectionHelper,
        RuntimeDomainError,
        NodeState
    >
    readonly rotateDatabaseCredentials: (
        call: RuntimeDomainCall,
        input: RuntimeDatabaseRotateInput
    ) => Effect.Effect<RuntimeDatabaseRotate, RuntimeDomainError, NodeState>
    readonly listDatabaseBranches: (
        call: RuntimeDomainCall,
        query: RuntimeDatabaseBranchesListQuery
    ) => Effect.Effect<
        RuntimeDatabaseBranchesList,
        RuntimeDomainError,
        NodeState
    >
    readonly createDatabaseBranch: (
        call: RuntimeDomainCall,
        input: RuntimeDatabaseBranchCreateInput
    ) => Effect.Effect<RuntimeDatabaseBranch, RuntimeDomainError, NodeState>
    readonly deleteDatabaseBranch: (
        call: RuntimeDomainCall,
        branchId: string
    ) => Effect.Effect<
        RuntimeDatabaseBranchDelete,
        RuntimeDomainError,
        NodeState
    >
    readonly getSecrets: (
        call: RuntimeDomainCall,
        query: RuntimeSecretsListQuery
    ) => Effect.Effect<RuntimeSecretsList, RuntimeDomainError, NodeState>
    readonly readSecret: (
        call: RuntimeDomainCall,
        input: RuntimeSecretReadInput
    ) => Effect.Effect<RuntimeSecretRead, RuntimeDomainError, NodeState>
    readonly rotateSecret: (
        call: RuntimeDomainCall,
        input: RuntimeSecretRotateInput
    ) => Effect.Effect<RuntimeSecretRotate, RuntimeDomainError, NodeState>
    readonly watchConfig: (
        call: RuntimeDomainCall,
        after?: string
    ) => Effect.Effect<
        AsyncIterable<RuntimeDomainWatchChunk<RuntimeConfigWatchEvent>>,
        RuntimeDomainError,
        NodeState
    >
    readonly watchFlags: (
        call: RuntimeDomainCall,
        after?: string
    ) => Effect.Effect<
        AsyncIterable<RuntimeDomainWatchChunk<RuntimeFlagWatchEvent>>,
        RuntimeDomainError,
        NodeState
    >
    readonly listProcesses: (
        call: RuntimeDomainCall
    ) => Effect.Effect<RuntimeProcessList, RuntimeDomainError, NodeState>
    readonly getProcess: (
        call: RuntimeDomainCall,
        processId: string
    ) => Effect.Effect<RuntimeProcess, RuntimeDomainError, NodeState>
    readonly createProcess: (
        call: RuntimeDomainCall,
        input: RuntimeProcessCreateInput
    ) => Effect.Effect<RuntimeProcess, RuntimeDomainError, NodeState>
    readonly stopProcess: (
        call: RuntimeDomainCall,
        processId: string
    ) => Effect.Effect<RuntimeProcess, RuntimeDomainError, NodeState>
    readonly restartProcess: (
        call: RuntimeDomainCall,
        processId: string
    ) => Effect.Effect<RuntimeProcess, RuntimeDomainError, NodeState>
    readonly getProcessPolicy: (
        call: RuntimeDomainCall
    ) => Effect.Effect<RuntimeProcessPolicy, RuntimeDomainError, NodeState>
    readonly updateProcessPolicy: (
        call: RuntimeDomainCall,
        input: RuntimeProcessPolicyUpdateInput
    ) => Effect.Effect<RuntimeProcessPolicy, RuntimeDomainError, NodeState>
    readonly startProcess: (
        call: RuntimeDomainCall,
        processId: string
    ) => Effect.Effect<RuntimeProcess, RuntimeDomainError, NodeState>
    readonly signalProcess: (
        call: RuntimeDomainCall,
        processId: string,
        input: RuntimeProcessSignal
    ) => Effect.Effect<RuntimeProcess, RuntimeDomainError, NodeState>
    readonly execProcess: (
        call: RuntimeDomainCall,
        input: RuntimeProcessExecInput
    ) => Effect.Effect<RuntimeProcessExec, RuntimeDomainError, NodeState>
    readonly runProcessTask: (
        call: RuntimeDomainCall,
        input: RuntimeProcessTaskInput
    ) => Effect.Effect<RuntimeProcessTask, RuntimeDomainError, NodeState>
    readonly getProcessTask: (
        call: RuntimeDomainCall,
        taskId: string
    ) => Effect.Effect<RuntimeProcessTask, RuntimeDomainError, NodeState>
    readonly watchProcessLogs: (
        call: RuntimeDomainCall,
        processId: string,
        query: RuntimeProcessLogsQuery
    ) => Effect.Effect<
        AsyncIterable<RuntimeDomainWatchChunk<RuntimeProcessLogLine>>,
        RuntimeDomainError,
        NodeState
    >
    readonly listJobs: (
        call: RuntimeDomainCall,
        query: RuntimeJobsListQuery
    ) => Effect.Effect<RuntimeJobsList, RuntimeDomainError, NodeState>
    readonly getJob: (
        call: RuntimeDomainCall,
        jobId: string
    ) => Effect.Effect<RuntimeJob, RuntimeDomainError, NodeState>
    readonly createJob: (
        call: RuntimeDomainCall,
        input: RuntimeJobEnqueueInput
    ) => Effect.Effect<RuntimeJob, RuntimeDomainError, NodeState>
    readonly awaitJob: (
        call: RuntimeDomainCall,
        jobId: string,
        input: RuntimeJobAwaitInput
    ) => Effect.Effect<RuntimeJob, RuntimeDomainError, NodeState>
    readonly cancelJob: (
        call: RuntimeDomainCall,
        jobId: string
    ) => Effect.Effect<RuntimeJob, RuntimeDomainError, NodeState>
    readonly listSchedules: (
        call: RuntimeDomainCall
    ) => Effect.Effect<RuntimeScheduleList, RuntimeDomainError, NodeState>
    readonly getSchedule: (
        call: RuntimeDomainCall,
        scheduleId: string
    ) => Effect.Effect<RuntimeSchedule, RuntimeDomainError, NodeState>
    readonly createSchedule: (
        call: RuntimeDomainCall,
        input: RuntimeScheduleCreateInput
    ) => Effect.Effect<RuntimeSchedule, RuntimeDomainError, NodeState>
    readonly updateSchedule: (
        call: RuntimeDomainCall,
        scheduleId: string,
        input: RuntimeScheduleUpdateInput
    ) => Effect.Effect<RuntimeSchedule, RuntimeDomainError, NodeState>
    readonly deleteSchedule: (
        call: RuntimeDomainCall,
        scheduleId: string
    ) => Effect.Effect<RuntimeSchedule, RuntimeDomainError, NodeState>
    readonly pauseSchedule: (
        call: RuntimeDomainCall,
        scheduleId: string,
        input: RuntimeScheduleActionInput
    ) => Effect.Effect<RuntimeSchedule, RuntimeDomainError, NodeState>
    readonly resumeSchedule: (
        call: RuntimeDomainCall,
        scheduleId: string,
        input: RuntimeScheduleActionInput
    ) => Effect.Effect<RuntimeSchedule, RuntimeDomainError, NodeState>
    readonly runNowSchedule: (
        call: RuntimeDomainCall,
        scheduleId: string,
        input: RuntimeScheduleActionInput
    ) => Effect.Effect<RuntimeScheduleRun, RuntimeDomainError, NodeState>
    readonly listScheduleRuns: (
        call: RuntimeDomainCall,
        scheduleId: string,
        query: RuntimeScheduleRunsListQuery
    ) => Effect.Effect<RuntimeScheduleRunsList, RuntimeDomainError, NodeState>
    readonly getScheduleRun: (
        call: RuntimeDomainCall,
        scheduleId: string,
        runId: string
    ) => Effect.Effect<RuntimeScheduleRun, RuntimeDomainError, NodeState>
    readonly publishEvent: (
        call: RuntimeDomainCall,
        input: RuntimeEventPublishInput
    ) => Effect.Effect<RuntimeEventPublish, RuntimeDomainError, NodeState>
    readonly watchLifecycleEvents: (
        call: RuntimeDomainCall,
        query: RuntimeLifecycleStreamQuery
    ) => Effect.Effect<
        AsyncIterable<RuntimeDomainWatchChunk<RuntimeLifecycleEvent>>,
        RuntimeDomainError,
        NodeState
    >
    readonly listNetworkUrls: (
        call: RuntimeDomainCall
    ) => Effect.Effect<
        z.infer<typeof runtimeAppUrlsSchema>,
        RuntimeDomainError,
        NodeState
    >
    readonly addNetworkHostname: (
        call: RuntimeDomainCall,
        input: RuntimeAppHostnameAddInput
    ) => Effect.Effect<
        z.infer<typeof runtimeAppHostnameAddSchema>,
        RuntimeDomainError,
        NodeState
    >
    readonly verifyNetworkHostname: (
        call: RuntimeDomainCall,
        requestId: string
    ) => Effect.Effect<
        z.infer<typeof runtimeAppHostnameVerifySchema>,
        RuntimeDomainError,
        NodeState
    >
    readonly removeNetworkHostname: (
        call: RuntimeDomainCall,
        requestId: string
    ) => Effect.Effect<
        z.infer<typeof runtimeAppHostnameRemoveSchema>,
        RuntimeDomainError,
        NodeState
    >
    readonly listNetworkPorts: (
        call: RuntimeDomainCall
    ) => Effect.Effect<
        z.infer<typeof runtimeAppPortsListSchema>,
        RuntimeDomainError,
        NodeState
    >
    readonly allocateNetworkPort: (
        call: RuntimeDomainCall,
        input: RuntimeAppPortAllocateInput
    ) => Effect.Effect<
        z.infer<typeof runtimeAppPortPublicationSchema>,
        RuntimeDomainError,
        NodeState
    >
    readonly exposeNetworkPort: (
        call: RuntimeDomainCall,
        publicationId: string,
        input: RuntimeAppPortExposeInput
    ) => Effect.Effect<
        z.infer<typeof runtimeAppPortPublicationSchema>,
        RuntimeDomainError,
        NodeState
    >
    readonly releaseNetworkPort: (
        call: RuntimeDomainCall,
        publicationId: string
    ) => Effect.Effect<
        z.infer<typeof runtimeAppPortPublicationSchema>,
        RuntimeDomainError,
        NodeState
    >
    readonly listInboundWebhooks: (
        call: RuntimeDomainCall
    ) => Effect.Effect<
        z.infer<typeof runtimeWebhookEndpointsListSchema>,
        RuntimeDomainError,
        NodeState
    >
    readonly createInboundWebhook: (
        call: RuntimeDomainCall,
        input: RuntimeWebhookEndpointCreateInput
    ) => Effect.Effect<
        z.infer<typeof runtimeWebhookEndpointCreateSchema>,
        RuntimeDomainError,
        NodeState
    >
    readonly rotateInboundWebhookSecret: (
        call: RuntimeDomainCall,
        endpointId: string,
        input: RuntimeWebhookEndpointRotateSecretInput
    ) => Effect.Effect<
        z.infer<typeof runtimeWebhookEndpointRotateSecretSchema>,
        RuntimeDomainError,
        NodeState
    >
    readonly deleteInboundWebhook: (
        call: RuntimeDomainCall,
        endpointId: string
    ) => Effect.Effect<
        z.infer<typeof runtimeWebhookEndpointDeleteSchema>,
        RuntimeDomainError,
        NodeState
    >
    readonly listInboundWebhookDeliveries: (
        call: RuntimeDomainCall,
        query: RuntimeWebhookInboundDeliveriesQuery
    ) => Effect.Effect<
        z.infer<typeof runtimeWebhookInboundDeliveriesSchema>,
        RuntimeDomainError,
        NodeState
    >
    readonly listOutboundWebhooks: (
        call: RuntimeDomainCall
    ) => Effect.Effect<
        z.infer<typeof runtimeWebhookSubscriptionsListSchema>,
        RuntimeDomainError,
        NodeState
    >
    readonly createOutboundWebhook: (
        call: RuntimeDomainCall,
        input: RuntimeWebhookSubscriptionCreateInput
    ) => Effect.Effect<
        z.infer<typeof runtimeWebhookSubscriptionCreateSchema>,
        RuntimeDomainError,
        NodeState
    >
    readonly deleteOutboundWebhook: (
        call: RuntimeDomainCall,
        subscriptionId: string
    ) => Effect.Effect<
        z.infer<typeof runtimeWebhookSubscriptionDeleteSchema>,
        RuntimeDomainError,
        NodeState
    >
    readonly listOutboundWebhookDeliveries: (
        call: RuntimeDomainCall,
        query: RuntimeWebhookOutboundDeliveriesQuery
    ) => Effect.Effect<
        z.infer<typeof runtimeWebhookOutboundDeliveriesSchema>,
        RuntimeDomainError,
        NodeState
    >
    readonly createCdnPurge: (
        call: RuntimeDomainCall,
        input: RuntimeCdnPurgeCreateInput
    ) => Effect.Effect<
        z.infer<typeof runtimeCdnPurgeCreateSchema>,
        RuntimeDomainError,
        NodeState
    >
    readonly listCdnPurges: (
        call: RuntimeDomainCall,
        query: RuntimeCdnPurgeListQuery
    ) => Effect.Effect<
        z.infer<typeof runtimeCdnPurgeListSchema>,
        RuntimeDomainError,
        NodeState
    >
    readonly getCdnPurge: (
        call: RuntimeDomainCall,
        purgeId: string
    ) => Effect.Effect<
        z.infer<typeof runtimeCdnPurgeRequestSchema>,
        RuntimeDomainError,
        NodeState
    >
    readonly listSidecars: (
        call: RuntimeDomainCall
    ) => Effect.Effect<
        z.infer<typeof runtimeSidecarsListSchema>,
        RuntimeDomainError,
        NodeState
    >
    readonly createSidecar: (
        call: RuntimeDomainCall,
        input: RuntimeSidecarCreateInput
    ) => Effect.Effect<
        z.infer<typeof runtimeSidecarSchema>,
        RuntimeDomainError,
        NodeState
    >
    readonly getSidecar: (
        call: RuntimeDomainCall,
        sidecarId: string
    ) => Effect.Effect<
        z.infer<typeof runtimeSidecarSchema>,
        RuntimeDomainError,
        NodeState
    >
    readonly startSidecar: (
        call: RuntimeDomainCall,
        sidecarId: string,
        body?: Readonly<{ readonly envRefProofs?: Record<string, string> }>
    ) => Effect.Effect<
        z.infer<typeof runtimeSidecarSchema>,
        RuntimeDomainError,
        NodeState
    >
    readonly stopSidecar: (
        call: RuntimeDomainCall,
        sidecarId: string
    ) => Effect.Effect<
        z.infer<typeof runtimeSidecarSchema>,
        RuntimeDomainError,
        NodeState
    >
    readonly logsSidecar: (
        call: RuntimeDomainCall,
        sidecarId: string,
        query: RuntimeSidecarLogsQuery
    ) => Effect.Effect<
        z.infer<typeof runtimeSidecarLogsSchema>,
        RuntimeDomainError,
        NodeState
    >
    readonly removeSidecar: (
        call: RuntimeDomainCall,
        sidecarId: string
    ) => Effect.Effect<
        z.infer<typeof runtimeSidecarRemoveSchema>,
        RuntimeDomainError,
        NodeState
    >
}

const queryText = (value: unknown): string | undefined =>
    typeof value === 'string'
        ? value
        : typeof value === 'number' || typeof value === 'boolean'
          ? String(value)
          : undefined

function isRecord(value: unknown): value is Record<string, unknown> {
    return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function firstString(...values: readonly unknown[]): string | undefined {
    for (const value of values) {
        if (typeof value === 'string' && value !== '') return value
    }
    return undefined
}

function firstFiniteNumber(...values: readonly unknown[]): number | undefined {
    for (const value of values) {
        if (typeof value === 'number' && Number.isFinite(value) && value >= 0) {
            return value
        }
    }
    return undefined
}

function extractErrorMetadata(parsed: unknown): {
    readonly code: string | undefined
    readonly reason: string | undefined
    readonly retryAfterMs: number | undefined
} {
    const root = isRecord(parsed) ? parsed : undefined
    const error = isRecord(root?.error) ? root.error : undefined
    const data = isRecord(root?.data) ? root.data : undefined
    const details = isRecord(root?.details) ? root.details : undefined
    const dataDetails = isRecord(data?.details) ? data.details : undefined
    const errorDetails = isRecord(error?.details) ? error.details : undefined
    const errorData = isRecord(error?.data) ? error.data : undefined
    const errorDataDetails = isRecord(errorData?.details)
        ? errorData.details
        : undefined
    return {
        code: firstString(root?.code, error?.code, data?.code),
        reason: firstString(
            root?.reason,
            details?.reason,
            dataDetails?.reason,
            data?.reason,
            error?.reason,
            errorDetails?.reason,
            errorData?.reason,
            errorDataDetails?.reason
        ),
        retryAfterMs: firstFiniteNumber(
            root?.retryAfterMs,
            data?.retryAfterMs,
            details?.retryAfterMs,
            dataDetails?.retryAfterMs,
            error?.retryAfterMs,
            errorData?.retryAfterMs,
            errorDetails?.retryAfterMs,
            errorDataDetails?.retryAfterMs
        ),
    }
}

function extractErrorDetails(
    parsed: unknown
): Record<string, unknown> | undefined {
    const root = isRecord(parsed) ? parsed : undefined
    const error = isRecord(root?.error) ? root.error : undefined
    const data = isRecord(root?.data) ? root.data : undefined
    const details = isRecord(root?.details) ? root.details : undefined
    const dataDetails = isRecord(data?.details) ? data.details : undefined
    const errorDetails = isRecord(error?.details) ? error.details : undefined
    const errorData = isRecord(error?.data) ? error.data : undefined
    const errorDataDetails = isRecord(errorData?.details)
        ? errorData.details
        : undefined
    const merged = {
        ...(errorDetails ?? {}),
        ...(dataDetails ?? {}),
        ...(details ?? {}),
        ...(errorDataDetails ?? {}),
    }
    return Object.keys(merged).length > 0 ? merged : undefined
}

function mapDomainHttpFailure(
    target: RuntimeDomainTarget,
    status: number,
    parsed: unknown,
    headerRetryAfterMs?: number
): RuntimeDomainError {
    const {
        code,
        reason,
        retryAfterMs: bodyRetryAfterMs,
    } = extractErrorMetadata(parsed)
    const details = extractErrorDetails(parsed)
    const normalizedCode = code?.toUpperCase()
    const normalizedReason = reason?.toLowerCase() ?? ''
    const retryAfterMs = bodyRetryAfterMs ?? headerRetryAfterMs

    if (status === 404 || normalizedCode === 'NOT_FOUND') {
        return reason === undefined
            ? new RuntimeDomainNotFoundError(target)
            : new RuntimeDomainNotFoundError(target, reason)
    }
    if (status === 413 || normalizedCode === 'PAYLOAD_TOO_LARGE') {
        return new RuntimeDomainPayloadTooLargeError(
            target,
            reason === undefined || reason === '' ? 'payload_too_large' : reason
        )
    }
    if (
        (status === 412 || normalizedCode === 'FAILED_PRECONDITION') &&
        normalizedReason.includes('cursor_expired')
    ) {
        return new RuntimeDomainCursorExpiredError(target)
    }
    if (status === 412 || normalizedCode === 'FAILED_PRECONDITION') {
        return new RuntimeDomainPreconditionError(
            target,
            reason === undefined || reason === ''
                ? 'precondition_failed'
                : reason,
            details
        )
    }
    if (status === 504 || normalizedCode === 'DEADLINE_EXCEEDED') {
        return new RuntimeDomainDeadlineExceededError(
            target,
            reason === undefined || reason === '' ? 'deadline_exceeded' : reason
        )
    }
    if (
        (status === 400 || normalizedCode === 'INVALID_ARGUMENT') &&
        (normalizedReason.includes('invalid_cursor') ||
            normalizedReason.includes('cursor'))
    ) {
        return new RuntimeDomainInvalidCursorError(target)
    }
    if (status === 400 || normalizedCode === 'INVALID_ARGUMENT') {
        return new RuntimeDomainInvalidArgumentError(
            target,
            reason === undefined || reason === '' ? 'invalid_argument' : reason
        )
    }
    if (
        status === 403 &&
        normalizedCode === 'PERMISSION_DENIED' &&
        reason !== undefined &&
        reason.trim() !== ''
    ) {
        return new RuntimeDomainPermissionDeniedError(target, reason)
    }
    if (status === 409 || normalizedCode === 'CONFLICT') {
        return new RuntimeDomainConflictError(
            target,
            reason === undefined || reason === '' ? 'conflict' : reason,
            details
        )
    }
    if (status === 429 || normalizedCode === 'RESOURCE_EXHAUSTED') {
        return new RuntimeDomainResourceExhaustedError(
            target,
            reason === undefined || reason === ''
                ? 'resource_exhausted'
                : reason,
            retryAfterMs
        )
    }
    if (status === 401 || status === 403) {
        return new RuntimeDomainUnavailableError(
            target,
            'assertion_rejected',
            status
        )
    }
    if (status === 503 || normalizedCode === 'UNAVAILABLE') {
        return new RuntimeDomainUnavailableError(
            target,
            reason === undefined || reason === ''
                ? 'domain_unavailable'
                : reason,
            status,
            details
        )
    }
    return new RuntimeDomainUnavailableError(target, 'http_status', status)
}

function mapStreamErrorFrame(
    target: RuntimeDomainTarget,
    data: string
): RuntimeDomainError {
    let parsed: unknown = null
    if (data.trim() !== '') {
        try {
            parsed = JSON.parse(data)
        } catch {
            parsed = null
        }
    }
    const { code } = extractErrorMetadata(parsed)
    const normalizedCode = code?.toUpperCase()
    const status =
        normalizedCode === 'NOT_FOUND'
            ? 404
            : normalizedCode === 'FAILED_PRECONDITION'
              ? 412
              : normalizedCode === 'DEADLINE_EXCEEDED'
                ? 504
                : normalizedCode === 'INVALID_ARGUMENT'
                  ? 400
                  : normalizedCode === 'UNAUTHENTICATED' ||
                      normalizedCode === 'PERMISSION_DENIED'
                    ? 401
                    : normalizedCode === 'CONFLICT'
                      ? 409
                      : normalizedCode === 'RESOURCE_EXHAUSTED'
                        ? 429
                        : normalizedCode === 'UNAVAILABLE'
                          ? 503
                          : undefined
    if (status === undefined) {
        return new RuntimeDomainUnavailableError(target, 'stream_error')
    }
    return mapDomainHttpFailure(target, status, parsed)
}

type ByteReadResult =
    | { readonly done: false; readonly value: Uint8Array }
    | { readonly done: true; readonly value?: undefined }

type ByteReader = {
    read: () => Promise<ByteReadResult>
    cancel: () => Promise<void>
    releaseLock: () => void
}

async function readBoundedResponseText(
    response: Response,
    maxBytes: number = 64 * 1024
): Promise<string> {
    const body = response.body
    if (body === null) return ''
    const reader = body.getReader() as unknown as ByteReader
    const chunks: Uint8Array[] = []
    let total = 0
    let finished = false
    try {
        while (total < maxBytes) {
            const step = await reader.read()
            if (step.done) {
                finished = true
                break
            }
            const value = step.value
            if (value.byteLength === 0) continue
            const remaining = maxBytes - total
            if (value.byteLength > remaining) {
                chunks.push(value.slice(0, remaining))
                total += remaining
                finished = true
                try {
                    await reader.cancel()
                } catch {
                    // The body may already be closed.
                }
                break
            }
            chunks.push(value)
            total += value.byteLength
        }
    } catch {
        // Best effort: decode whatever prefix arrived.
    } finally {
        if (!finished) {
            try {
                await reader.cancel()
            } catch {
                // The body may already be closed.
            }
        }
        try {
            reader.releaseLock()
        } catch {
            // The reader was already released.
        }
    }
    const merged = new Uint8Array(total)
    let offset = 0
    for (const chunk of chunks) {
        merged.set(chunk, offset)
        offset += chunk.byteLength
    }
    return new TextDecoder().decode(merged)
}

async function* bodyChunks(
    body: ReadableStream<Uint8Array>
): AsyncGenerator<Uint8Array, void, undefined> {
    const reader = body.getReader() as unknown as ByteReader
    try {
        for (;;) {
            const step = await reader.read()
            if (step.done) return
            yield step.value
        }
    } finally {
        try {
            await reader.cancel()
        } catch {
            // The stream may be aborted or already closed.
        }
        try {
            reader.releaseLock()
        } catch {
            // The reader was already released.
        }
    }
}

function watchIterable<T>(
    target: RuntimeDomainTarget,
    body: ReadableStream<Uint8Array>,
    controller: AbortController,
    callSignal: AbortSignal | undefined,
    schema: JsonSchema<T>,
    requireId: boolean
): AsyncIterable<RuntimeDomainWatchChunk<T>> {
    async function* generate(): AsyncGenerator<
        RuntimeDomainWatchChunk<T>,
        void,
        undefined
    > {
        try {
            for await (const frame of parseDomainSseStream(bodyChunks(body))) {
                if (frame.event === 'close') return
                if (frame.event === 'error') {
                    throw mapStreamErrorFrame(target, frame.data)
                }
                if (frame.event !== 'message') continue
                if (
                    requireId &&
                    (frame.id === null || frame.id.trim() === '')
                ) {
                    throw new RuntimeDomainUnavailableError(
                        target,
                        'invalid_stream_frame'
                    )
                }
                let parsed: unknown
                try {
                    parsed = JSON.parse(frame.data)
                } catch {
                    throw new RuntimeDomainUnavailableError(
                        target,
                        'invalid_stream_frame'
                    )
                }
                const result = schema.safeParse(parsed)
                if (!result.success) {
                    throw new RuntimeDomainUnavailableError(
                        target,
                        'invalid_stream_frame'
                    )
                }
                yield { cursor: frame.id ?? '', event: result.data }
            }
        } catch (error) {
            if (
                error instanceof RuntimeDomainUnavailableError ||
                error instanceof RuntimeDomainNotFoundError ||
                error instanceof RuntimeDomainCursorExpiredError ||
                error instanceof RuntimeDomainInvalidCursorError ||
                error instanceof RuntimeDomainPreconditionError ||
                error instanceof RuntimeDomainInvalidArgumentError ||
                error instanceof RuntimeDomainDeadlineExceededError ||
                error instanceof RuntimeDomainPayloadTooLargeError ||
                error instanceof RuntimeDomainPermissionDeniedError ||
                error instanceof RuntimeDomainConflictError ||
                error instanceof RuntimeDomainResourceExhaustedError
            ) {
                throw error
            }
            throw new RuntimeDomainUnavailableError(
                target,
                callSignal?.aborted === true ? 'aborted' : 'network'
            )
        } finally {
            controller.abort()
            try {
                await body.cancel()
            } catch {
                // The stream was already closed or locked by its reader.
            }
        }
    }

    return {
        [Symbol.asyncIterator](): AsyncIterableIterator<
            RuntimeDomainWatchChunk<T>
        > {
            const iterator = generate()
            return {
                next: () => iterator.next(),
                return: async (value?: unknown) => {
                    controller.abort()
                    try {
                        return await iterator.return(value as undefined)
                    } catch (error) {
                        if (
                            error instanceof DOMException &&
                            error.name === 'AbortError'
                        ) {
                            return { done: true, value: undefined }
                        }
                        throw error
                    }
                },
                throw: async (error?: unknown) => {
                    controller.abort()
                    return iterator.throw(error)
                },
                [Symbol.asyncIterator]() {
                    return this
                },
            }
        },
    }
}

function chunkEvents<T>(
    chunks: AsyncIterable<RuntimeDomainWatchChunk<T>>
): AsyncIterable<T> {
    return {
        async *[Symbol.asyncIterator](): AsyncGenerator<T, void, undefined> {
            for await (const chunk of chunks) yield chunk.event
        },
    }
}

export class RuntimeDomainGatewayImpl implements RuntimeDomainGatewayShape {
    private readonly origins: Partial<Record<RuntimeDomainTarget, string>>
    private readonly fetchImpl: FetchLike
    private readonly timeoutMs: number
    private readonly now: () => number

    constructor(options: RuntimeDomainGatewayOptions = {}) {
        this.origins = options.origins ?? {}
        this.fetchImpl =
            options.fetchImpl ??
            ((input, init) => globalThis.fetch(input, init))
        const timeoutMs = options.timeoutMs ?? 5_000
        if (!Number.isFinite(timeoutMs) || timeoutMs <= 0) {
            throw new RangeError(
                'RuntimeDomainGateway: timeoutMs must be a positive finite number.'
            )
        }
        this.timeoutMs = timeoutMs
        this.now = options.now ?? (() => Date.now())
    }

    private originFor(target: RuntimeDomainTarget): string {
        const configured = this.origins[target]?.trim()
        const fromEnv =
            process.env[`DEPLOYER_APP_ORIGIN_${target.toUpperCase()}`]?.trim()
        const raw =
            configured !== undefined && configured !== ''
                ? configured
                : fromEnv !== undefined && fromEnv !== ''
                  ? fromEnv
                  : apiServiceUrl(target)
        return raw.replace(/\/+$/u, '')
    }

    mintAssertion(
        call: RuntimeDomainCall,
        target: RuntimeDomainTarget,
        scopes: readonly RuntimeScope[]
    ): ReturnType<RuntimeDomainGatewayShape['mintAssertion']> {
        return Effect.gen({ self: this }, function* () {
            const nodeState = yield* NodeState
            const state = yield* (nodeState as unknown as NodeStateLike)
                .state()
                .pipe(
                    Effect.mapError(
                        () =>
                            new RuntimeDomainUnavailableError(
                                target,
                                'node_state_unavailable'
                            )
                    )
                )
            const secret = state.config?.platformSecret
            if (typeof secret !== 'string' || secret.trim() === '') {
                return yield* Effect.fail(
                    new RuntimeDomainUnavailableError(
                        target,
                        'missing_platform_secret'
                    )
                )
            }
            const workload = call.workload
            const organizationId = workload.organizationId
            const environmentId = workload.environmentId
            if (
                typeof organizationId !== 'string' ||
                organizationId.trim() === '' ||
                typeof environmentId !== 'string' ||
                environmentId.trim() === ''
            ) {
                return yield* Effect.fail(
                    new RuntimeDomainUnavailableError(
                        target,
                        'missing_workload_identity'
                    )
                )
            }
            let assertion: string
            try {
                assertion = signWorkloadAssertion(
                    secret,
                    {
                        aud: target,
                        sub: workload.workloadId,
                        serviceId: workload.serviceId,
                        deploymentId: workload.deploymentId,
                        projectId: workload.projectId,
                        organizationId,
                        environment: workload.environment,
                        environmentId,
                        node: workload.node,
                        scopes: [...scopes],
                        jti: randomUUID(),
                        requestId: call.requestId,
                        traceparent: call.traceparent ?? null,
                    },
                    Math.floor(this.now() / 1000)
                )
            } catch {
                return yield* Effect.fail(
                    new RuntimeDomainUnavailableError(
                        target,
                        'assertion_signing_failed'
                    )
                )
            }
            return assertion
        })
    }

    private fetchError(
        target: RuntimeDomainTarget,
        call: RuntimeDomainCall,
        timeoutSignal: AbortSignal | undefined,
        error: unknown
    ): RuntimeDomainUnavailableError {
        if (call.signal?.aborted === true) {
            return new RuntimeDomainUnavailableError(target, 'aborted')
        }
        if (timeoutSignal?.aborted === true) {
            return new RuntimeDomainUnavailableError(target, 'timeout')
        }
        const name =
            typeof error === 'object' &&
            error !== null &&
            'name' in error &&
            typeof error.name === 'string'
                ? error.name
                : ''
        if (name === 'TimeoutError' || name === 'AbortError') {
            return new RuntimeDomainUnavailableError(target, 'timeout')
        }
        return new RuntimeDomainUnavailableError(target, 'network')
    }

    private async httpError(
        target: RuntimeDomainTarget,
        response: Response
    ): Promise<RuntimeDomainError> {
        let parsed: unknown = null
        try {
            const text = await readBoundedResponseText(response)
            if (text.trim() !== '') {
                try {
                    parsed = JSON.parse(text)
                } catch {
                    parsed = null
                }
            }
        } catch {
            parsed = null
        }
        let headerRetryAfterMs: number | undefined
        const retryAfter = response.headers.get('retry-after')?.trim()
        if (retryAfter !== undefined && retryAfter !== '') {
            const seconds = Number(retryAfter)
            if (Number.isFinite(seconds) && seconds >= 0) {
                headerRetryAfterMs = Math.round(seconds * 1000)
            } else {
                const at = Date.parse(retryAfter)
                if (!Number.isNaN(at)) {
                    headerRetryAfterMs = Math.max(0, at - this.now())
                }
            }
        }
        return mapDomainHttpFailure(
            target,
            response.status,
            parsed,
            headerRetryAfterMs
        )
    }

    private requestJson<T>(
        target: RuntimeDomainTarget,
        call: RuntimeDomainCall,
        options: {
            readonly path: string
            readonly method?: 'GET' | 'POST' | 'DELETE'
            readonly scopes: readonly RuntimeScope[]
            readonly schema: JsonSchema<T>
            readonly body?: unknown
            readonly query?: Readonly<
                Record<string, string | number | boolean | undefined>
            >
            readonly subjectHeader?: boolean
            readonly timeoutMs?: number
        }
    ): Effect.Effect<T, RuntimeDomainError, NodeState> {
        return Effect.gen({ self: this }, function* () {
            const assertion = yield* this.mintAssertion(
                call,
                target,
                options.scopes
            )
            const method = options.method ?? 'GET'
            const headers: Record<string, string> = {
                accept: 'application/json',
                [WORKLOAD_ASSERTION_HEADER]: assertion,
                'x-request-id': call.requestId,
            }
            if (
                typeof call.traceparent === 'string' &&
                call.traceparent.trim() !== ''
            ) {
                headers.traceparent = call.traceparent
            }
            if (
                options.subjectHeader === true &&
                typeof call.subjectId === 'string' &&
                call.subjectId.trim() !== ''
            ) {
                headers[RUNTIME_SUBJECT_HEADER] = call.subjectId
            }
            if (
                typeof call.idempotencyKey === 'string' &&
                call.idempotencyKey.length > 0
            ) {
                headers['idempotency-key'] = call.idempotencyKey
            }
            let bodyText: string | undefined
            if (method === 'POST' && options.body !== undefined) {
                headers['content-type'] = 'application/json'
                try {
                    const serialized: unknown = JSON.stringify(options.body)
                    bodyText =
                        typeof serialized === 'string' ? serialized : undefined
                } catch {
                    return yield* Effect.fail(
                        new RuntimeDomainUnavailableError(
                            target,
                            'invalid_request'
                        )
                    )
                }
                if (bodyText === undefined) {
                    return yield* Effect.fail(
                        new RuntimeDomainUnavailableError(
                            target,
                            'invalid_request'
                        )
                    )
                }
            }

            const timeoutSignal = AbortSignal.timeout(
                options.timeoutMs ?? this.timeoutMs
            )
            const signal =
                call.signal === undefined
                    ? timeoutSignal
                    : AbortSignal.any([call.signal, timeoutSignal])
            const search = new URLSearchParams()
            for (const [key, value] of Object.entries(options.query ?? {})) {
                if (value === undefined) continue
                search.set(key, String(value))
            }
            const encodedQuery = search.toString()
            const url = `${this.originFor(target)}${options.path}${encodedQuery === '' ? '' : `?${encodedQuery}`}`
            const response = yield* Effect.tryPromise({
                try: async () =>
                    this.fetchImpl(url, {
                        method,
                        headers,
                        ...(bodyText === undefined ? {} : { body: bodyText }),
                        signal,
                        redirect: 'error',
                    }),
                catch: (error) =>
                    this.fetchError(target, call, timeoutSignal, error),
            })
            if (!response.ok) {
                const failure = yield* Effect.promise(() =>
                    this.httpError(target, response)
                )
                return yield* Effect.fail(failure)
            }
            const text = yield* Effect.tryPromise({
                try: async (signal) => {
                    signal.throwIfAborted()
                    const result = await response.text()
                    signal.throwIfAborted()
                    return result
                },
                catch: (error) =>
                    this.fetchError(target, call, timeoutSignal, error),
            })
            let parsed: unknown
            try {
                parsed = JSON.parse(text)
            } catch {
                return yield* Effect.fail(
                    new RuntimeDomainUnavailableError(
                        target,
                        'invalid_response'
                    )
                )
            }
            const result = options.schema.safeParse(parsed)
            if (!result.success) {
                return yield* Effect.fail(
                    new RuntimeDomainUnavailableError(
                        target,
                        'invalid_response'
                    )
                )
            }
            return result.data
        })
    }

    requestDomainJson<T>(
        call: RuntimeDomainCall,
        target: RuntimeDomainTarget,
        options: {
            readonly path: string
            readonly method?: 'GET' | 'POST' | 'DELETE'
            readonly scopes: readonly RuntimeScope[]
            readonly schema: JsonSchema<T>
            readonly body?: unknown
            readonly query?: Readonly<
                Record<string, string | number | boolean | undefined>
            >
            readonly subjectHeader?: boolean
            readonly timeoutMs?: number
        }
    ): Effect.Effect<T, RuntimeDomainError, NodeState> {
        return this.requestJson(target, call, options)
    }

    getContext(
        target: RuntimeDomainTarget,
        call: RuntimeDomainCall
    ): ReturnType<RuntimeDomainGatewayShape['getContext']> {
        return this.requestJson(target, call, {
            path: '/app/v1/context',
            scopes: [],
            schema: domainAppContextSchema,
        })
    }

    getDeployment(
        call: RuntimeDomainCall
    ): ReturnType<RuntimeDomainGatewayShape['getDeployment']> {
        return this.requestJson('runtime', call, {
            path: '/app/v1/runtime/deployment',
            scopes: ['identity'],
            schema: domainAppDeploymentSchema,
        })
    }

    getConfig(
        call: RuntimeDomainCall
    ): ReturnType<RuntimeDomainGatewayShape['getConfig']> {
        return this.requestJson('runtime', call, {
            path: '/app/v1/runtime/config',
            scopes: ['config.read'],
            schema: domainAppConfigSchema,
        })
    }

    getFlags(
        call: RuntimeDomainCall
    ): ReturnType<RuntimeDomainGatewayShape['getFlags']> {
        return this.requestJson('runtime', call, {
            path: '/app/v1/runtime/flags',
            scopes: ['flags.read'],
            schema: domainAppFlagsSnapshotSchema,
            subjectHeader: true,
        })
    }

    evaluateFlag(
        call: RuntimeDomainCall,
        input: RuntimeFlagEvaluateInput
    ): ReturnType<RuntimeDomainGatewayShape['evaluateFlag']> {
        return this.requestJson('runtime', call, {
            path: '/app/v1/runtime/flags/evaluate',
            method: 'POST',
            scopes: ['flags.read'],
            schema: domainAppFlagEvaluationSchema,
            body: input,
            subjectHeader: true,
        })
    }

    configHistory(
        call: RuntimeDomainCall,
        query: RuntimeDomainConfigHistoryQuery
    ): ReturnType<RuntimeDomainGatewayShape['configHistory']> {
        return this.requestJson('runtime', call, {
            path: '/app/v1/runtime/config/history',
            scopes: ['config.read'],
            schema: runtimeConfigHistoryPageSchema,
            query: { after: query.after, limit: query.limit },
        })
    }

    configWatchPoll(
        call: RuntimeDomainCall,
        query: RuntimeDomainConfigWatchPollQuery
    ): ReturnType<RuntimeDomainGatewayShape['configWatchPoll']> {
        return this.requestJson('runtime', call, {
            path: '/app/v1/runtime/config/watch/poll',
            scopes: ['config.read'],
            schema: runtimeConfigWatchPollResponseSchema,
            query: {
                after: query.after,
                waitMs: query.waitMs,
                ifNoneMatch: query.ifNoneMatch,
                ifModifiedSince: query.ifModifiedSince,
            },
            timeoutMs: Math.max(this.timeoutMs, (query.waitMs ?? 0) + 1_000),
        })
    }

    flagsHistory(
        call: RuntimeDomainCall,
        query: RuntimeDomainFlagsHistoryQuery
    ): ReturnType<RuntimeDomainGatewayShape['flagsHistory']> {
        return this.requestJson('runtime', call, {
            path: '/app/v1/runtime/flags/history',
            scopes: ['flags.read'],
            schema: runtimeFlagHistoryPageSchema,
            query: {
                after: query.after,
                limit: query.limit,
                subjectId: query.subjectId,
            },
            subjectHeader: true,
        })
    }

    flagsWatchPoll(
        call: RuntimeDomainCall,
        query: RuntimeDomainFlagsWatchPollQuery
    ): ReturnType<RuntimeDomainGatewayShape['flagsWatchPoll']> {
        return this.requestJson('runtime', call, {
            path: '/app/v1/runtime/flags/watch/poll',
            scopes: ['flags.read'],
            schema: runtimeFlagWatchPollResponseSchema,
            query: {
                after: query.after,
                waitMs: query.waitMs,
                subjectId: query.subjectId,
                ifNoneMatch: query.ifNoneMatch,
                ifModifiedSince: query.ifModifiedSince,
            },
            subjectHeader: true,
            timeoutMs: Math.max(this.timeoutMs, (query.waitMs ?? 0) + 1_000),
        })
    }

    flagsEvaluateBatch(
        call: RuntimeDomainCall,
        input: RuntimeFlagEvaluateBatchInput
    ): ReturnType<RuntimeDomainGatewayShape['flagsEvaluateBatch']> {
        return this.requestJson('runtime', call, {
            path: '/app/v1/runtime/flags/evaluate-batch',
            method: 'POST',
            scopes: ['flags.read'],
            schema: runtimeFlagEvaluateBatchOutputSchema,
            body: input,
            subjectHeader: true,
        })
    }

    getPolicy(
        call: RuntimeDomainCall
    ): ReturnType<RuntimeDomainGatewayShape['getPolicy']> {
        return this.requestJson('runtime', call, {
            path: '/app/v1/runtime/policy',
            scopes: [],
            schema: domainAppPolicySchema,
        })
    }

    getProjectEnvironment(
        call: RuntimeDomainCall
    ): ReturnType<RuntimeDomainGatewayShape['getProjectEnvironment']> {
        return this.requestJson('project', call, {
            path: '/app/v1/project/environment',
            scopes: ['identity'],
            schema: domainAppEnvironmentSchema,
        })
    }

    getFleetNode(
        call: RuntimeDomainCall
    ): ReturnType<RuntimeDomainGatewayShape['getFleetNode']> {
        return this.requestJson('fleet', call, {
            path: '/app/v1/fleet/node',
            scopes: ['identity'],
            schema: domainAppNodeSchema,
        })
    }

    getHealthService(
        call: RuntimeDomainCall
    ): ReturnType<RuntimeDomainGatewayShape['getHealthService']> {
        return this.requestJson('health', call, {
            path: '/app/v1/health/service',
            scopes: ['identity'],
            schema: domainAppHealthSchema,
        })
    }

    getIdentityOrganization(
        call: RuntimeDomainCall
    ): ReturnType<RuntimeDomainGatewayShape['getIdentityOrganization']> {
        return this.requestJson('identity', call, {
            path: '/app/v1/identity/organization',
            scopes: ['identity'],
            schema: domainAppOrganizationSchema,
        })
    }

    emitLogs(
        call: RuntimeDomainCall,
        input: RuntimeLogEmitInput
    ): ReturnType<RuntimeDomainGatewayShape['emitLogs']> {
        return this.requestJson('runtime', call, {
            path: '/app/v1/runtime/logs/emit',
            method: 'POST',
            scopes: ['logs.write'],
            schema: runtimeLogEmitResultSchema,
            body: input,
        })
    }

    getLogsHistory(
        call: RuntimeDomainCall,
        query: RuntimeLogHistoryQuery
    ): ReturnType<RuntimeDomainGatewayShape['getLogsHistory']> {
        return this.requestJson('runtime', call, {
            path: '/app/v1/runtime/logs/history',
            scopes: ['logs.read'],
            schema: runtimeLogHistoryPageSchema,
            query: {
                cursor: query.cursor,
                limit: query.limit,
                since: query.since?.toISOString(),
                until: query.until?.toISOString(),
                level: query.level,
                stream: query.stream,
                text: query.text,
                fields: query.fields,
            },
        })
    }

    getMetricsCatalog(
        call: RuntimeDomainCall
    ): ReturnType<RuntimeDomainGatewayShape['getMetricsCatalog']> {
        return this.requestJson('runtime', call, {
            path: '/app/v1/runtime/metrics',
            scopes: ['metrics.read'],
            schema: runtimeMetricsCatalogSchema,
        })
    }

    getMetricsSeries(
        call: RuntimeDomainCall,
        query: RuntimeMetricsSeriesQuery
    ): ReturnType<RuntimeDomainGatewayShape['getMetricsSeries']> {
        return this.requestJson('runtime', call, {
            path: '/app/v1/runtime/metrics/series',
            scopes: ['metrics.read'],
            schema: runtimeMetricsSeriesSchema,
            query: {
                metric: query.metric,
                range: query.range,
                stepSeconds: query.stepSeconds,
                from: query.from?.toISOString(),
                to: query.to?.toISOString(),
                labels: query.labels,
            },
        })
    }

    getMetricsScrape(
        call: RuntimeDomainCall
    ): ReturnType<RuntimeDomainGatewayShape['getMetricsScrape']> {
        return this.requestJson('runtime', call, {
            path: '/app/v1/runtime/metrics/scrape',
            scopes: ['metrics.read'],
            schema: runtimeMetricsScrapeSchema,
        })
    }

    emitMetric(
        call: RuntimeDomainCall,
        input: RuntimeMetricEmitInput
    ): ReturnType<RuntimeDomainGatewayShape['emitMetric']> {
        return this.requestJson('runtime', call, {
            path: '/app/v1/runtime/metrics/emit',
            method: 'POST',
            scopes: ['metrics.write'],
            schema: runtimeMetricEmitResultSchema,
            body: input,
        })
    }

    streamMetrics(
        call: RuntimeDomainCall,
        query: RuntimeMetricStreamQuery
    ): ReturnType<RuntimeDomainGatewayShape['streamMetrics']> {
        return Effect.map(
            this.watchStream('runtime', call, {
                path: '/app/v1/runtime/metrics/stream',
                scopes: ['metrics.read'],
                schema: runtimeMetricStreamEventSchema,
                requireId: false,
                query: {
                    metric: query.metric,
                    labels: query.labels,
                    after: query.after,
                    tail: query.tail,
                    follow: query.follow,
                    mode: query.mode,
                    bucketSeconds: query.bucketSeconds,
                    since:
                        query.since instanceof Date
                            ? query.since.toISOString()
                            : query.since,
                    until:
                        query.until instanceof Date
                            ? query.until.toISOString()
                            : query.until,
                },
            }),
            (chunks) => chunkEvents(chunks)
        )
    }

    getMetricScrapeConfig(
        call: RuntimeDomainCall
    ): ReturnType<RuntimeDomainGatewayShape['getMetricScrapeConfig']> {
        return this.requestJson('runtime', call, {
            path: '/app/v1/runtime/metrics/scrape-config',
            scopes: ['metrics.read'],
            schema: runtimeMetricScrapeConfigSchema,
        })
    }

    setMetricScrapeConfig(
        call: RuntimeDomainCall,
        input: RuntimeMetricScrapeConfigSetInput
    ): ReturnType<RuntimeDomainGatewayShape['setMetricScrapeConfig']> {
        return this.requestJson('runtime', call, {
            path: '/app/v1/runtime/metrics/scrape-config',
            method: 'POST',
            scopes: ['metrics.write'],
            schema: runtimeMetricScrapeConfigSchema,
            body: input,
        })
    }

    deleteMetricScrapeConfig(
        call: RuntimeDomainCall
    ): ReturnType<RuntimeDomainGatewayShape['deleteMetricScrapeConfig']> {
        return this.requestJson('runtime', call, {
            path: '/app/v1/runtime/metrics/scrape-config',
            method: 'DELETE',
            scopes: ['metrics.write'],
            schema: runtimeMetricScrapeConfigDeleteResultSchema,
        })
    }

    recordUsage(
        call: RuntimeDomainCall,
        input: RuntimeUsageRecordInput
    ): ReturnType<RuntimeDomainGatewayShape['recordUsage']> {
        return this.requestJson('runtime', call, {
            path: '/app/v1/runtime/usage/record',
            method: 'POST',
            scopes: ['usage.read'],
            schema: runtimeUsageRecordResultSchema,
            body: input,
        })
    }

    getUsage(
        call: RuntimeDomainCall,
        query: RuntimeUsageQuery
    ): ReturnType<RuntimeDomainGatewayShape['getUsage']> {
        return this.requestJson('runtime', call, {
            path: '/app/v1/runtime/usage',
            scopes: ['usage.read'],
            schema: runtimeUsageReadSchema,
            query: { range: query.range },
        })
    }

    getHealthHistory(
        call: RuntimeDomainCall,
        query: RuntimeHealthHistoryQuery
    ): ReturnType<RuntimeDomainGatewayShape['getHealthHistory']> {
        return this.requestJson('health', call, {
            path: '/app/v1/health/history',
            scopes: ['health.read'],
            schema: runtimeHealthHistoryPageSchema,
            query: { limit: query.limit, cursor: query.cursor },
        })
    }

    reportHealth(
        call: RuntimeDomainCall,
        input: RuntimeHealthReportInput
    ): ReturnType<RuntimeDomainGatewayShape['reportHealth']> {
        return this.requestJson('health', call, {
            path: '/app/v1/health/report',
            method: 'POST',
            scopes: ['health.report'],
            schema: runtimeHealthReportSchema,
            body: input,
        })
    }

    getStorageVolumes(
        call: RuntimeDomainCall
    ): ReturnType<RuntimeDomainGatewayShape['getStorageVolumes']> {
        return this.requestJson('runtime', call, {
            path: '/app/v1/runtime/storage/volumes',
            scopes: ['storage.read'],
            schema: runtimeStorageVolumesSchema,
        })
    }

    presignStorageGet(
        call: RuntimeDomainCall,
        input: RuntimeStoragePresignInput
    ): ReturnType<RuntimeDomainGatewayShape['presignStorageGet']> {
        return this.requestJson('runtime', call, {
            path: '/app/v1/runtime/storage/presign/get',
            method: 'POST',
            scopes: ['storage.read'],
            schema: runtimeStoragePresignSchema,
            body: input,
        })
    }

    presignStoragePut(
        call: RuntimeDomainCall,
        input: RuntimeStoragePresignInput
    ): ReturnType<RuntimeDomainGatewayShape['presignStoragePut']> {
        return this.requestJson('runtime', call, {
            path: '/app/v1/runtime/storage/presign/put',
            method: 'POST',
            scopes: ['storage.write'],
            schema: runtimeStoragePresignSchema,
            body: input,
        })
    }

    redeemStorageCredential(
        call: RuntimeDomainCall,
        input: RuntimeStorageCredentialRedeemInput
    ): ReturnType<RuntimeDomainGatewayShape['redeemStorageCredential']> {
        return this.requestJson('runtime', call, {
            path: '/app/v1/runtime/storage/credentials/redeem',
            method: 'POST',
            scopes: ['storage.write'],
            schema: runtimeStorageCredentialRedeemSchema,
            body: input,
        })
    }

    getDatabases(
        call: RuntimeDomainCall
    ): ReturnType<RuntimeDomainGatewayShape['getDatabases']> {
        return this.requestJson('runtime', call, {
            path: '/app/v1/runtime/databases',
            scopes: ['database.read'],
            schema: runtimeDatabasesListSchema,
        })
    }

    getDatabaseConnectionHelper(
        call: RuntimeDomainCall,
        query: RuntimeDatabaseConnectionHelperQuery
    ): ReturnType<RuntimeDomainGatewayShape['getDatabaseConnectionHelper']> {
        return this.requestJson('runtime', call, {
            path: '/app/v1/runtime/databases/connection-helper',
            scopes: ['database.read'],
            schema: runtimeDatabaseConnectionHelperSchema,
            query: { databaseId: query.databaseId },
        })
    }

    rotateDatabaseCredentials(
        call: RuntimeDomainCall,
        input: RuntimeDatabaseRotateInput
    ): ReturnType<RuntimeDomainGatewayShape['rotateDatabaseCredentials']> {
        return this.requestJson('runtime', call, {
            path: '/app/v1/runtime/databases/rotate-credentials',
            method: 'POST',
            scopes: ['database.write'],
            schema: runtimeDatabaseRotateSchema,
            body: input,
        })
    }

    listDatabaseBranches(
        call: RuntimeDomainCall,
        query: RuntimeDatabaseBranchesListQuery
    ): ReturnType<RuntimeDomainGatewayShape['listDatabaseBranches']> {
        return this.requestJson('runtime', call, {
            path: '/app/v1/runtime/databases/branches',
            scopes: ['database.read'],
            schema: runtimeDatabaseBranchesListSchema,
            query: {
                sourceDatabaseId: query.sourceDatabaseId,
                status: query.status,
                limit: query.limit,
            },
        })
    }

    createDatabaseBranch(
        call: RuntimeDomainCall,
        input: RuntimeDatabaseBranchCreateInput
    ): ReturnType<RuntimeDomainGatewayShape['createDatabaseBranch']> {
        return this.requestJson('runtime', call, {
            path: '/app/v1/runtime/databases/branches',
            method: 'POST',
            scopes: ['database.write'],
            schema: runtimeDatabaseBranchSchema,
            body: input,
        })
    }

    deleteDatabaseBranch(
        call: RuntimeDomainCall,
        branchId: string
    ): ReturnType<RuntimeDomainGatewayShape['deleteDatabaseBranch']> {
        return this.requestJson('runtime', call, {
            path: `/app/v1/runtime/databases/branches/${encodeURIComponent(branchId)}`,
            method: 'DELETE',
            scopes: ['database.write'],
            schema: runtimeDatabaseBranchDeleteSchema,
        })
    }

    getSecrets(
        call: RuntimeDomainCall,
        query: RuntimeSecretsListQuery
    ): ReturnType<RuntimeDomainGatewayShape['getSecrets']> {
        return this.requestJson('runtime', call, {
            path: '/app/v1/runtime/secrets',
            scopes: ['secrets.metadata'],
            schema: runtimeSecretsListSchema,
            query: { includeValues: query.includeValues },
        })
    }

    readSecret(
        call: RuntimeDomainCall,
        input: RuntimeSecretReadInput
    ): ReturnType<RuntimeDomainGatewayShape['readSecret']> {
        return this.requestJson('runtime', call, {
            path: '/app/v1/runtime/secrets/read',
            method: 'POST',
            scopes: ['secrets.read'],
            schema: runtimeSecretReadSchema,
            body: input,
        })
    }

    rotateSecret(
        call: RuntimeDomainCall,
        input: RuntimeSecretRotateInput
    ): ReturnType<RuntimeDomainGatewayShape['rotateSecret']> {
        return this.requestJson('runtime', call, {
            path: '/app/v1/runtime/secrets/rotate',
            method: 'POST',
            scopes: ['secrets.rotate'],
            schema: runtimeSecretRotateSchema,
            body: input,
        })
    }

    private watchStream<T>(
        target: RuntimeDomainTarget,
        call: RuntimeDomainCall,
        options: {
            readonly path: string
            readonly scopes: readonly RuntimeScope[]
            readonly schema: JsonSchema<T>
            readonly after?: string
            readonly query?: Readonly<
                Record<string, string | number | boolean | undefined>
            >
            readonly subjectHeader?: boolean
            readonly requireId?: boolean
        }
    ): Effect.Effect<
        AsyncIterable<RuntimeDomainWatchChunk<T>>,
        RuntimeDomainError,
        NodeState
    > {
        return Effect.gen({ self: this }, function* () {
            const assertion = yield* this.mintAssertion(
                call,
                target,
                options.scopes
            )
            const search = new URLSearchParams()
            for (const [key, value] of Object.entries(options.query ?? {})) {
                if (value === undefined) continue
                search.set(key, String(value))
            }
            if (options.after !== undefined && options.after !== '') {
                search.set('after', options.after)
            }
            const encodedQuery = search.toString()
            const url = `${this.originFor(target)}${options.path}${encodedQuery === '' ? '' : `?${encodedQuery}`}`
            const headers: Record<string, string> = {
                accept: 'text/event-stream',
                [WORKLOAD_ASSERTION_HEADER]: assertion,
                'x-request-id': call.requestId,
            }
            if (
                typeof call.traceparent === 'string' &&
                call.traceparent.trim() !== ''
            ) {
                headers.traceparent = call.traceparent
            }
            if (
                options.subjectHeader === true &&
                typeof call.subjectId === 'string' &&
                call.subjectId.trim() !== ''
            ) {
                headers[RUNTIME_SUBJECT_HEADER] = call.subjectId
            }
            const controller = new AbortController()
            const signal =
                call.signal === undefined
                    ? controller.signal
                    : AbortSignal.any([controller.signal, call.signal])
            const response = yield* Effect.tryPromise({
                try: async () =>
                    this.fetchImpl(url, {
                        method: 'GET',
                        headers,
                        signal,
                        redirect: 'error',
                    }),
                catch: (error) =>
                    this.fetchError(target, call, undefined, error),
            })
            if (!response.ok) {
                const failure = yield* Effect.promise(() =>
                    this.httpError(target, response)
                )
                controller.abort()
                return yield* Effect.fail(failure)
            }
            if (response.body === null) {
                controller.abort()
                return yield* Effect.fail(
                    new RuntimeDomainUnavailableError(
                        target,
                        'invalid_response'
                    )
                )
            }
            return watchIterable(
                target,
                response.body,
                controller,
                call.signal,
                options.schema,
                options.requireId ?? true
            )
        })
    }

    watchConfig(
        call: RuntimeDomainCall,
        after?: string
    ): ReturnType<RuntimeDomainGatewayShape['watchConfig']> {
        return this.watchStream('runtime', call, {
            path: '/app/v1/runtime/config/watch',
            scopes: ['config.read'],
            schema: runtimeConfigWatchEventSchema,
            ...(after === undefined ? {} : { after }),
        })
    }

    watchFlags(
        call: RuntimeDomainCall,
        after?: string
    ): ReturnType<RuntimeDomainGatewayShape['watchFlags']> {
        return this.watchStream('runtime', call, {
            path: '/app/v1/runtime/flags/watch',
            scopes: ['flags.read'],
            schema: runtimeFlagWatchEventSchema,
            subjectHeader: true,
            ...(after === undefined ? {} : { after }),
        })
    }

    listProcesses(
        call: RuntimeDomainCall
    ): ReturnType<RuntimeDomainGatewayShape['listProcesses']> {
        return this.requestJson('runtime', call, {
            path: '/app/v1/runtime/processes',
            scopes: ['processes.read'],
            schema: runtimeProcessListSchema,
        })
    }

    getProcess(
        call: RuntimeDomainCall,
        processId: string
    ): ReturnType<RuntimeDomainGatewayShape['getProcess']> {
        return this.requestJson('runtime', call, {
            path: `/app/v1/runtime/processes/${encodeURIComponent(processId)}`,
            scopes: ['processes.read'],
            schema: runtimeProcessSchema,
        })
    }

    createProcess(
        call: RuntimeDomainCall,
        input: RuntimeProcessCreateInput
    ): ReturnType<RuntimeDomainGatewayShape['createProcess']> {
        return this.requestJson('runtime', call, {
            path: '/app/v1/runtime/processes',
            method: 'POST',
            scopes: ['processes.write'],
            schema: runtimeProcessSchema,
            body: input,
        })
    }

    stopProcess(
        call: RuntimeDomainCall,
        processId: string
    ): ReturnType<RuntimeDomainGatewayShape['stopProcess']> {
        return this.requestJson('runtime', call, {
            path: `/app/v1/runtime/processes/${encodeURIComponent(processId)}/stop`,
            method: 'POST',
            scopes: ['processes.write'],
            schema: runtimeProcessSchema,
        })
    }

    restartProcess(
        call: RuntimeDomainCall,
        processId: string
    ): ReturnType<RuntimeDomainGatewayShape['restartProcess']> {
        return this.requestJson('runtime', call, {
            path: `/app/v1/runtime/processes/${encodeURIComponent(processId)}/restart`,
            method: 'POST',
            scopes: ['processes.write'],
            schema: runtimeProcessSchema,
        })
    }

    getProcessPolicy(
        call: RuntimeDomainCall
    ): ReturnType<RuntimeDomainGatewayShape['getProcessPolicy']> {
        return this.requestJson('runtime', call, {
            path: '/app/v1/runtime/processes/policy',
            scopes: ['processes.read'],
            schema: runtimeProcessPolicySchema,
        })
    }

    updateProcessPolicy(
        call: RuntimeDomainCall,
        input: RuntimeProcessPolicyUpdateInput
    ): ReturnType<RuntimeDomainGatewayShape['updateProcessPolicy']> {
        return this.requestJson('runtime', call, {
            path: '/app/v1/runtime/processes/policy',
            method: 'POST',
            scopes: ['processes.write'],
            schema: runtimeProcessPolicySchema,
            body: input,
        })
    }

    startProcess(
        call: RuntimeDomainCall,
        processId: string
    ): ReturnType<RuntimeDomainGatewayShape['startProcess']> {
        return this.requestJson('runtime', call, {
            path: `/app/v1/runtime/processes/${encodeURIComponent(processId)}/start`,
            method: 'POST',
            scopes: ['processes.write'],
            schema: runtimeProcessSchema,
        })
    }

    signalProcess(
        call: RuntimeDomainCall,
        processId: string,
        input: RuntimeProcessSignal
    ): ReturnType<RuntimeDomainGatewayShape['signalProcess']> {
        return this.requestJson('runtime', call, {
            path: `/app/v1/runtime/processes/${encodeURIComponent(processId)}/signal`,
            method: 'POST',
            scopes: ['processes.write'],
            schema: runtimeProcessSchema,
            body: input,
        })
    }

    execProcess(
        call: RuntimeDomainCall,
        input: RuntimeProcessExecInput
    ): ReturnType<RuntimeDomainGatewayShape['execProcess']> {
        return this.requestJson('runtime', call, {
            path: '/app/v1/runtime/processes/exec',
            method: 'POST',
            scopes: ['processes.exec'],
            schema: runtimeProcessExecSchema,
            body: input,
        })
    }

    runProcessTask(
        call: RuntimeDomainCall,
        input: RuntimeProcessTaskInput
    ): ReturnType<RuntimeDomainGatewayShape['runProcessTask']> {
        return this.requestJson('runtime', call, {
            path: '/app/v1/runtime/processes/tasks',
            method: 'POST',
            scopes: ['processes.write'],
            schema: runtimeProcessTaskSchema,
            body: input,
        })
    }

    getProcessTask(
        call: RuntimeDomainCall,
        taskId: string
    ): ReturnType<RuntimeDomainGatewayShape['getProcessTask']> {
        return this.requestJson('runtime', call, {
            path: `/app/v1/runtime/processes/tasks/${encodeURIComponent(taskId)}`,
            scopes: ['processes.read'],
            schema: runtimeProcessTaskSchema,
        })
    }

    watchProcessLogs(
        call: RuntimeDomainCall,
        processId: string,
        query: RuntimeProcessLogsQuery
    ): ReturnType<RuntimeDomainGatewayShape['watchProcessLogs']> {
        return this.watchStream('runtime', call, {
            path: `/app/v1/runtime/processes/${encodeURIComponent(processId)}/logs`,
            scopes: ['processes.read'],
            schema: runtimeProcessLogLineSchema,
            query: { tail: query.tail, limit: query.limit },
            ...(query.after === undefined ? {} : { after: query.after }),
        })
    }

    listJobs(
        call: RuntimeDomainCall,
        query: RuntimeJobsListQuery
    ): ReturnType<RuntimeDomainGatewayShape['listJobs']> {
        return this.requestJson('runtime', call, {
            path: '/app/v1/runtime/jobs',
            scopes: ['jobs.read'],
            schema: runtimeJobsListSchema,
            query: {
                status: query.status,
                limit: query.limit,
                cursor: query.cursor,
            },
        })
    }

    getJob(
        call: RuntimeDomainCall,
        jobId: string
    ): ReturnType<RuntimeDomainGatewayShape['getJob']> {
        return this.requestJson('runtime', call, {
            path: `/app/v1/runtime/jobs/${encodeURIComponent(jobId)}`,
            scopes: ['jobs.read'],
            schema: runtimeJobSchema,
        })
    }

    createJob(
        call: RuntimeDomainCall,
        input: RuntimeJobEnqueueInput
    ): ReturnType<RuntimeDomainGatewayShape['createJob']> {
        return this.requestJson('runtime', call, {
            path: '/app/v1/runtime/jobs',
            method: 'POST',
            scopes: ['jobs.write'],
            schema: runtimeJobSchema,
            body: input,
        })
    }

    awaitJob(
        call: RuntimeDomainCall,
        jobId: string,
        input: RuntimeJobAwaitInput
    ): ReturnType<RuntimeDomainGatewayShape['awaitJob']> {
        return this.requestJson('runtime', call, {
            path: `/app/v1/runtime/jobs/${encodeURIComponent(jobId)}/await`,
            method: 'POST',
            scopes: ['jobs.read'],
            schema: runtimeJobSchema,
            body: input,
            timeoutMs: input.timeoutMs + 1_000,
        }).pipe(
            Effect.mapError((error) =>
                error instanceof RuntimeDomainUnavailableError &&
                error.reason === 'timeout'
                    ? new RuntimeDomainDeadlineExceededError(
                          'runtime',
                          'deadline_exceeded'
                      )
                    : error
            )
        )
    }

    cancelJob(
        call: RuntimeDomainCall,
        jobId: string
    ): ReturnType<RuntimeDomainGatewayShape['cancelJob']> {
        return this.requestJson('runtime', call, {
            path: `/app/v1/runtime/jobs/${encodeURIComponent(jobId)}`,
            method: 'DELETE',
            scopes: ['jobs.write'],
            schema: runtimeJobSchema,
        })
    }

    listSchedules(
        call: RuntimeDomainCall
    ): ReturnType<RuntimeDomainGatewayShape['listSchedules']> {
        return this.requestJson('runtime', call, {
            path: '/app/v1/runtime/schedules',
            scopes: ['schedules.read'],
            schema: runtimeScheduleListSchema,
        })
    }

    getSchedule(
        call: RuntimeDomainCall,
        scheduleId: string
    ): ReturnType<RuntimeDomainGatewayShape['getSchedule']> {
        return this.requestJson('runtime', call, {
            path: `/app/v1/runtime/schedules/${encodeURIComponent(scheduleId)}`,
            scopes: ['schedules.read'],
            schema: runtimeScheduleSchema,
        })
    }

    createSchedule(
        call: RuntimeDomainCall,
        input: RuntimeScheduleCreateInput
    ): ReturnType<RuntimeDomainGatewayShape['createSchedule']> {
        return this.requestJson('runtime', call, {
            path: '/app/v1/runtime/schedules',
            method: 'POST',
            scopes: ['schedules.manage'],
            schema: runtimeScheduleSchema,
            body: input,
        })
    }

    updateSchedule(
        call: RuntimeDomainCall,
        scheduleId: string,
        input: RuntimeScheduleUpdateInput
    ): ReturnType<RuntimeDomainGatewayShape['updateSchedule']> {
        return this.requestJson('runtime', call, {
            path: `/app/v1/runtime/schedules/${encodeURIComponent(scheduleId)}/update`,
            method: 'POST',
            scopes: ['schedules.manage'],
            schema: runtimeScheduleSchema,
            body: input,
        })
    }

    deleteSchedule(
        call: RuntimeDomainCall,
        scheduleId: string
    ): ReturnType<RuntimeDomainGatewayShape['deleteSchedule']> {
        return this.requestJson('runtime', call, {
            path: `/app/v1/runtime/schedules/${encodeURIComponent(scheduleId)}`,
            method: 'DELETE',
            scopes: ['schedules.manage'],
            schema: runtimeScheduleSchema,
        })
    }

    pauseSchedule(
        call: RuntimeDomainCall,
        scheduleId: string,
        input: RuntimeScheduleActionInput
    ): ReturnType<RuntimeDomainGatewayShape['pauseSchedule']> {
        return this.requestJson('runtime', call, {
            path: `/app/v1/runtime/schedules/${encodeURIComponent(scheduleId)}/pause`,
            method: 'POST',
            scopes: ['schedules.manage'],
            schema: runtimeScheduleSchema,
            body: input,
        })
    }

    resumeSchedule(
        call: RuntimeDomainCall,
        scheduleId: string,
        input: RuntimeScheduleActionInput
    ): ReturnType<RuntimeDomainGatewayShape['resumeSchedule']> {
        return this.requestJson('runtime', call, {
            path: `/app/v1/runtime/schedules/${encodeURIComponent(scheduleId)}/resume`,
            method: 'POST',
            scopes: ['schedules.manage'],
            schema: runtimeScheduleSchema,
            body: input,
        })
    }

    runNowSchedule(
        call: RuntimeDomainCall,
        scheduleId: string,
        input: RuntimeScheduleActionInput
    ): ReturnType<RuntimeDomainGatewayShape['runNowSchedule']> {
        return this.requestJson('runtime', call, {
            path: `/app/v1/runtime/schedules/${encodeURIComponent(scheduleId)}/run-now`,
            method: 'POST',
            scopes: ['schedules.manage'],
            schema: runtimeScheduleRunSchema,
            body: input,
        })
    }

    listScheduleRuns(
        call: RuntimeDomainCall,
        scheduleId: string,
        query: RuntimeScheduleRunsListQuery
    ): ReturnType<RuntimeDomainGatewayShape['listScheduleRuns']> {
        return this.requestJson('runtime', call, {
            path: `/app/v1/runtime/schedules/${encodeURIComponent(scheduleId)}/runs`,
            scopes: ['schedules.read'],
            schema: runtimeScheduleRunsListSchema,
            query: { limit: query.limit, cursor: query.cursor },
        })
    }

    getScheduleRun(
        call: RuntimeDomainCall,
        scheduleId: string,
        runId: string
    ): ReturnType<RuntimeDomainGatewayShape['getScheduleRun']> {
        return this.requestJson('runtime', call, {
            path: `/app/v1/runtime/schedules/${encodeURIComponent(scheduleId)}/runs/${encodeURIComponent(runId)}`,
            scopes: ['schedules.read'],
            schema: runtimeScheduleRunSchema,
        })
    }

    publishEvent(
        call: RuntimeDomainCall,
        input: RuntimeEventPublishInput
    ): ReturnType<RuntimeDomainGatewayShape['publishEvent']> {
        return this.requestJson('runtime', call, {
            path: '/app/v1/runtime/events',
            method: 'POST',
            scopes: ['events.publish'],
            schema: runtimeEventPublishSchema,
            body: input,
        })
    }

    watchLifecycleEvents(
        call: RuntimeDomainCall,
        query: RuntimeLifecycleStreamQuery
    ): ReturnType<RuntimeDomainGatewayShape['watchLifecycleEvents']> {
        return this.watchStream('runtime', call, {
            path: '/app/v1/runtime/events/lifecycle',
            scopes: ['events.read'],
            schema: runtimeLifecycleEventSchema,
            query: {
                tail: query.tail,
                ...(query.category === undefined
                    ? {}
                    : { category: query.category }),
            },
            ...(query.after === undefined ? {} : { after: query.after }),
        })
    }

    listNetworkUrls(
        call: RuntimeDomainCall
    ): ReturnType<RuntimeDomainGatewayShape['listNetworkUrls']> {
        return this.requestJson('runtime', call, {
            path: '/app/v1/runtime/network/urls',
            scopes: ['network.read'],
            schema: runtimeAppUrlsSchema,
        })
    }

    addNetworkHostname(
        call: RuntimeDomainCall,
        input: RuntimeAppHostnameAddInput
    ): ReturnType<RuntimeDomainGatewayShape['addNetworkHostname']> {
        return this.requestJson('runtime', call, {
            path: '/app/v1/runtime/network/hostnames',
            method: 'POST',
            scopes: ['network.manage'],
            schema: runtimeAppHostnameAddSchema,
            body: input,
        })
    }

    verifyNetworkHostname(
        call: RuntimeDomainCall,
        requestId: string
    ): ReturnType<RuntimeDomainGatewayShape['verifyNetworkHostname']> {
        return this.requestJson('runtime', call, {
            path: `/app/v1/runtime/network/hostnames/${encodeURIComponent(requestId)}/verify`,
            method: 'POST',
            scopes: ['network.manage'],
            schema: runtimeAppHostnameVerifySchema,
        })
    }

    removeNetworkHostname(
        call: RuntimeDomainCall,
        requestId: string
    ): ReturnType<RuntimeDomainGatewayShape['removeNetworkHostname']> {
        return this.requestJson('runtime', call, {
            path: `/app/v1/runtime/network/hostnames/${encodeURIComponent(requestId)}`,
            method: 'DELETE',
            scopes: ['network.manage'],
            schema: runtimeAppHostnameRemoveSchema,
        })
    }

    listNetworkPorts(
        call: RuntimeDomainCall
    ): ReturnType<RuntimeDomainGatewayShape['listNetworkPorts']> {
        return this.requestJson('runtime', call, {
            path: '/app/v1/runtime/network/ports',
            scopes: ['network.read'],
            schema: runtimeAppPortsListSchema,
        })
    }

    allocateNetworkPort(
        call: RuntimeDomainCall,
        input: RuntimeAppPortAllocateInput
    ): ReturnType<RuntimeDomainGatewayShape['allocateNetworkPort']> {
        return this.requestJson('runtime', call, {
            path: '/app/v1/runtime/network/ports',
            method: 'POST',
            scopes: ['network.manage'],
            schema: runtimeAppPortPublicationSchema,
            body: input,
        })
    }

    exposeNetworkPort(
        call: RuntimeDomainCall,
        publicationId: string,
        input: RuntimeAppPortExposeInput
    ): ReturnType<RuntimeDomainGatewayShape['exposeNetworkPort']> {
        return this.requestJson('runtime', call, {
            path: `/app/v1/runtime/network/ports/${encodeURIComponent(publicationId)}/expose`,
            method: 'POST',
            scopes: ['network.manage'],
            schema: runtimeAppPortPublicationSchema,
            body: input,
        })
    }

    releaseNetworkPort(
        call: RuntimeDomainCall,
        publicationId: string
    ): ReturnType<RuntimeDomainGatewayShape['releaseNetworkPort']> {
        return this.requestJson('runtime', call, {
            path: `/app/v1/runtime/network/ports/${encodeURIComponent(publicationId)}/release`,
            method: 'POST',
            scopes: ['network.manage'],
            schema: runtimeAppPortPublicationSchema,
        })
    }

    listInboundWebhooks(
        call: RuntimeDomainCall
    ): ReturnType<RuntimeDomainGatewayShape['listInboundWebhooks']> {
        return this.requestJson('runtime', call, {
            path: '/app/v1/runtime/webhooks/inbound',
            scopes: ['webhooks.read'],
            schema: runtimeWebhookEndpointsListSchema,
        })
    }

    createInboundWebhook(
        call: RuntimeDomainCall,
        input: RuntimeWebhookEndpointCreateInput
    ): ReturnType<RuntimeDomainGatewayShape['createInboundWebhook']> {
        return this.requestJson('runtime', call, {
            path: '/app/v1/runtime/webhooks/inbound',
            method: 'POST',
            scopes: ['webhooks.manage'],
            schema: runtimeWebhookEndpointCreateSchema,
            body: input,
        })
    }

    rotateInboundWebhookSecret(
        call: RuntimeDomainCall,
        endpointId: string,
        input: RuntimeWebhookEndpointRotateSecretInput
    ): ReturnType<RuntimeDomainGatewayShape['rotateInboundWebhookSecret']> {
        return this.requestJson('runtime', call, {
            path: `/app/v1/runtime/webhooks/inbound/${encodeURIComponent(endpointId)}/rotate-secret`,
            method: 'POST',
            scopes: ['webhooks.manage'],
            schema: runtimeWebhookEndpointRotateSecretSchema,
            body: input,
        })
    }

    deleteInboundWebhook(
        call: RuntimeDomainCall,
        endpointId: string
    ): ReturnType<RuntimeDomainGatewayShape['deleteInboundWebhook']> {
        return this.requestJson('runtime', call, {
            path: `/app/v1/runtime/webhooks/inbound/${encodeURIComponent(endpointId)}`,
            method: 'DELETE',
            scopes: ['webhooks.manage'],
            schema: runtimeWebhookEndpointDeleteSchema,
        })
    }

    listInboundWebhookDeliveries(
        call: RuntimeDomainCall,
        query: RuntimeWebhookInboundDeliveriesQuery
    ): ReturnType<RuntimeDomainGatewayShape['listInboundWebhookDeliveries']> {
        return this.requestJson('runtime', call, {
            path: '/app/v1/runtime/webhooks/inbound/deliveries',
            scopes: ['webhooks.read'],
            schema: runtimeWebhookInboundDeliveriesSchema,
            query: {
                endpointId: query.endpointId,
                status: query.status,
                limit: queryText(query.limit),
                cursor: query.cursor,
            },
        })
    }

    listOutboundWebhooks(
        call: RuntimeDomainCall
    ): ReturnType<RuntimeDomainGatewayShape['listOutboundWebhooks']> {
        return this.requestJson('runtime', call, {
            path: '/app/v1/runtime/webhooks/outbound',
            scopes: ['webhooks.read'],
            schema: runtimeWebhookSubscriptionsListSchema,
        })
    }

    createOutboundWebhook(
        call: RuntimeDomainCall,
        input: RuntimeWebhookSubscriptionCreateInput
    ): ReturnType<RuntimeDomainGatewayShape['createOutboundWebhook']> {
        return this.requestJson('runtime', call, {
            path: '/app/v1/runtime/webhooks/outbound',
            method: 'POST',
            scopes: ['webhooks.manage'],
            schema: runtimeWebhookSubscriptionCreateSchema,
            body: input,
        })
    }

    deleteOutboundWebhook(
        call: RuntimeDomainCall,
        subscriptionId: string
    ): ReturnType<RuntimeDomainGatewayShape['deleteOutboundWebhook']> {
        return this.requestJson('runtime', call, {
            path: `/app/v1/runtime/webhooks/outbound/${encodeURIComponent(subscriptionId)}`,
            method: 'DELETE',
            scopes: ['webhooks.manage'],
            schema: runtimeWebhookSubscriptionDeleteSchema,
        })
    }

    listOutboundWebhookDeliveries(
        call: RuntimeDomainCall,
        query: RuntimeWebhookOutboundDeliveriesQuery
    ): ReturnType<RuntimeDomainGatewayShape['listOutboundWebhookDeliveries']> {
        return this.requestJson('runtime', call, {
            path: '/app/v1/runtime/webhooks/outbound/deliveries',
            scopes: ['webhooks.read'],
            schema: runtimeWebhookOutboundDeliveriesSchema,
            query: {
                subscriptionId: query.subscriptionId,
                status: query.status,
                limit: queryText(query.limit),
                cursor: query.cursor,
            },
        })
    }

    createCdnPurge(
        call: RuntimeDomainCall,
        input: RuntimeCdnPurgeCreateInput
    ): ReturnType<RuntimeDomainGatewayShape['createCdnPurge']> {
        return this.requestJson('runtime', call, {
            path: '/app/v1/runtime/cdn/purges',
            method: 'POST',
            scopes: ['cdn.write'],
            schema: runtimeCdnPurgeCreateSchema,
            body: input,
        })
    }

    listCdnPurges(
        call: RuntimeDomainCall,
        query: RuntimeCdnPurgeListQuery
    ): ReturnType<RuntimeDomainGatewayShape['listCdnPurges']> {
        return this.requestJson('runtime', call, {
            path: '/app/v1/runtime/cdn/purges',
            scopes: ['cdn.read'],
            schema: runtimeCdnPurgeListSchema,
            query: {
                status: query.status,
                limit: queryText(query.limit),
                cursor: query.cursor,
            },
        })
    }

    getCdnPurge(
        call: RuntimeDomainCall,
        purgeId: string
    ): ReturnType<RuntimeDomainGatewayShape['getCdnPurge']> {
        return this.requestJson('runtime', call, {
            path: `/app/v1/runtime/cdn/purges/${encodeURIComponent(purgeId)}`,
            scopes: ['cdn.read'],
            schema: runtimeCdnPurgeRequestSchema,
        })
    }

    listSidecars(
        call: RuntimeDomainCall
    ): ReturnType<RuntimeDomainGatewayShape['listSidecars']> {
        return this.requestJson('runtime', call, {
            path: '/app/v1/runtime/sidecars',
            scopes: ['sidecars.read'],
            schema: runtimeSidecarsListSchema,
        })
    }

    createSidecar(
        call: RuntimeDomainCall,
        input: RuntimeSidecarCreateInput
    ): ReturnType<RuntimeDomainGatewayShape['createSidecar']> {
        return this.requestJson('runtime', call, {
            path: '/app/v1/runtime/sidecars',
            method: 'POST',
            scopes: ['sidecars.manage'],
            schema: runtimeSidecarSchema,
            body: input,
        })
    }

    getSidecar(
        call: RuntimeDomainCall,
        sidecarId: string
    ): ReturnType<RuntimeDomainGatewayShape['getSidecar']> {
        return this.requestJson('runtime', call, {
            path: `/app/v1/runtime/sidecars/${encodeURIComponent(sidecarId)}`,
            scopes: ['sidecars.read'],
            schema: runtimeSidecarSchema,
        })
    }

    startSidecar(
        call: RuntimeDomainCall,
        sidecarId: string,
        body?: Readonly<{ readonly envRefProofs?: Record<string, string> }>
    ): ReturnType<RuntimeDomainGatewayShape['startSidecar']> {
        return this.requestJson('runtime', call, {
            path: `/app/v1/runtime/sidecars/${encodeURIComponent(sidecarId)}/start`,
            method: 'POST',
            scopes: ['sidecars.manage'],
            schema: runtimeSidecarSchema,
            ...(body === undefined ? {} : { body }),
        })
    }

    stopSidecar(
        call: RuntimeDomainCall,
        sidecarId: string
    ): ReturnType<RuntimeDomainGatewayShape['stopSidecar']> {
        return this.requestJson('runtime', call, {
            path: `/app/v1/runtime/sidecars/${encodeURIComponent(sidecarId)}/stop`,
            method: 'POST',
            scopes: ['sidecars.manage'],
            schema: runtimeSidecarSchema,
        })
    }

    logsSidecar(
        call: RuntimeDomainCall,
        sidecarId: string,
        query: RuntimeSidecarLogsQuery
    ): ReturnType<RuntimeDomainGatewayShape['logsSidecar']> {
        return this.requestJson('runtime', call, {
            path: `/app/v1/runtime/sidecars/${encodeURIComponent(sidecarId)}/logs`,
            scopes: ['sidecars.read'],
            schema: runtimeSidecarLogsSchema,
            query: {
                after: query.after,
                tail: queryText(query.tail),
                limit: queryText(query.limit),
            },
        })
    }

    removeSidecar(
        call: RuntimeDomainCall,
        sidecarId: string
    ): ReturnType<RuntimeDomainGatewayShape['removeSidecar']> {
        return this.requestJson('runtime', call, {
            path: `/app/v1/runtime/sidecars/${encodeURIComponent(sidecarId)}`,
            method: 'DELETE',
            scopes: ['sidecars.manage'],
            schema: runtimeSidecarRemoveSchema,
        })
    }
}

export class RuntimeDomainGateway extends Context.Service<
    RuntimeDomainGateway,
    RuntimeDomainGatewayShape
>()('node-agent/RuntimeDomainGateway') {
    static readonly live = RuntimeDomainGatewayImpl
}

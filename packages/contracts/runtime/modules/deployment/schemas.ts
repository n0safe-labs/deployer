import z from 'zod/v4'

import {
    DEPLOYMENT_ENVIRONMENT_VALUES,
    deploymentPhaseSchema,
    deploymentStatusSchema,
    rollbackStatusSchema,
    sourceTypeSchema,
} from '@deployer/contracts-common'
import {
    deploymentExecutionProgressSchema,
    deploymentObservabilityContextSchema,
    deploymentConnectivityStatusSchema,
    deploymentTemplateProvenanceEntrySchema,
    deploymentPlanNodeSchema,
    deploymentPlanEdgeSchema,
    deploymentPlanCompilerTemplateRefsSchema,
    deploymentQueueJobTypeSchema,
    deploymentQueueJobStatusSchema,
    deploymentDeadLetterReasonSchema,
    deploymentRetryNodeTypeSchema,
    deploymentRetryTaskTypeSchema,
    deploymentRetryPolicySchema,
    deploymentExecutionStateSchema,
    deploymentNodeLifecycleEventTypeSchema,
} from '@deployer/contracts-entities'

/**
 * Deployment storage shapes are ENTITY shapes. The service stores and streams them and
 * the stream contract repeats them, so re-declaring them here is how two copies drift.
 * Re-exported from their original path so this package's surface does not change.
 * Shapes whose entity copy diverges (date vs string columns) stay declared below.
 */
export {
    deploymentExecutionProgressSchema,
    deploymentObservabilityContextSchema,
    deploymentConnectivityStatusSchema,
    deploymentTemplateProvenanceSourceSchema,
    deploymentTemplateProvenanceLayerSchema,
    deploymentTemplateProvenanceEntrySchema,
    deploymentTemplateProvenanceUpsertInputSchema,
    deploymentPlanNodeSchema,
    deploymentPlanEdgeSchema,
    deploymentCreateCompiledPlanSnapshotInputSchema,
    deploymentPlanCompilerTemplateRefsSchema,
    deploymentCompiledPlanSchema,
    deploymentRollbackTriggerSchema,
    deploymentRollbackEdgeSchema,
    deploymentCompiledRollbackGraphSchema,
    deploymentCompileRollbackEdgesInputSchema,
    deploymentCompileRollbackEdgesResultSchema,
    deploymentPlanCompileResultSchema,
    deploymentQueueJobTypeSchema,
    deploymentQueueJobStatusSchema,
    deploymentQueueClaimInputSchema,
    deploymentQueueHeartbeatInputSchema,
    deploymentQueueCompleteInputSchema,
    deploymentQueueListInputSchema,
    deploymentDeadLetterReasonSchema,
    deploymentDeadLetterReplayResultSchema,
    deploymentRetryNodeTypeSchema,
    deploymentRetryTaskTypeSchema,
    deploymentRetryBackoffStrategySchema,
    deploymentRetryPolicySchema,
    deploymentRetryPolicyListInputSchema,
    deploymentRetryPolicyCatalogResultSchema,
    deploymentPhaseGuardSchema,
    deploymentPhaseTransitionSchema,
    deploymentPhaseViolationSchema,
    deploymentPhaseTransitionValidationInputSchema,
    deploymentPhaseTransitionValidationResultSchema,
    deploymentPhaseTransitionApplyInputSchema,
    deploymentPhaseTransitionApplyResultSchema,
    deploymentPhaseTransitionsCatalogSchema,
    deploymentExecutionStateSchema,
    deploymentExecutionCancelInputSchema,
    deploymentExecutionResumeInputSchema,
    deploymentNodeLifecycleEventTypeSchema,
    deploymentNodeLifecycleEventListInputSchema,
} from '@deployer/contracts-entities'
export type {
    DeploymentExecutionProgress,
    DeploymentObservabilityContext,
    DeploymentConnectivityStatus,
    DeploymentTemplateProvenanceSource,
    DeploymentTemplateProvenanceLayer,
    DeploymentTemplateProvenanceEntry,
    DeploymentTemplateProvenanceUpsertInput,
    DeploymentPlanNode,
    DeploymentPlanEdge,
    DeploymentCreateCompiledPlanSnapshotInput,
    DeploymentPlanCompilerTemplateRefs,
    DeploymentCompiledPlan,
    DeploymentRollbackTrigger,
    DeploymentRollbackEdge,
    DeploymentCompiledRollbackGraph,
    DeploymentCompileRollbackEdgesInput,
    DeploymentCompileRollbackEdgesResult,
    DeploymentPlanCompileResult,
    DeploymentQueueJobType,
    DeploymentQueueJobStatus,
    DeploymentQueueClaimInput,
    DeploymentQueueHeartbeatInput,
    DeploymentQueueCompleteInput,
    DeploymentQueueListInput,
    DeploymentDeadLetterReason,
    DeploymentDeadLetterReplayResult,
    DeploymentRetryNodeType,
    DeploymentRetryTaskType,
    DeploymentRetryBackoffStrategy,
    DeploymentRetryPolicy,
    DeploymentRetryPolicyListInput,
    DeploymentRetryPolicyCatalogResult,
    DeploymentPhaseGuard,
    DeploymentPhaseTransition,
    DeploymentPhaseViolation,
    DeploymentPhaseTransitionValidationInput,
    DeploymentPhaseTransitionValidationResult,
    DeploymentPhaseTransitionApplyInput,
    DeploymentPhaseTransitionApplyResult,
    DeploymentPhaseTransitionsCatalog,
    DeploymentExecutionState,
    DeploymentExecutionCancelInput,
    DeploymentExecutionResumeInput,
    DeploymentNodeLifecycleEventType,
    DeploymentNodeLifecycleEventListInput,
} from '@deployer/contracts-entities'
export {
    deploymentPhaseSchema,
    deploymentStatusSchema,
    rollbackStatusSchema,
    sourceTypeSchema,
} from '@deployer/contracts-common'
export type {
    DeploymentPhase,
    DeploymentStatus,
    RollbackStatus,
    SourceType,
} from '@deployer/contracts-common'
export const deploymentEnvironmentSchema = z.enum(DEPLOYMENT_ENVIRONMENT_VALUES)
export type DeploymentEnvironment = z.infer<typeof deploymentEnvironmentSchema>

export const deploymentSchema = z.object({
    id: z.uuid(),
    serviceId: z.uuid(),
    triggeredBy: z.string().nullable(),
    status: deploymentStatusSchema,
    environment: deploymentEnvironmentSchema,
    sourceType: sourceTypeSchema,
    sourceConfig: z
        .object({
            repositoryUrl: z.string().optional(),
            branch: z.string().optional(),
            commitSha: z.string().optional(),
            pullRequestNumber: z.number().int().positive().optional(),
            fileName: z.string().optional(),
            fileSize: z.number().optional(),
            customData: z.record(z.string(), z.unknown()).optional(),
        })
        .nullable(),
    containerName: z.string().nullable(),
    containerImage: z.string().nullable(),
    /** DEPLOY-005: the immutable `sha256:…` the deployment ran; null for pre-schema rows. */
    imageDigest: z.string().nullable(),
    domainUrl: z.string().nullable(),
    healthCheckUrl: z.string().nullable(),
    errorMessage: z.string().nullable(),
    observability: deploymentObservabilityContextSchema.nullable(),
    progress: deploymentExecutionProgressSchema.nullable(),
    connectivityStatus: deploymentConnectivityStatusSchema.nullable(),
    buildStartedAt: z.date().nullable(),
    buildCompletedAt: z.date().nullable(),
    deployStartedAt: z.date().nullable(),
    deployCompletedAt: z.date().nullable(),
    metadata: z.record(z.string(), z.unknown()).nullable(),
    createdAt: z.date(),
    updatedAt: z.date(),
})

export type Deployment = z.infer<typeof deploymentSchema>

export const deploymentTemplateProvenanceSchema = z.object({
    id: z.uuid(),
    deploymentId: z.uuid(),
    runId: z.uuid().nullable(),
    planHash: z.string().nullable(),
    templates: z.array(deploymentTemplateProvenanceEntrySchema),
    metadata: z.record(z.string(), z.unknown()).nullable(),
    capturedAt: z.date(),
    createdAt: z.date(),
    updatedAt: z.date(),
})
export type DeploymentTemplateProvenance = z.infer<
    typeof deploymentTemplateProvenanceSchema
>

export const deploymentTemplateProvenanceUpsertResultSchema = z.object({
    persisted: z.boolean(),
    provenance: deploymentTemplateProvenanceSchema,
})
export type DeploymentTemplateProvenanceUpsertResult = z.infer<
    typeof deploymentTemplateProvenanceUpsertResultSchema
>

export const deploymentTemplateProvenanceByRunResultSchema = z.object({
    runId: z.uuid(),
    records: z.array(deploymentTemplateProvenanceSchema),
})
export type DeploymentTemplateProvenanceByRunResult = z.infer<
    typeof deploymentTemplateProvenanceByRunResultSchema
>

export const deploymentCompiledPlanSnapshotSchema = z.object({
    id: z.uuid(),
    deploymentId: z.uuid(),
    runId: z.uuid(),
    planHash: z.string().min(1),
    compilerVersion: z.string().min(1),
    immutable: z.literal(true),
    context: z.record(z.string(), z.unknown()).nullable(),
    nodes: z.array(deploymentPlanNodeSchema),
    edges: z.array(deploymentPlanEdgeSchema),
    metadata: z.record(z.string(), z.unknown()).nullable(),
    createdAt: z.date(),
})
export type DeploymentCompiledPlanSnapshot = z.infer<
    typeof deploymentCompiledPlanSnapshotSchema
>

export const deploymentCreateCompiledPlanSnapshotResultSchema = z.object({
    persisted: z.boolean(),
    snapshot: deploymentCompiledPlanSnapshotSchema,
})
export type DeploymentCreateCompiledPlanSnapshotResult = z.infer<
    typeof deploymentCreateCompiledPlanSnapshotResultSchema
>

export const deploymentListCompiledPlanSnapshotsResultSchema = z.object({
    deploymentId: z.uuid(),
    snapshots: z.array(deploymentCompiledPlanSnapshotSchema),
})
export type DeploymentListCompiledPlanSnapshotsResult = z.infer<
    typeof deploymentListCompiledPlanSnapshotsResultSchema
>

export const deploymentCompiledPlanSnapshotByRunResultSchema = z.object({
    runId: z.uuid(),
    snapshot: deploymentCompiledPlanSnapshotSchema.nullable(),
})
export type DeploymentCompiledPlanSnapshotByRunResult = z.infer<
    typeof deploymentCompiledPlanSnapshotByRunResultSchema
>

export const deploymentPlanCompileInputSchema = z.object({
    deploymentId: z.uuid().optional(),
    runId: z.uuid().optional(),
    serviceId: z.uuid(),
    projectId: z.uuid(),
    environment: deploymentEnvironmentSchema,
    templateRefs: deploymentPlanCompilerTemplateRefsSchema,
    context: z.record(z.string(), z.unknown()).default({}),
    observability: deploymentObservabilityContextSchema.optional(),
    deterministicSeed: z.string().optional(),
    includeRollbackEdges: z.boolean().default(true),
    strict: z.boolean().default(true),
})
export type DeploymentPlanCompileInput = z.infer<
    typeof deploymentPlanCompileInputSchema
>

export const deploymentQueueJobPayloadSchema = z.object({
    deploymentId: z.uuid().optional(),
    runId: z.uuid().optional(),
    serviceId: z.uuid().optional(),
    projectId: z.uuid().optional(),
    environment: deploymentEnvironmentSchema.optional(),
    observability: deploymentObservabilityContextSchema.optional(),
    context: z.record(z.string(), z.unknown()).default({}),
})
export type DeploymentQueueJobPayload = z.infer<
    typeof deploymentQueueJobPayloadSchema
>

export const deploymentQueueJobSchema = z.object({
    id: z.uuid(),
    type: deploymentQueueJobTypeSchema,
    status: deploymentQueueJobStatusSchema,
    idempotencyKey: z.string().min(1),
    workerId: z.string().nullable(),
    lockToken: z.string().nullable(),
    payload: deploymentQueueJobPayloadSchema,
    attempts: z.number().int().min(0),
    maxAttempts: z.number().int().min(1).max(20),
    availableAt: z.date(),
    lastHeartbeatAt: z.date().nullable(),
    leaseExpiresAt: z.date().nullable(),
    connectivityStatus: deploymentConnectivityStatusSchema.nullable(),
    startedAt: z.date().nullable(),
    completedAt: z.date().nullable(),
    lastError: z.string().nullable(),
    metadata: z.record(z.string(), z.unknown()).nullable(),
    createdAt: z.date(),
    updatedAt: z.date(),
})
export type DeploymentQueueJob = z.infer<typeof deploymentQueueJobSchema>

export const deploymentQueueEnqueueInputSchema = z.object({
    type: deploymentQueueJobTypeSchema,
    idempotencyKey: z.string().min(1),
    payload: deploymentQueueJobPayloadSchema,
    maxAttempts: z.number().int().min(1).max(20).default(5),
    availableAt: z.date().optional(),
    metadata: z.record(z.string(), z.unknown()).optional(),
})
export type DeploymentQueueEnqueueInput = z.infer<
    typeof deploymentQueueEnqueueInputSchema
>

export const deploymentQueueEnqueueResultSchema = z.object({
    enqueued: z.boolean(),
    deduplicated: z.boolean(),
    job: deploymentQueueJobSchema,
})
export type DeploymentQueueEnqueueResult = z.infer<
    typeof deploymentQueueEnqueueResultSchema
>

export const deploymentQueueClaimResultSchema = z.object({
    claimed: z.array(deploymentQueueJobSchema),
})
export type DeploymentQueueClaimResult = z.infer<
    typeof deploymentQueueClaimResultSchema
>

export const deploymentQueueHeartbeatResultSchema = z.object({
    acknowledged: z.boolean(),
    leaseExpiresAt: z.date().nullable(),
    lastHeartbeatAt: z.date().nullable(),
    observedConnectivityStatus: deploymentConnectivityStatusSchema.nullable(),
    observedAt: z.date(),
})
export type DeploymentQueueHeartbeatResult = z.infer<
    typeof deploymentQueueHeartbeatResultSchema
>

export const deploymentQueueFailInputSchema = z.object({
    workerId: z.string().min(1),
    lockToken: z.string().min(1),
    error: z.string().min(1),
    retryAt: z.date().optional(),
    retryable: z.boolean().default(true),
})
export type DeploymentQueueFailInput = z.infer<
    typeof deploymentQueueFailInputSchema
>

export const deploymentQueueTransitionResultSchema = z.object({
    updated: z.boolean(),
    job: deploymentQueueJobSchema,
})
export type DeploymentQueueTransitionResult = z.infer<
    typeof deploymentQueueTransitionResultSchema
>

export const deploymentQueueListResultSchema = z.object({
    items: z.array(deploymentQueueJobSchema),
    total: z.number().int().min(0),
    hasMore: z.boolean(),
})
export type DeploymentQueueListResult = z.infer<
    typeof deploymentQueueListResultSchema
>

export const deploymentDeadLetterJobSchema = z.object({
    id: z.uuid(),
    originalJobId: z.uuid(),
    idempotencyKey: z.string().min(1),
    type: deploymentQueueJobTypeSchema,
    payload: deploymentQueueJobPayloadSchema,
    reason: deploymentDeadLetterReasonSchema,
    attempts: z.number().int().min(0),
    maxAttempts: z.number().int().min(1).max(20),
    lastError: z.string().nullable(),
    movedAt: z.date(),
    movedBy: z.string().nullable(),
    replayCount: z.number().int().min(0).default(0),
    lastReplayAt: z.date().nullable(),
    metadata: z.record(z.string(), z.unknown()).nullable(),
})
export type DeploymentDeadLetterJob = z.infer<
    typeof deploymentDeadLetterJobSchema
>

export const deploymentDeadLetterListInputSchema = z.object({
    type: deploymentQueueJobTypeSchema.optional(),
    reason: deploymentDeadLetterReasonSchema.optional(),
    from: z.date().optional(),
    to: z.date().optional(),
    limit: z.number().int().min(1).max(500).default(100),
    offset: z.number().int().min(0).default(0),
})
export type DeploymentDeadLetterListInput = z.infer<
    typeof deploymentDeadLetterListInputSchema
>

export const deploymentDeadLetterListResultSchema = z.object({
    items: z.array(deploymentDeadLetterJobSchema),
    total: z.number().int().min(0),
    hasMore: z.boolean(),
})
export type DeploymentDeadLetterListResult = z.infer<
    typeof deploymentDeadLetterListResultSchema
>

export const deploymentDeadLetterReplayInputSchema = z.object({
    deadLetterJobId: z.uuid(),
    replayMode: z
        .enum(['same_payload', 'patched_payload'])
        .default('same_payload'),
    payloadPatch: z.record(z.string(), z.unknown()).optional(),
    scheduledAt: z.date().optional(),
    requestedBy: z.string().optional(),
    reason: z.string().optional(),
})
export type DeploymentDeadLetterReplayInput = z.infer<
    typeof deploymentDeadLetterReplayInputSchema
>

export const deploymentRetryPolicyResolveInputSchema = z.object({
    jobType: deploymentQueueJobTypeSchema,
    nodeType: deploymentRetryNodeTypeSchema,
    taskType: deploymentRetryTaskTypeSchema,
    attempt: z.number().int().min(1),
    errorCode: z.string().optional(),
    at: z.date().optional(),
})
export type DeploymentRetryPolicyResolveInput = z.infer<
    typeof deploymentRetryPolicyResolveInputSchema
>

export const deploymentRetryPolicyResolveResultSchema = z.object({
    matched: z.boolean(),
    policy: deploymentRetryPolicySchema.nullable(),
    retryAllowed: z.boolean(),
    remainingAttempts: z.number().int().min(0),
    backoffMs: z.number().int().min(0).nullable(),
    nextRetryAt: z.date().nullable(),
    reason: z.string().nullable(),
})
export type DeploymentRetryPolicyResolveResult = z.infer<
    typeof deploymentRetryPolicyResolveResultSchema
>

export const deploymentExecutionCheckpointSchema = z.object({
    id: z.uuid(),
    deploymentId: z.uuid(),
    runId: z.uuid(),
    planHash: z.string().nullable(),
    state: deploymentExecutionStateSchema,
    currentNodeId: z.string().nullable(),
    completedNodeIds: z.array(z.string()).default([]),
    pendingNodeIds: z.array(z.string()).default([]),
    failedNodeIds: z.array(z.string()).default([]),
    cancellationRequestedAt: z.date().nullable(),
    cancelledAt: z.date().nullable(),
    resumedFromRunId: z.uuid().nullable(),
    observability: deploymentObservabilityContextSchema.nullable(),
    progress: deploymentExecutionProgressSchema.nullable(),
    metadata: z.record(z.string(), z.unknown()).nullable(),
    createdAt: z.date(),
    updatedAt: z.date(),
})
export type DeploymentExecutionCheckpoint = z.infer<
    typeof deploymentExecutionCheckpointSchema
>

export const deploymentExecutionCancelResultSchema = z.object({
    accepted: z.boolean(),
    deploymentId: z.uuid(),
    runId: z.uuid().nullable(),
    state: deploymentExecutionStateSchema,
    checkpoint: deploymentExecutionCheckpointSchema.nullable(),
    message: z.string(),
})
export type DeploymentExecutionCancelResult = z.infer<
    typeof deploymentExecutionCancelResultSchema
>

export const deploymentExecutionResumeResultSchema = z.object({
    resumed: z.boolean(),
    deploymentId: z.uuid(),
    previousRunId: z.uuid().nullable(),
    runId: z.uuid(),
    state: deploymentExecutionStateSchema,
    checkpoint: deploymentExecutionCheckpointSchema,
    message: z.string(),
})
export type DeploymentExecutionResumeResult = z.infer<
    typeof deploymentExecutionResumeResultSchema
>

export const deploymentExecutionCheckpointByRunResultSchema = z.object({
    runId: z.uuid(),
    checkpoint: deploymentExecutionCheckpointSchema.nullable(),
})
export type DeploymentExecutionCheckpointByRunResult = z.infer<
    typeof deploymentExecutionCheckpointByRunResultSchema
>

export const deploymentNodeLifecycleEventSchema = z.object({
    id: z.uuid(),
    deploymentId: z.uuid(),
    runId: z.uuid(),
    nodeId: z.string().min(1),
    nodeType: z.string().min(1),
    type: deploymentNodeLifecycleEventTypeSchema,
    sequence: z.number().int().min(0),
    attempt: z.number().int().min(1).default(1),
    maxAttempts: z.number().int().min(1).max(20).optional(),
    state: deploymentExecutionStateSchema.optional(),
    phase: deploymentPhaseSchema.optional(),
    progress: deploymentExecutionProgressSchema.nullable(),
    observability: deploymentObservabilityContextSchema.nullable(),
    connectivityStatus: deploymentConnectivityStatusSchema.nullable(),
    errorCode: z.string().nullable(),
    errorMessage: z.string().nullable(),
    rollbackToNodeId: z.string().nullable(),
    durationMs: z.number().int().min(0).nullable(),
    metadata: z.record(z.string(), z.unknown()).nullable(),
    emittedAt: z.date(),
})
export type DeploymentNodeLifecycleEvent = z.infer<
    typeof deploymentNodeLifecycleEventSchema
>

export const deploymentNodeLifecycleEventEmitInputSchema = z.object({
    deploymentId: z.uuid(),
    runId: z.uuid(),
    nodeId: z.string().min(1),
    nodeType: z.string().min(1),
    type: deploymentNodeLifecycleEventTypeSchema,
    sequence: z.number().int().min(0),
    attempt: z.number().int().min(1).default(1),
    maxAttempts: z.number().int().min(1).max(20).optional(),
    state: deploymentExecutionStateSchema.optional(),
    phase: deploymentPhaseSchema.optional(),
    progress: deploymentExecutionProgressSchema.optional(),
    observability: deploymentObservabilityContextSchema.optional(),
    connectivityStatus: deploymentConnectivityStatusSchema.optional(),
    errorCode: z.string().optional(),
    errorMessage: z.string().optional(),
    rollbackToNodeId: z.string().optional(),
    durationMs: z.number().int().min(0).optional(),
    metadata: z.record(z.string(), z.unknown()).optional(),
    emittedAt: z.date().optional(),
})
export type DeploymentNodeLifecycleEventEmitInput = z.infer<
    typeof deploymentNodeLifecycleEventEmitInputSchema
>

export const deploymentNodeLifecycleEventEmitResultSchema = z.object({
    emitted: z.boolean(),
    event: deploymentNodeLifecycleEventSchema,
})
export type DeploymentNodeLifecycleEventEmitResult = z.infer<
    typeof deploymentNodeLifecycleEventEmitResultSchema
>

export const deploymentNodeLifecycleEventListResultSchema = z.object({
    events: z.array(deploymentNodeLifecycleEventSchema),
    hasMore: z.boolean(),
    nextFromSequence: z.number().int().min(0).nullable(),
})
export type DeploymentNodeLifecycleEventListResult = z.infer<
    typeof deploymentNodeLifecycleEventListResultSchema
>

export const deploymentLogSchema = z.object({
    id: z.uuid(),
    deploymentId: z.uuid(),
    level: z.enum(['info', 'warn', 'error', 'debug']),
    message: z.string(),
    phase: z.string().nullable(),
    step: z.string().nullable(),
    service: z.string().nullable(),
    stage: z.string().nullable(),
    correlationId: z.string().nullable(),
    traceId: z.string().nullable(),
    spanId: z.string().nullable(),
    metadata: z.record(z.string(), z.unknown()).nullable(),
    timestamp: z.date(),
})

export type DeploymentLog = z.infer<typeof deploymentLogSchema>

export const deploymentStreamEventTypeSchema = z.enum([
    'deploymentTriggered',
    'statusChanged',
    'phaseUpdated',
    'logAppended',
    'deploymentCancelled',
    'rollbackStarted',
    'rollbackCompleted',
    'healthCheckUpdated',
    'domainRouteUpdated',
    'metricsSnapshot',
    'connectivityChanged',
    'progressSnapshot',
    'nodeLifecycle',
])
export type DeploymentStreamEventType = z.infer<
    typeof deploymentStreamEventTypeSchema
>

export const deploymentStreamSchema = z.object({
    id: z.uuid(),
    coreStreamId: z.uuid().nullable(),
    name: z.string().min(1),
    description: z.string().nullable(),
    isActive: z.boolean(),
    deploymentId: z.uuid().nullable(),
    serviceId: z.uuid().nullable(),
    projectId: z.uuid().nullable(),
    statusFilter: deploymentStatusSchema.nullable(),
    environmentFilter: deploymentEnvironmentSchema.nullable(),
    eventTypes: z.array(deploymentStreamEventTypeSchema).nullable(),
    replayDefault: z.boolean(),
    replayLimitDefault: z.number().int().min(1).max(500),
    createdBy: z.string().nullable(),
    createdAt: z.date(),
    updatedAt: z.date(),
})
export type DeploymentStream = z.infer<typeof deploymentStreamSchema>

export const deploymentRollbackSchema = z.object({
    id: z.uuid(),
    fromDeploymentId: z.uuid(),
    toDeploymentId: z.uuid(),
    triggeredBy: z.string().nullable(),
    status: rollbackStatusSchema,
    reason: z.string().nullable(),
    startedAt: z.date().nullable(),
    completedAt: z.date().nullable(),
    failedAt: z.date().nullable(),
    errorMessage: z.string().nullable(),
    metadata: z.record(z.string(), z.unknown()).nullable(),
    createdAt: z.date(),
    updatedAt: z.date(),
})
export type DeploymentRollback = z.infer<typeof deploymentRollbackSchema>

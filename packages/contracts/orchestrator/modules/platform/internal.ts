import { oc } from '@orpc/contract'
import z from 'zod/v4'

import { standard, standardDomainErrorContracts } from '@deployer/orpc-utils'

/**
 * Platform persistence offered to the other tier services.
 *
 * The platform tables (config, plans, retention, legal holds, leases, event
 * logs/streams and app instances) are owned here; peers ask the orchestrator
 * instead of writing the tables directly. Every procedure is peer-only and
 * carries a signed system-actor claim. No procedure here returns a raw app
 * token: app-instance procedures accept only the stored token hash.
 */

const errors = (e: Parameters<typeof standardDomainErrorContracts>[0]) => [
    ...standardDomainErrorContracts(e),
]

const configKeySchema = z.string().min(1).max(300)

export const orchestratorPlatformConfigValueSchema = z.object({
    value: z.string(),
    updatedAt: z.coerce.date(),
    updatedBy: z.string().nullable(),
})

export const orchestratorPlatformConfigUpsertInputSchema = z.object({
    key: configKeySchema,
    value: z.string(),
    description: z.string().max(1000).nullable().optional(),
    updatedBy: z.string().max(300).nullable().optional(),
})

export const orchestratorPlatformConfigUpsertOutputSchema = z.object({
    updatedAt: z.coerce.date(),
})

export const orchestratorPlatformConfigDeleteInputSchema = z.object({
    key: configKeySchema,
})

export const orchestratorPlatformConfigDeleteOutputSchema = z.object({
    /** Deleted row value for the explicit key, or null when no row existed. */
    value: z.string().nullable(),
})

export const orchestratorPlatformConfigByPrefixInputSchema = z.object({
    prefix: z.literal('authz.mode.'),
})

export const orchestratorPlatformConfigByPrefixOutputSchema = z.object({
    entries: z.array(
        z.object({
            key: z.string(),
            value: z.string(),
        })
    ),
})

export const orchestratorPlatformPlanSchema = z.object({
    id: z.string(),
    name: z.string(),
    description: z.string().nullable(),
    seats: z.number().int(),
    projects: z.number().int(),
    services: z.number().int(),
    concurrency: z.number().int(),
    deploysPerMonth: z.number().int(),
    storageBytes: z.number().int().nonnegative(),
    createdAt: z.coerce.date(),
    updatedAt: z.coerce.date(),
})

export const orchestratorPlatformGetPlanInputSchema = z.object({
    planId: z.string().min(1).max(200),
})

export const orchestratorRetentionScopeSchema = z.enum([
    'platform_audit',
    'auth_audit',
    'runtime_logs',
])

export const orchestratorLegalHoldScopeSchema = z.enum([
    'platform_audit',
    'auth_audit',
])

export const orchestratorRetentionPolicySchema = z.object({
    id: z.string(),
    scope: orchestratorRetentionScopeSchema,
    enabled: z.boolean(),
    retentionDays: z.number().int(),
    maxRows: z.number().int().nullable(),
    updatedBy: z.string().nullable(),
    createdAt: z.coerce.date(),
    updatedAt: z.coerce.date(),
})

export const orchestratorRetentionPolicyInputSchema = z.object({
    scope: orchestratorRetentionScopeSchema,
})

export const orchestratorLeaseAcquiredInputSchema = z.object({
    lease: z.string().min(1).max(300),
    holderId: z.string().min(1).max(300),
    epoch: z.number().int().nonnegative(),
    acquiredAt: z.coerce.date(),
    expiresAt: z.coerce.date(),
})

export const orchestratorLeaseRenewedInputSchema = z.object({
    lease: z.string().min(1).max(300),
    holderId: z.string().min(1).max(300),
    epoch: z.number().int().nonnegative(),
    renewedAt: z.coerce.date(),
    expiresAt: z.coerce.date(),
})

export const orchestratorLeaseReleasedInputSchema = z.object({
    lease: z.string().min(1).max(300),
    holderId: z.string().min(1).max(300),
    epoch: z.number().int().nonnegative(),
    releasedAt: z.coerce.date(),
})

const okOutputSchema = z.object({ ok: z.literal(true) })

export const orchestratorEventLogRecordSchema = z.object({
    namespace: z.string().min(1).max(300),
    eventName: z.string().min(1).max(300),
    eventKey: z.string().min(1).max(300),
    sequence: z.number().int(),
    input: z.record(z.string(), z.unknown()),
    output: z.record(z.string(), z.unknown()),
    emittedAt: z.coerce.date(),
})

export const orchestratorEventLogAppendInputSchema = z.object({
    logs: z.array(orchestratorEventLogRecordSchema).min(1).max(1000),
})

export const orchestratorEventLogAppendOutputSchema = z.object({
    appended: z.number().int().nonnegative(),
})

export const orchestratorEventLogRecentByKeyInputSchema = z.object({
    namespace: z.string().min(1).max(300),
    eventName: z.string().min(1).max(300),
    eventKey: z.string().min(1).max(300),
    limit: z.number().int().min(1).max(1000),
})

export const orchestratorEventLogRecentByNameInputSchema = z.object({
    namespace: z.string().min(1).max(300),
    eventName: z.string().min(1).max(300),
    limit: z.number().int().min(1).max(1000),
})

export const orchestratorEventLogRecentOutputSchema = z.object({
    rows: z.array(orchestratorEventLogRecordSchema),
})

export const orchestratorEventStreamRowSchema = z.object({
    id: z.uuid(),
    name: z.string().min(1),
    namespace: z.string().min(1),
    description: z.string().nullable(),
    isActive: z.boolean(),
    scope: z.enum(['global', 'tenant', 'project', 'service', 'deployment']),
    scopeId: z.string().nullable(),
    filters: z.record(z.string(), z.unknown()).nullable(),
    replayDefault: z.boolean(),
    replayLimitDefault: z.number().int().min(1).max(500),
    createdBy: z.string().nullable(),
    createdAt: z.coerce.date(),
    updatedAt: z.coerce.date(),
})

export const orchestratorEventStreamListInputSchema = z.object({
    /** Opaque shared CoreEventStreamListInput query, bound by the server. */
    query: z.unknown(),
})

export const orchestratorEventStreamListOutputSchema = z.object({
    data: z.array(orchestratorEventStreamRowSchema),
    meta: z.object({
        total: z.number().int(),
        limit: z.number().int(),
        offset: z.number().int(),
        hasMore: z.boolean(),
    }),
})

export const orchestratorEventStreamFindInputSchema = z.object({
    id: z.uuid(),
})

export const orchestratorAppInstanceSchema = z.object({
    id: z.uuid(),
    label: z.string().min(1).max(300),
    kind: z.enum(['managed', 'external']),
    status: z.enum(['active', 'stale', 'revoked']),
    createdByUserId: z.string().nullable(),
    lastSeenAt: z.coerce.date(),
    createdAt: z.coerce.date(),
    updatedAt: z.coerce.date(),
})

export const orchestratorAppInstanceCreateInputSchema = z.object({
    label: z.string().min(1).max(300),
    kind: z.enum(['managed', 'external']),
    /** Accepts only the stored hash; raw tokens never cross this contract. */
    tokenHash: z.string().min(1).max(200),
    status: z.enum(['active', 'stale', 'revoked']).optional(),
    createdByUserId: z.string().max(300).nullable().optional(),
})

export const orchestratorAppInstanceFindByTokenHashInputSchema = z.object({
    tokenHash: z.string().min(1).max(200),
})

export const orchestratorAppInstanceHeartbeatInputSchema = z.object({
    tokenHash: z.string().min(1).max(200),
    now: z.coerce.date().optional(),
})

export const orchestratorAppInstanceHeartbeatOutputSchema = z.object({
    lastSeenAt: z.coerce.date().nullable(),
})

export const orchestratorAppInstanceListOutputSchema = z.object({
    instances: z.array(orchestratorAppInstanceSchema),
})

export const orchestratorAppInstanceRevokeInputSchema = z.object({
    instanceId: z.uuid(),
})

export const orchestratorAppInstanceRevokeOutputSchema = z.object({
    revoked: z.boolean(),
})

export const orchestratorAppInstanceSweepInputSchema = z.object({
    now: z.coerce.date().optional(),
})

export const orchestratorLegalHoldRowSchema = z.object({
    id: z.uuid(),
    scope: orchestratorLegalHoldScopeSchema,
    actorUserId: z.string().nullable(),
    resourceType: z.string().nullable(),
    resourceId: z.string().nullable(),
    projectId: z.string().nullable(),
    windowFrom: z.coerce.date().nullable(),
    windowTo: z.coerce.date().nullable(),
    reason: z.string(),
    createdBy: z.string(),
    releasedBy: z.string().nullable(),
    releasedAt: z.coerce.date().nullable(),
    createdAt: z.coerce.date(),
})

export const orchestratorLegalHoldListInputSchema = z.object({
    scope: orchestratorLegalHoldScopeSchema,
})

export const orchestratorLegalHoldListOutputSchema = z.object({
    holds: z.array(orchestratorLegalHoldRowSchema),
})

export const orchestratorLegalHoldCreateInputSchema = z
    .object({
        scope: orchestratorLegalHoldScopeSchema,
        actorUserId: z.string().trim().min(1).max(300).optional(),
        resourceType: z.string().trim().min(1).max(100).optional(),
        resourceId: z.string().trim().min(1).max(300).optional(),
        projectId: z.string().trim().min(1).max(300).optional(),
        windowFrom: z.iso.datetime().optional(),
        windowTo: z.iso.datetime().optional(),
        reason: z.string().trim().min(1).max(2_000),
        createdBy: z.string().trim().min(1).max(300),
    })
    .refine(
        (input) =>
            input.actorUserId !== undefined ||
            input.resourceId !== undefined ||
            input.projectId !== undefined,
        {
            message:
                'A legal hold must name an actor, a resource id or a project; a blanket hold is not implicit.',
            path: ['actorUserId'],
        }
    )
    .refine(
        (input) =>
            input.windowFrom === undefined ||
            input.windowTo === undefined ||
            new Date(input.windowTo).getTime() >=
                new Date(input.windowFrom).getTime(),
        {
            message: 'windowTo must be at or after windowFrom.',
            path: ['windowTo'],
        }
    )

export const orchestratorLegalHoldReleaseInputSchema = z.object({
    id: z.uuid(),
    scope: orchestratorLegalHoldScopeSchema,
    releasedBy: z.string().trim().min(1).max(300),
    releasedAt: z.iso.datetime(),
})

export const orchestratorLegalHoldReleaseOutputSchema = z.object({
    hold: orchestratorLegalHoldRowSchema.nullable(),
})

export const orchestratorRetentionRunTriggerSchema = z.enum([
    'scheduled',
    'manual',
])

export const orchestratorRetentionRunStatusSchema = z.enum([
    'succeeded',
    'failed',
    'partial',
])

export const orchestratorRetentionRunInputSchema = z.object({
    scope: orchestratorRetentionScopeSchema,
    trigger: orchestratorRetentionRunTriggerSchema,
    status: orchestratorRetentionRunStatusSchema,
    cutoff: z.coerce.date().nullable(),
    eligible: z.number().int().nullable(),
    deleted: z.number().int().nullable(),
    blockedByHold: z.number().int().nullable(),
    checkpointId: z.number().int().nullable(),
    error: z.string().nullable(),
    startedAt: z.coerce.date(),
    finishedAt: z.coerce.date().nullable(),
})

export const orchestratorRetentionRunRowSchema = z.object({
    id: z.number().int(),
    scope: orchestratorRetentionScopeSchema,
    trigger: orchestratorRetentionRunTriggerSchema,
    status: orchestratorRetentionRunStatusSchema,
    cutoff: z.coerce.date().nullable(),
    eligible: z.number().int().nullable(),
    deleted: z.number().int().nullable(),
    blockedByHold: z.number().int().nullable(),
    checkpointId: z.number().int().nullable(),
    error: z.string().nullable(),
    startedAt: z.coerce.date(),
    finishedAt: z.coerce.date().nullable(),
})

export const orchestratorSchemaVersionRowSchema = z.object({
    nodeId: z.string().min(1),
    schemaVersion: z.string().min(1),
    appliedMigrations: z.array(z.string()),
    appVersion: z.string().min(1),
    lastVerification: z.coerce.date(),
    createdAt: z.coerce.date(),
    updatedAt: z.coerce.date(),
})

export const orchestratorSeedVersionRowSchema = z.object({
    version: z.string().min(1),
    appliedAt: z.coerce.date(),
})

export const orchestratorPlatformAuditMetadataSchema = z
    .object({
        method: z.string().max(16).optional(),
        path: z.string().max(2048).optional(),
        status: z.number().int().min(100).max(599).optional(),
        changedKeys: z.array(z.string().min(1).max(256)).max(100).optional(),
        reason: z.string().min(1).max(2000).optional(),
    })
    .strict()

export const orchestratorPlatformAuditEventSchema = z.object({
    id: z.number().int(),
    occurredAt: z.coerce.date(),
    actorUserId: z.string().nullable(),
    actorLabel: z.string(),
    action: z.string(),
    resourceType: z.string(),
    resourceId: z.string().nullable(),
    projectId: z.string().nullable(),
    serviceId: z.string().nullable(),
    summary: z.string(),
    metadata: orchestratorPlatformAuditMetadataSchema,
    ip: z.string().nullable(),
    userAgent: z.string().nullable(),
    prevHash: z.string().nullable(),
    hash: z.string(),
})

export const orchestratorPlatformAuditEventAppendInputSchema = z.object({
    occurredAt: z.coerce.date().optional(),
    actorUserId: z.string().nullable().optional(),
    actorLabel: z.string(),
    action: z.string(),
    resourceType: z.string(),
    resourceId: z.string().nullable().optional(),
    projectId: z.string().nullable().optional(),
    serviceId: z.string().nullable().optional(),
    summary: z.string(),
    metadata: orchestratorPlatformAuditMetadataSchema
        .nullable()
        .optional(),
    ip: z.string().nullable().optional(),
    userAgent: z.string().nullable().optional(),
})

export const orchestratorPlatformAuditFilterInputSchema = z.object({
    from: z.coerce.date().optional(),
    to: z.coerce.date().optional(),
    actorUserId: z.string().trim().max(200).optional(),
    action: z.string().trim().max(200).optional(),
    resourceType: z.string().trim().max(100).optional(),
    resourceId: z.string().trim().max(300).optional(),
    projectId: z.string().trim().max(300).optional(),
    serviceId: z.string().trim().max(300).optional(),
    text: z.string().trim().max(200).optional(),
})

export const orchestratorPlatformAuditEventsListInputSchema =
    orchestratorPlatformAuditFilterInputSchema.extend({
        beforeId: z.number().int().optional(),
        limit: z.number().int().min(1).max(500).default(50),
    })

export const orchestratorPlatformAuditEventsListOutputSchema = z.object({
    rows: z.array(orchestratorPlatformAuditEventSchema),
    hasMore: z.boolean(),
})

export const orchestratorPlatformAuditEventsWindowInputSchema = z.object({
    fromId: z.number().int().optional(),
    toId: z.number().int().optional(),
    limit: z.number().int().min(1).max(5000).default(1000),
})

export const orchestratorPlatformAuditEventsWindowOutputSchema = z.object({
    rows: z.array(orchestratorPlatformAuditEventSchema),
    predecessorHash: z.string().nullable(),
})

export const orchestratorPlatformAuditEventsExportInputSchema = z.object({
    query: orchestratorPlatformAuditFilterInputSchema,
    limit: z.number().int().min(1).max(10000).default(10000),
})

export const orchestratorPlatformAuditEventsExportOutputSchema = z.object({
    rows: z.array(orchestratorPlatformAuditEventSchema),
    truncated: z.boolean(),
})

export const orchestratorPlatformAuditBoundarySchema = z.object({
    id: z.number().int(),
    occurredAt: z.coerce.date(),
    prevHash: z.string().nullable(),
    hash: z.string(),
})

export const orchestratorPlatformAuditCheckpointRowSchema = z.object({
    id: z.number().int(),
    createdAt: z.coerce.date(),
    cutoff: z.coerce.date(),
    lastPrunedId: z.number().int(),
    lastPrunedHash: z.string(),
    prunedCount: z.number().int(),
    checkpointHash: z.string(),
    previousCheckpointHash: z.string().nullable(),
})

export const orchestratorPlatformAuditStatsSchema = z.object({
    eventCount: z.number().int(),
    oldest: orchestratorPlatformAuditBoundarySchema.nullable(),
    newest: orchestratorPlatformAuditBoundarySchema.nullable(),
    checkpointCount: z.number().int(),
    latestCheckpoint: orchestratorPlatformAuditCheckpointRowSchema.nullable(),
})

export const orchestratorPlatformAuditCheckpointsListInputSchema = z.object(
    {
        limit: z.number().int().min(1).max(5000).default(1000),
    }
)

export const orchestratorPlatformAuditCheckpointsListOutputSchema = z.object(
    {
        rows: z.array(orchestratorPlatformAuditCheckpointRowSchema),
        hasOlder: z.boolean(),
    }
)

export const orchestratorPlatformAuditCheckpointDraftSchema = z.object({
    cutoff: z.coerce.date(),
    lastPrunedId: z.number().int(),
    lastPrunedHash: z.string(),
    prunedCount: z.number().int(),
    checkpointHash: z.string(),
    previousCheckpointHash: z.string().nullable(),
})

export const orchestratorPlatformAuditPruneInputSchema = z.object({
    cutoff: z.coerce.date(),
    rowCap: z.number().int().min(1),
    dryRun: z.boolean(),
    skipIfLocked: z.boolean().optional(),
})

export const orchestratorPlatformAuditPruneOutputSchema = z.object({
    eligible: z.number().int().nonnegative(),
    deleted: z.number().int().nonnegative(),
    blockedByHold: z.number().int().nonnegative(),
    truncated: z.boolean(),
    skippedByLock: z.boolean(),
    checkpoint: orchestratorPlatformAuditCheckpointRowSchema.nullable(),
    preview: orchestratorPlatformAuditCheckpointDraftSchema.nullable(),
})

export const orchestratorPlatformAuditCountInputSchema = z.object({
    from: z.coerce.date(),
    to: z.coerce.date(),
    action: z.string().optional(),
    resourceType: z.string().optional(),
})

export const orchestratorPlatformAuditCountOutputSchema = z.object({
    count: z.number().int().nonnegative(),
})

export const orchestratorPlatformAuditCountByActionOutputSchema = z.object({
    actions: z.array(
        z.object({
            action: z.string(),
            count: z.number().int().nonnegative(),
        })
    ),
})

export const orchestratorRetentionPolicyUpsertInputSchema = z.object({
    scope: orchestratorRetentionScopeSchema,
    enabled: z.boolean(),
    retentionDays: z.number().int(),
    maxRows: z.number().int().nullable(),
    updatedBy: z.string().nullable(),
})

export const orchestratorRetentionPolicyListOutputSchema = z.object({
    policies: z.array(orchestratorRetentionPolicySchema),
})

export const orchestratorLegalHoldListQueryInputSchema = z.object({
    scope: orchestratorLegalHoldScopeSchema.optional(),
    active: z.boolean().optional(),
    actorUserId: z.string().optional(),
    limit: z.number().int().min(1).max(501).default(500),
})

export const orchestratorLegalHoldFindInputSchema = z.object({
    id: z.uuid(),
})

export const orchestratorRetentionRunsListInputSchema = z.object({
    scope: orchestratorRetentionScopeSchema.optional(),
    status: orchestratorRetentionRunStatusSchema.optional(),
    from: z.coerce.date().optional(),
    to: z.coerce.date().optional(),
    limit: z.number().int().min(1).max(10000).default(10000),
})

export const orchestratorRetentionRunsListOutputSchema = z.object({
    runs: z.array(orchestratorRetentionRunRowSchema),
})

export const orchestratorComplianceSignatureAlgorithmSchema = z.enum([
    'hmac-sha256',
    'sha256-unkeyed',
])

export const orchestratorComplianceBundleSummarySchema = z.object({
    controlsTotal: z.number().int().nonnegative(),
    controlsSatisfied: z.number().int().nonnegative(),
    controlsPartial: z.number().int().nonnegative(),
    controlsNotEvidenced: z.number().int().nonnegative(),
    evidenceItems: z.number().int().nonnegative(),
    evidenceUnavailable: z.number().int().nonnegative(),
    chainOk: z.boolean(),
})

export const orchestratorComplianceEvidenceBundleRowSchema = z.object({
    id: z.uuid(),
    organizationId: z.string().nullable(),
    generatedBy: z.string(),
    generatedAt: z.coerce.date(),
    periodFrom: z.coerce.date(),
    periodTo: z.coerce.date(),
    schemaVersion: z.string(),
    controlMapVersion: z.string(),
    payload: z.record(z.string(), z.unknown()),
    payloadHash: z.string(),
    signature: z.string(),
    signatureAlgorithm: orchestratorComplianceSignatureAlgorithmSchema,
    signingKeyId: z.string().nullable(),
    summary: orchestratorComplianceBundleSummarySchema,
    caveats: z.array(z.string()),
    createdAt: z.coerce.date(),
})

export const orchestratorComplianceEvidenceBundleInsertInputSchema = z.object(
    {
        id: z.uuid().optional(),
        organizationId: z.string().nullable().optional(),
        generatedBy: z.string(),
        generatedAt: z.coerce.date().optional(),
        periodFrom: z.coerce.date(),
        periodTo: z.coerce.date(),
        schemaVersion: z.string(),
        controlMapVersion: z.string(),
        payload: z.record(z.string(), z.unknown()),
        payloadHash: z.string(),
        signature: z.string(),
        signatureAlgorithm: orchestratorComplianceSignatureAlgorithmSchema,
        signingKeyId: z.string().nullable().optional(),
        summary: orchestratorComplianceBundleSummarySchema,
        caveats: z.array(z.string()).optional(),
        createdAt: z.coerce.date().optional(),
    }
)

export const orchestratorComplianceEvidenceBundlesListInputSchema = z.object({
    limit: z.number().int().min(1).max(200).default(20),
    beforeId: z.uuid().optional(),
})

export const orchestratorComplianceEvidenceBundlesPageSchema = z.object({
    rows: z.array(orchestratorComplianceEvidenceBundleRowSchema),
    hasMore: z.boolean(),
    nextCursor: z.uuid().nullable(),
})

export const orchestratorComplianceEvidenceBundleGetInputSchema = z.object({
    id: z.uuid(),
})

export const orchestratorDsarSourceSchema = z.object({
    source: z.string(),
    status: z.enum(['collected', 'unavailable']),
    reason: z.string().optional(),
})

export const orchestratorDsarRefusalCodeSchema = z.enum([
    'legal-hold',
    'sole-organization-owner',
    'self-request',
    'open-access-review',
])

export const orchestratorDsarKindSchema = z.enum(['export', 'erasure'])

export const orchestratorDsarStatusSchema = z.enum([
    'completed',
    'refused',
    'failed',
])

export const orchestratorDsarRequestRowSchema = z.object({
    id: z.uuid(),
    organizationId: z.string().nullable(),
    subjectUserId: z.string().nullable(),
    subjectEmail: z.string(),
    kind: orchestratorDsarKindSchema,
    status: orchestratorDsarStatusSchema,
    requestedBy: z.string(),
    reason: z.string().nullable(),
    refusalCode: orchestratorDsarRefusalCodeSchema.nullable(),
    refusalReason: z.string().nullable(),
    sources: z.array(orchestratorDsarSourceSchema),
    artifact: z.record(z.string(), z.unknown()).nullable(),
    artifactHash: z.string().nullable(),
    completedAt: z.coerce.date().nullable(),
    createdAt: z.coerce.date(),
    updatedAt: z.coerce.date(),
})

export const orchestratorDsarRequestInsertInputSchema = z.object({
    id: z.uuid().optional(),
    organizationId: z.string().nullable().optional(),
    subjectUserId: z.string().nullable().optional(),
    subjectEmail: z.string(),
    kind: orchestratorDsarKindSchema,
    status: orchestratorDsarStatusSchema,
    requestedBy: z.string(),
    reason: z.string().nullable().optional(),
    refusalCode: orchestratorDsarRefusalCodeSchema.nullable().optional(),
    refusalReason: z.string().nullable().optional(),
    sources: z.array(orchestratorDsarSourceSchema).optional(),
    artifact: z.record(z.string(), z.unknown()).nullable().optional(),
    artifactHash: z.string().nullable().optional(),
    completedAt: z.coerce.date().nullable().optional(),
    createdAt: z.coerce.date().optional(),
    updatedAt: z.coerce.date().optional(),
})

export const orchestratorDsarRequestPatchSchema = z.object({
    organizationId: z.string().nullable().optional(),
    subjectUserId: z.string().nullable().optional(),
    subjectEmail: z.string().optional(),
    kind: orchestratorDsarKindSchema.optional(),
    status: orchestratorDsarStatusSchema.optional(),
    requestedBy: z.string().optional(),
    reason: z.string().nullable().optional(),
    refusalCode: orchestratorDsarRefusalCodeSchema.nullable().optional(),
    refusalReason: z.string().nullable().optional(),
    sources: z.array(orchestratorDsarSourceSchema).optional(),
    artifact: z.record(z.string(), z.unknown()).nullable().optional(),
    artifactHash: z.string().nullable().optional(),
    completedAt: z.coerce.date().nullable().optional(),
    createdAt: z.coerce.date().optional(),
    updatedAt: z.coerce.date().optional(),
})

export const orchestratorDsarRequestUpdateInputSchema = z.object({
    id: z.uuid(),
    patch: orchestratorDsarRequestPatchSchema,
})

export const orchestratorDsarRequestsListInputSchema = z.object({
    limit: z.number().int().min(1).max(200).default(20),
    beforeId: z.uuid().optional(),
    status: orchestratorDsarStatusSchema.optional(),
    kind: orchestratorDsarKindSchema.optional(),
})

export const orchestratorDsarRequestsPageSchema = z.object({
    rows: z.array(orchestratorDsarRequestRowSchema),
    hasMore: z.boolean(),
    nextCursor: z.uuid().nullable(),
})

export const orchestratorDsarRequestGetInputSchema = z.object({
    id: z.uuid(),
})

export const orchestratorDsarRequestSummaryInputSchema = z.object({
    from: z.coerce.date(),
    to: z.coerce.date(),
})

export const orchestratorDsarRequestSummaryOutputSchema = z.object({
    rows: z.array(
        z.object({
            kind: orchestratorDsarKindSchema,
            status: orchestratorDsarStatusSchema,
            refusalCode: orchestratorDsarRefusalCodeSchema.nullable(),
            count: z.number().int().nonnegative(),
        })
    ),
})

/**
 * Upgrade-run history and applied-migration journal, hosted on the platform
 * database by the orchestrator. The BFF composes the upgrade screen and reads/
 * writes these rows through this peer-only contract.
 */
export const orchestratorUpgradeRunStatusSchema = z.enum([
    'planned',
    'backup_verified',
    'orchestrator_replaced',
    'tier_rolling',
    'agent_rolling',
    'succeeded',
    'rolled_back',
    'failed',
])

export type OrchestratorUpgradeRunStatus = z.infer<
    typeof orchestratorUpgradeRunStatusSchema
>

export const orchestratorUpgradeStepIdSchema = z.enum([
    'planned',
    'backup_verified',
    'orchestrator_replaced',
    'tier_rolling',
    'agent_rolling',
    'succeeded',
])

export const orchestratorUpgradeStepStateSchema = z.enum([
    'pending',
    'active',
    'done',
    'failed',
    'skipped',
    'unknown',
])

export const orchestratorUpgradeStepSchema = z.object({
    id: orchestratorUpgradeStepIdSchema,
    label: z.string(),
    state: orchestratorUpgradeStepStateSchema,
    detail: z.string().nullable(),
})

export type OrchestratorUpgradeStep = z.infer<
    typeof orchestratorUpgradeStepSchema
>

export const orchestratorUpgradePreflightCheckIdSchema = z.enum([
    'version',
    'migrations',
    'images',
    'disk',
])

export const orchestratorUpgradePreflightCheckSchema = z.object({
    id: orchestratorUpgradePreflightCheckIdSchema,
    label: z.string(),
    outcome: z.enum(['ok', 'failed', 'unknown']),
    detail: z.string(),
    fix: z.string().nullable(),
})

export const orchestratorUpgradePreflightSchema = z.object({
    ready: z.boolean(),
    currentVersion: z.string().nullable(),
    targetVersion: z.string().nullable(),
    checks: z.array(orchestratorUpgradePreflightCheckSchema),
    checkedAt: z.string(),
})

export type OrchestratorUpgradePreflight = z.infer<
    typeof orchestratorUpgradePreflightSchema
>

export const orchestratorUpgradeRunChannelSchema = z.enum(['stable', 'canary'])
export const orchestratorUpgradeRunImageSourceSchema = z.enum([
    'registry',
    'local-build',
])

export const orchestratorUpgradeRunRecordSchema = z.object({
    id: z.uuid(),
    planId: z.string(),
    operationId: z.string().nullable(),
    status: orchestratorUpgradeRunStatusSchema,
    channel: orchestratorUpgradeRunChannelSchema.nullable(),
    currentVersion: z.string().nullable(),
    targetVersion: z.string(),
    imageSource: orchestratorUpgradeRunImageSourceSchema.nullable(),
    preflight: orchestratorUpgradePreflightSchema,
    steps: z.array(orchestratorUpgradeStepSchema),
    attempts: z.number().int().positive(),
    detail: z.string().nullable(),
    createdBy: z.string().nullable(),
    createdAt: z.string(),
    updatedAt: z.string(),
    backupId: z.uuid().nullable(),
    backupVerifiedAt: z.string().nullable(),
})

export type OrchestratorUpgradeRunRecord = z.infer<
    typeof orchestratorUpgradeRunRecordSchema
>

export const orchestratorUpgradeRunsOutputSchema = z.object({
    runs: z.array(orchestratorUpgradeRunRecordSchema),
})

export type OrchestratorUpgradeRunsOutput = z.infer<
    typeof orchestratorUpgradeRunsOutputSchema
>

export const orchestratorUpgradeRunPlanInputSchema = z.object({
    planId: z.string().min(1).max(300),
})

export type OrchestratorUpgradeRunPlanInput = z.infer<
    typeof orchestratorUpgradeRunPlanInputSchema
>

export const orchestratorUpgradeRunOperationInputSchema = z.object({
    operationId: z.string().min(1).max(300),
})

export type OrchestratorUpgradeRunOperationInput = z.infer<
    typeof orchestratorUpgradeRunOperationInputSchema
>

export const orchestratorUpgradeRunListInputSchema = z.object({
    limit: z.number().int().min(1).max(50).default(20),
})

export type OrchestratorUpgradeRunListInput = z.infer<
    typeof orchestratorUpgradeRunListInputSchema
>

export const orchestratorUpgradeRunUpsertInputSchema = z.object({
    planId: z.string().min(1).max(300),
    operationId: z.string().min(1).max(300).nullable(),
    status: orchestratorUpgradeRunStatusSchema,
    channel: orchestratorUpgradeRunChannelSchema,
    currentVersion: z.string().nullable(),
    targetVersion: z.string(),
    imageSource: orchestratorUpgradeRunImageSourceSchema,
    preflight: orchestratorUpgradePreflightSchema,
    steps: z.array(orchestratorUpgradeStepSchema),
    createdBy: z.string().nullable(),
})

export type OrchestratorUpgradeRunUpsertInput = z.infer<
    typeof orchestratorUpgradeRunUpsertInputSchema
>

export const orchestratorUpgradeRunPatchSchema = z.object({
    operationId: z.string().min(1).max(300).nullable().optional(),
    status: orchestratorUpgradeRunStatusSchema.optional(),
    steps: z.array(orchestratorUpgradeStepSchema).optional(),
    detail: z.string().nullable().optional(),
    preflight: orchestratorUpgradePreflightSchema.optional(),
    backupId: z.uuid().nullable().optional(),
    backupVerifiedAt: z.coerce.date().nullable().optional(),
    incrementAttempts: z.boolean().optional(),
})

export type OrchestratorUpgradeRunPatch = z.infer<
    typeof orchestratorUpgradeRunPatchSchema
>

export const orchestratorUpgradeRunUpdateInputSchema = z.object({
    planId: z.string().min(1).max(300),
    patch: orchestratorUpgradeRunPatchSchema,
})

export type OrchestratorUpgradeRunUpdateInput = z.infer<
    typeof orchestratorUpgradeRunUpdateInputSchema
>

export const orchestratorUpgradeRunMirrorInputSchema = z.object({
    planId: z.string().min(1).max(300),
    operationId: z.string().min(1).max(300).nullable(),
    status: orchestratorUpgradeRunStatusSchema,
    currentVersion: z.string().nullable(),
    targetVersion: z.string(),
    steps: z.array(orchestratorUpgradeStepSchema),
    detail: z.string().nullable(),
    backupId: z.uuid().nullable().optional(),
    backupVerifiedAt: z.coerce.date().nullable().optional(),
})

export type OrchestratorUpgradeRunMirrorInput = z.infer<
    typeof orchestratorUpgradeRunMirrorInputSchema
>

export const orchestratorAppliedMigrationJournalSchema = z.discriminatedUnion(
    'ok',
    [
        z.object({
            ok: z.literal(true),
            applied: z.number().int().nonnegative(),
            latestMillis: z.number().int().nullable(),
        }),
        z.object({
            ok: z.literal(false),
            reason: z.string(),
        }),
    ]
)

export type OrchestratorAppliedMigrationJournal = z.infer<
    typeof orchestratorAppliedMigrationJournalSchema
>

export const orchestratorAppliedMigrationJournalOutputSchema = z.object({
    journal: orchestratorAppliedMigrationJournalSchema,
})

export type OrchestratorAppliedMigrationJournalOutput = z.infer<
    typeof orchestratorAppliedMigrationJournalOutputSchema
>

const upgradeRunLatestOps = standard.zod(
    orchestratorUpgradeRunRecordSchema,
    'orchestratorUpgradeRunLatest'
)

export const orchestratorUpgradeRunLatestContract = upgradeRunLatestOps
    .create()
    .path('/internal/orchestrator/platform/upgrade/runs/latest')
    .input((b) => b.body(z.object({})))
    .output(orchestratorUpgradeRunRecordSchema.nullable())
    .errors(errors)
    .build()

const upgradeRunFindByPlanOps = standard.zod(
    orchestratorUpgradeRunRecordSchema,
    'orchestratorUpgradeRunFindByPlan'
)

export const orchestratorUpgradeRunFindByPlanContract =
    upgradeRunFindByPlanOps
        .create()
        .path('/internal/orchestrator/platform/upgrade/runs/by-plan')
        .input((b) => b.body(orchestratorUpgradeRunPlanInputSchema))
        .output(orchestratorUpgradeRunRecordSchema.nullable())
        .errors(errors)
        .build()

const upgradeRunFindByOperationOps = standard.zod(
    orchestratorUpgradeRunRecordSchema,
    'orchestratorUpgradeRunFindByOperation'
)

export const orchestratorUpgradeRunFindByOperationContract =
    upgradeRunFindByOperationOps
        .create()
        .path('/internal/orchestrator/platform/upgrade/runs/by-operation')
        .input((b) => b.body(orchestratorUpgradeRunOperationInputSchema))
        .output(orchestratorUpgradeRunRecordSchema.nullable())
        .errors(errors)
        .build()

const upgradeRunListOps = standard.zod(
    orchestratorUpgradeRunsOutputSchema,
    'orchestratorUpgradeRunList'
)

export const orchestratorUpgradeRunListContract = upgradeRunListOps
    .create()
    .path('/internal/orchestrator/platform/upgrade/runs/list')
    .input((b) => b.body(orchestratorUpgradeRunListInputSchema))
    .output(orchestratorUpgradeRunsOutputSchema)
    .errors(errors)
    .build()

const upgradeRunUpsertOps = standard.zod(
    orchestratorUpgradeRunRecordSchema,
    'orchestratorUpgradeRunUpsertFromPlan'
)

export const orchestratorUpgradeRunUpsertContract = upgradeRunUpsertOps
    .create()
    .path('/internal/orchestrator/platform/upgrade/runs/upsert')
    .input((b) => b.body(orchestratorUpgradeRunUpsertInputSchema))
    .output(orchestratorUpgradeRunRecordSchema)
    .errors(errors)
    .build()

const upgradeRunUpdateOps = standard.zod(
    orchestratorUpgradeRunRecordSchema,
    'orchestratorUpgradeRunUpdateByPlan'
)

export const orchestratorUpgradeRunUpdateContract = upgradeRunUpdateOps
    .create()
    .path('/internal/orchestrator/platform/upgrade/runs/update')
    .input((b) => b.body(orchestratorUpgradeRunUpdateInputSchema))
    .output(orchestratorUpgradeRunRecordSchema.nullable())
    .errors(errors)
    .build()

const upgradeRunMirrorOps = standard.zod(
    orchestratorUpgradeRunRecordSchema,
    'orchestratorUpgradeRunMirrorObserved'
)

export const orchestratorUpgradeRunMirrorContract = upgradeRunMirrorOps
    .create()
    .path('/internal/orchestrator/platform/upgrade/runs/mirror')
    .input((b) => b.body(orchestratorUpgradeRunMirrorInputSchema))
    .output(orchestratorUpgradeRunRecordSchema)
    .errors(errors)
    .build()

const appliedMigrationJournalOps = standard.zod(
    orchestratorAppliedMigrationJournalOutputSchema,
    'orchestratorAppliedMigrationJournalRead'
)

export const orchestratorAppliedMigrationJournalContract =
    appliedMigrationJournalOps
        .create()
        .path('/internal/orchestrator/platform/upgrade/migrations/journal')
        .input((b) => b.body(z.object({})))
        .output(orchestratorAppliedMigrationJournalOutputSchema)
        .errors(errors)
        .build()

/**
 * Platform backup schedule and attempt ledger, hosted on the platform
 * database by the orchestrator. The BFF scheduler and screen reach these rows
 * through the peer-only platform internal contract.
 */
export const orchestratorBackupScheduleRowSchema = z.object({
    id: z.string(),
    enabled: z.boolean(),
    intervalSeconds: z.number().int(),
    retentionKeep: z.number().int(),
    drillAfter: z.boolean(),
    leaseOwner: z.string().nullable(),
    leaseUntil: z.date().nullable(),
    lastAttemptAt: z.date().nullable(),
    lastSuccessAt: z.date().nullable(),
    lastBackupId: z.uuid().nullable(),
    lastError: z.string().nullable(),
    updatedBy: z.string().nullable(),
    createdAt: z.date(),
    updatedAt: z.date(),
})

export type OrchestratorBackupScheduleRow = z.infer<
    typeof orchestratorBackupScheduleRowSchema
>

export const orchestratorBackupScheduleUpdateInputSchema = z.object({
    enabled: z.boolean(),
    intervalSeconds: z.number().int(),
    retentionKeep: z.number().int(),
    drillAfter: z.boolean(),
    updatedBy: z.string().nullable(),
})

export type OrchestratorBackupScheduleUpdateInput = z.infer<
    typeof orchestratorBackupScheduleUpdateInputSchema
>

export const orchestratorBackupScheduleClaimLeaseInputSchema = z.object({
    owner: z.string().min(1).max(300),
    ttlMs: z.number().int().positive(),
})

export type OrchestratorBackupScheduleClaimLeaseInput = z.infer<
    typeof orchestratorBackupScheduleClaimLeaseInputSchema
>

export const orchestratorBackupScheduleClaimLeaseOutputSchema = z.object({
    claimed: z.boolean(),
})

export const orchestratorBackupScheduleReleaseLeaseInputSchema = z.object({
    owner: z.string().min(1).max(300),
})

export const orchestratorBackupScheduleMarkAttemptInputSchema = z.object({
    at: z.coerce.date(),
})

export type OrchestratorBackupScheduleMarkAttemptInput = z.infer<
    typeof orchestratorBackupScheduleMarkAttemptInputSchema
>

export const orchestratorBackupScheduleMarkSuccessInputSchema = z.object({
    at: z.coerce.date(),
    backupId: z.uuid(),
})

export type OrchestratorBackupScheduleMarkSuccessInput = z.infer<
    typeof orchestratorBackupScheduleMarkSuccessInputSchema
>

export const orchestratorBackupScheduleMarkErrorInputSchema = z.object({
    error: z.string(),
})

export type OrchestratorBackupScheduleMarkErrorInput = z.infer<
    typeof orchestratorBackupScheduleMarkErrorInputSchema
>

export const orchestratorBackupRunRowSchema = z.object({
    id: z.uuid(),
    scheduleId: z.string(),
    trigger: z.enum(['scheduled', 'manual']),
    status: z.enum(['running', 'completed', 'failed']),
    backupId: z.uuid().nullable(),
    sizeBytes: z.number().int().nullable(),
    sha256: z.string().nullable(),
    drillStatus: z.enum(['not-requested', 'passed', 'failed']),
    drillMessage: z.string().nullable(),
    pruned: z.number().int(),
    error: z.string().nullable(),
    startedAt: z.date(),
    finishedAt: z.date().nullable(),
})

export type OrchestratorBackupRunRow = z.infer<
    typeof orchestratorBackupRunRowSchema
>

export const orchestratorBackupRunListOutputSchema = z.object({
    runs: z.array(orchestratorBackupRunRowSchema),
})

export const orchestratorBackupRunStartInputSchema = z.object({
    trigger: z.enum(['scheduled', 'manual']),
    startedAt: z.coerce.date(),
})

export type OrchestratorBackupRunStartInput = z.infer<
    typeof orchestratorBackupRunStartInputSchema
>

export const orchestratorBackupRunFinishInputSchema = z.object({
    id: z.uuid(),
    status: z.enum(['completed', 'failed']),
    backupId: z.uuid().nullable(),
    sizeBytes: z.number().int().nullable(),
    sha256: z.string().nullable(),
    drillStatus: z.enum(['not-requested', 'passed', 'failed']),
    drillMessage: z.string().nullable(),
    pruned: z.number().int(),
    error: z.string().nullable(),
    finishedAt: z.coerce.date(),
})

export type OrchestratorBackupRunFinishInput = z.infer<
    typeof orchestratorBackupRunFinishInputSchema
>

export const orchestratorBackupRunRecordDrillInputSchema = z.object({
    id: z.uuid(),
    drillStatus: z.enum(['not-requested', 'passed', 'failed']),
    drillMessage: z.string().nullable(),
})

export type OrchestratorBackupRunRecordDrillInput = z.infer<
    typeof orchestratorBackupRunRecordDrillInputSchema
>

export const orchestratorBackupRunRecordPrunedInputSchema = z.object({
    id: z.uuid(),
    pruned: z.number().int(),
})

export type OrchestratorBackupRunRecordPrunedInput = z.infer<
    typeof orchestratorBackupRunRecordPrunedInputSchema
>

export const orchestratorBackupRunListInputSchema = z.object({
    limit: z.number().int().positive().max(1_000),
})

export const orchestratorBackupOkOutputSchema = z.object({
    ok: z.literal(true),
})

const backupScheduleReadOps = standard.zod(
    orchestratorBackupScheduleRowSchema,
    'orchestratorBackupScheduleRead'
)

export const orchestratorBackupScheduleReadContract = backupScheduleReadOps
    .create()
    .path('/internal/orchestrator/platform/backups/schedule/read')
    .input((b) => b.body(z.object({})))
    .output(orchestratorBackupScheduleRowSchema.nullable())
    .errors(errors)
    .build()

const backupScheduleEnsureOps = standard.zod(
    orchestratorBackupScheduleRowSchema,
    'orchestratorBackupScheduleEnsure'
)

export const orchestratorBackupScheduleEnsureContract = backupScheduleEnsureOps
    .create()
    .path('/internal/orchestrator/platform/backups/schedule/ensure')
    .input((b) => b.body(z.object({})))
    .output(orchestratorBackupScheduleRowSchema)
    .errors(errors)
    .build()

const backupScheduleUpdateOps = standard.zod(
    orchestratorBackupScheduleRowSchema,
    'orchestratorBackupScheduleUpdate'
)

export const orchestratorBackupScheduleUpdateContract = backupScheduleUpdateOps
    .create()
    .path('/internal/orchestrator/platform/backups/schedule/update')
    .input((b) =>
        b.body(orchestratorBackupScheduleUpdateInputSchema)
    )
    .output(orchestratorBackupScheduleRowSchema)
    .errors(errors)
    .build()

const backupScheduleClaimLeaseOps = standard.zod(
    orchestratorBackupScheduleClaimLeaseOutputSchema,
    'orchestratorBackupScheduleClaimLease'
)

export const orchestratorBackupScheduleClaimLeaseContract =
    backupScheduleClaimLeaseOps
        .create()
        .path('/internal/orchestrator/platform/backups/schedule/claim-lease')
        .input((b) =>
            b.body(orchestratorBackupScheduleClaimLeaseInputSchema)
        )
        .output(orchestratorBackupScheduleClaimLeaseOutputSchema)
        .errors(errors)
        .build()

const backupScheduleReleaseLeaseOps = standard.zod(
    orchestratorBackupOkOutputSchema,
    'orchestratorBackupScheduleReleaseLease'
)

export const orchestratorBackupScheduleReleaseLeaseContract =
    backupScheduleReleaseLeaseOps
        .create()
        .path('/internal/orchestrator/platform/backups/schedule/release-lease')
        .input((b) =>
            b.body(orchestratorBackupScheduleReleaseLeaseInputSchema)
        )
        .output(orchestratorBackupOkOutputSchema)
        .errors(errors)
        .build()

const backupScheduleMarkAttemptOps = standard.zod(
    orchestratorBackupOkOutputSchema,
    'orchestratorBackupScheduleMarkAttempt'
)

export const orchestratorBackupScheduleMarkAttemptContract =
    backupScheduleMarkAttemptOps
        .create()
        .path('/internal/orchestrator/platform/backups/schedule/mark-attempt')
        .input((b) =>
            b.body(orchestratorBackupScheduleMarkAttemptInputSchema)
        )
        .output(orchestratorBackupOkOutputSchema)
        .errors(errors)
        .build()

const backupScheduleMarkSuccessOps = standard.zod(
    orchestratorBackupOkOutputSchema,
    'orchestratorBackupScheduleMarkSuccess'
)

export const orchestratorBackupScheduleMarkSuccessContract =
    backupScheduleMarkSuccessOps
        .create()
        .path('/internal/orchestrator/platform/backups/schedule/mark-success')
        .input((b) =>
            b.body(orchestratorBackupScheduleMarkSuccessInputSchema)
        )
        .output(orchestratorBackupOkOutputSchema)
        .errors(errors)
        .build()

const backupScheduleMarkErrorOps = standard.zod(
    orchestratorBackupOkOutputSchema,
    'orchestratorBackupScheduleMarkError'
)

export const orchestratorBackupScheduleMarkErrorContract =
    backupScheduleMarkErrorOps
        .create()
        .path('/internal/orchestrator/platform/backups/schedule/mark-error')
        .input((b) =>
            b.body(orchestratorBackupScheduleMarkErrorInputSchema)
        )
        .output(orchestratorBackupOkOutputSchema)
        .errors(errors)
        .build()

const backupRunStartOps = standard.zod(
    orchestratorBackupRunRowSchema,
    'orchestratorBackupRunStart'
)

export const orchestratorBackupRunStartContract = backupRunStartOps
    .create()
    .path('/internal/orchestrator/platform/backups/runs/start')
    .input((b) => b.body(orchestratorBackupRunStartInputSchema))
    .output(orchestratorBackupRunRowSchema)
    .errors(errors)
    .build()

const backupRunFinishOps = standard.zod(
    orchestratorBackupRunRowSchema,
    'orchestratorBackupRunFinish'
)

export const orchestratorBackupRunFinishContract = backupRunFinishOps
    .create()
    .path('/internal/orchestrator/platform/backups/runs/finish')
    .input((b) => b.body(orchestratorBackupRunFinishInputSchema))
    .output(orchestratorBackupRunRowSchema.nullable())
    .errors(errors)
    .build()

const backupRunRecordDrillOps = standard.zod(
    orchestratorBackupOkOutputSchema,
    'orchestratorBackupRunRecordDrill'
)

export const orchestratorBackupRunRecordDrillContract =
    backupRunRecordDrillOps
        .create()
        .path('/internal/orchestrator/platform/backups/runs/drill')
        .input((b) =>
            b.body(orchestratorBackupRunRecordDrillInputSchema)
        )
        .output(orchestratorBackupOkOutputSchema)
        .errors(errors)
        .build()

const backupRunRecordPrunedOps = standard.zod(
    orchestratorBackupOkOutputSchema,
    'orchestratorBackupRunRecordPruned'
)

export const orchestratorBackupRunRecordPrunedContract =
    backupRunRecordPrunedOps
        .create()
        .path('/internal/orchestrator/platform/backups/runs/pruned')
        .input((b) =>
            b.body(orchestratorBackupRunRecordPrunedInputSchema)
        )
        .output(orchestratorBackupOkOutputSchema)
        .errors(errors)
        .build()

const backupRunListOps = standard.zod(
    orchestratorBackupRunListOutputSchema,
    'orchestratorBackupRunList'
)

export const orchestratorBackupRunListContract = backupRunListOps
    .create()
    .path('/internal/orchestrator/platform/backups/runs/list')
    .input((b) => b.body(orchestratorBackupRunListInputSchema))
    .output(orchestratorBackupRunListOutputSchema)
    .errors(errors)
    .build()

export const orchestratorPlatformProbeDatabaseInputSchema = z.object({
    url: z.string().min(1),
})

export const orchestratorPlatformProbeDatabaseOutputSchema = z.object({
    reachable: z.boolean(),
    latencyMs: z.number(),
    error: z.string().optional(),
})

const setupProbeDatabaseOps = standard.zod(
    orchestratorPlatformProbeDatabaseOutputSchema,
    'orchestratorPlatformProbeDatabase'
)

export const orchestratorPlatformProbeDatabaseContract = setupProbeDatabaseOps
    .create()
    .path('/internal/orchestrator/platform/setup/probe-database')
    .input((b) => b.body(orchestratorPlatformProbeDatabaseInputSchema))
    .output(orchestratorPlatformProbeDatabaseOutputSchema)
    .errors(errors)
    .build()

export const orchestratorPlatformInternalContract = oc.router({
        getConfig: standard
            .zod(
                orchestratorPlatformConfigValueSchema,
                'orchestratorPlatformConfigGet'
            )
            .create()
            .path('/internal/orchestrator/platform/config/get')
            .input((b) =>
                b.body(z.object({ key: configKeySchema }))
            )
            .output(orchestratorPlatformConfigValueSchema.nullable())
            .errors(errors)
            .build(),
        upsertConfig: standard
            .zod(
                orchestratorPlatformConfigUpsertOutputSchema,
                'orchestratorPlatformConfigUpsert'
            )
            .create()
            .path('/internal/orchestrator/platform/config/upsert')
            .input((b) => b.body(orchestratorPlatformConfigUpsertInputSchema))
            .output(orchestratorPlatformConfigUpsertOutputSchema)
            .errors(errors)
            .build(),
        deleteConfig: standard
            .zod(
                orchestratorPlatformConfigDeleteOutputSchema,
                'orchestratorPlatformConfigDelete'
            )
            .create()
            .path('/internal/orchestrator/platform/config/delete')
            .input((b) => b.body(orchestratorPlatformConfigDeleteInputSchema))
            .output(orchestratorPlatformConfigDeleteOutputSchema)
            .errors(errors)
            .build(),
        listConfigByPrefix: standard
            .zod(
                orchestratorPlatformConfigByPrefixOutputSchema,
                'orchestratorPlatformConfigListByPrefix'
            )
            .create()
            .path('/internal/orchestrator/platform/config/by-prefix')
            .input((b) => b.body(orchestratorPlatformConfigByPrefixInputSchema))
            .output(orchestratorPlatformConfigByPrefixOutputSchema)
            .errors(errors)
            .build(),
        getPlatformPlan: standard
            .zod(
                orchestratorPlatformPlanSchema,
                'orchestratorPlatformPlanGet'
            )
            .create()
            .path('/internal/orchestrator/platform/plans/get')
            .input((b) => b.body(orchestratorPlatformGetPlanInputSchema))
            .output(orchestratorPlatformPlanSchema.nullable())
            .errors(errors)
            .build(),
        getRetentionPolicy: standard
            .zod(
                orchestratorRetentionPolicySchema,
                'orchestratorPlatformRetentionPolicyGet'
            )
            .create()
            .path('/internal/orchestrator/platform/retention-policies/get')
            .input((b) => b.body(orchestratorRetentionPolicyInputSchema))
            .output(orchestratorRetentionPolicySchema.nullable())
            .errors(errors)
            .build(),
        listSchemaVersions: standard
            .zod(
                z.object({
                    versions: z.array(orchestratorSchemaVersionRowSchema),
                }),
                'orchestratorPlatformSchemaVersionsList'
            )
            .create()
            .path('/internal/orchestrator/platform/schema-versions/list')
            .input((b) => b.body(z.object({})))
            .output(
                z.object({
                    versions: z.array(orchestratorSchemaVersionRowSchema),
                })
            )
            .errors(errors)
            .build(),
        listSeedVersions: standard
            .zod(
                z.object({
                    versions: z.array(orchestratorSeedVersionRowSchema),
                }),
                'orchestratorPlatformSeedVersionsList'
            )
            .create()
            .path('/internal/orchestrator/platform/seed-versions/list')
            .input((b) => b.body(z.object({})))
            .output(
                z.object({
                    versions: z.array(orchestratorSeedVersionRowSchema),
                })
            )
            .errors(errors)
            .build(),
        recordLeaseAcquired: standard
            .zod(okOutputSchema, 'orchestratorPlatformLeaseAcquired')
            .create()
            .path('/internal/orchestrator/platform/leases/acquired')
            .input((b) => b.body(orchestratorLeaseAcquiredInputSchema))
            .output(okOutputSchema)
            .errors(errors)
            .build(),
        recordLeaseRenewed: standard
            .zod(okOutputSchema, 'orchestratorPlatformLeaseRenewed')
            .create()
            .path('/internal/orchestrator/platform/leases/renewed')
            .input((b) => b.body(orchestratorLeaseRenewedInputSchema))
            .output(okOutputSchema)
            .errors(errors)
            .build(),
        recordLeaseReleased: standard
            .zod(okOutputSchema, 'orchestratorPlatformLeaseReleased')
            .create()
            .path('/internal/orchestrator/platform/leases/released')
            .input((b) => b.body(orchestratorLeaseReleasedInputSchema))
            .output(okOutputSchema)
            .errors(errors)
            .build(),
        appendEventLogs: standard
            .zod(
                orchestratorEventLogAppendOutputSchema,
                'orchestratorPlatformEventLogsAppend'
            )
            .create()
            .path('/internal/orchestrator/platform/event-logs/append')
            .input((b) => b.body(orchestratorEventLogAppendInputSchema))
            .output(orchestratorEventLogAppendOutputSchema)
            .errors(errors)
            .build(),
        findRecentEventLogsByEventKey: standard
            .zod(
                orchestratorEventLogRecentOutputSchema,
                'orchestratorPlatformEventLogsRecentByKey'
            )
            .create()
            .path('/internal/orchestrator/platform/event-logs/recent-by-key')
            .input((b) => b.body(orchestratorEventLogRecentByKeyInputSchema))
            .output(orchestratorEventLogRecentOutputSchema)
            .errors(errors)
            .build(),
        findRecentEventLogsByEventName: standard
            .zod(
                orchestratorEventLogRecentOutputSchema,
                'orchestratorPlatformEventLogsRecentByName'
            )
            .create()
            .path('/internal/orchestrator/platform/event-logs/recent-by-name')
            .input((b) => b.body(orchestratorEventLogRecentByNameInputSchema))
            .output(orchestratorEventLogRecentOutputSchema)
            .errors(errors)
            .build(),
        listEventStreams: standard
            .zod(
                orchestratorEventStreamListOutputSchema,
                'orchestratorPlatformEventStreamsList'
            )
            .create()
            .path('/internal/orchestrator/platform/event-streams/list')
            .input((b) => b.body(orchestratorEventStreamListInputSchema))
            .output(orchestratorEventStreamListOutputSchema)
            .errors(errors)
            .build(),
        findEventStreamById: standard
            .zod(
                orchestratorEventStreamRowSchema,
                'orchestratorPlatformEventStreamsFind'
            )
            .create()
            .path('/internal/orchestrator/platform/event-streams/find')
            .input((b) => b.body(orchestratorEventStreamFindInputSchema))
            .output(orchestratorEventStreamRowSchema.nullable())
            .errors(errors)
            .build(),
        createAppInstance: standard
            .zod(
                orchestratorAppInstanceSchema,
                'orchestratorPlatformAppInstanceCreate'
            )
            .create()
            .path('/internal/orchestrator/platform/app-instances/create')
            .input((b) => b.body(orchestratorAppInstanceCreateInputSchema))
            .output(orchestratorAppInstanceSchema)
            .errors(errors)
            .build(),
        findAppInstanceByTokenHash: standard
            .zod(
                orchestratorAppInstanceSchema,
                'orchestratorPlatformAppInstanceFindByTokenHash'
            )
            .create()
            .path('/internal/orchestrator/platform/app-instances/find-by-token-hash')
            .input((b) =>
                b.body(orchestratorAppInstanceFindByTokenHashInputSchema)
            )
            .output(orchestratorAppInstanceSchema.nullable())
            .errors(errors)
            .build(),
        heartbeatAppInstance: standard
            .zod(
                orchestratorAppInstanceHeartbeatOutputSchema,
                'orchestratorPlatformAppInstanceHeartbeat'
            )
            .create()
            .path('/internal/orchestrator/platform/app-instances/heartbeat')
            .input((b) => b.body(orchestratorAppInstanceHeartbeatInputSchema))
            .output(orchestratorAppInstanceHeartbeatOutputSchema)
            .errors(errors)
            .build(),
        listAppInstances: standard
            .zod(
                orchestratorAppInstanceListOutputSchema,
                'orchestratorPlatformAppInstanceList'
            )
            .create()
            .path('/internal/orchestrator/platform/app-instances/list')
            .input((b) => b.body(z.object({})))
            .output(orchestratorAppInstanceListOutputSchema)
            .errors(errors)
            .build(),
        revokeAppInstance: standard
            .zod(
                orchestratorAppInstanceRevokeOutputSchema,
                'orchestratorPlatformAppInstanceRevoke'
            )
            .create()
            .path('/internal/orchestrator/platform/app-instances/revoke')
            .input((b) => b.body(orchestratorAppInstanceRevokeInputSchema))
            .output(orchestratorAppInstanceRevokeOutputSchema)
            .errors(errors)
            .build(),
        sweepStaleAppInstances: standard
            .zod(okOutputSchema, 'orchestratorPlatformAppInstanceSweep')
            .create()
            .path('/internal/orchestrator/platform/app-instances/sweep')
            .input((b) => b.body(orchestratorAppInstanceSweepInputSchema))
            .output(okOutputSchema)
            .errors(errors)
            .build(),
        findManagedAppInstance: standard
            .zod(
                orchestratorAppInstanceSchema,
                'orchestratorPlatformAppInstanceFindManaged'
            )
            .create()
            .path('/internal/orchestrator/platform/app-instances/find-managed')
            .input((b) => b.body(z.object({})))
            .output(orchestratorAppInstanceSchema.nullable())
            .errors(errors)
            .build(),
        listActiveLegalHolds: standard
            .zod(
                orchestratorLegalHoldListOutputSchema,
                'orchestratorPlatformLegalHoldsActive'
            )
            .create()
            .path('/internal/orchestrator/platform/legal-holds/active')
            .input((b) => b.body(orchestratorLegalHoldListInputSchema))
            .output(orchestratorLegalHoldListOutputSchema)
            .errors(errors)
            .build(),
        createLegalHold: standard
            .zod(
                orchestratorLegalHoldRowSchema,
                'orchestratorPlatformLegalHoldCreate'
            )
            .create()
            .path('/internal/orchestrator/platform/legal-holds/create')
            .input((b) => b.body(orchestratorLegalHoldCreateInputSchema))
            .output(orchestratorLegalHoldRowSchema)
            .errors(errors)
            .build(),
        releaseLegalHold: standard
            .zod(
                orchestratorLegalHoldReleaseOutputSchema,
                'orchestratorPlatformLegalHoldRelease'
            )
            .create()
            .path('/internal/orchestrator/platform/legal-holds/release')
            .input((b) => b.body(orchestratorLegalHoldReleaseInputSchema))
            .output(orchestratorLegalHoldReleaseOutputSchema)
            .errors(errors)
            .build(),
        recordRetentionRun: standard
            .zod(
                orchestratorRetentionRunRowSchema,
                'orchestratorPlatformRetentionRunRecord'
            )
            .create()
            .path('/internal/orchestrator/platform/retention-runs/record')
            .input((b) => b.body(orchestratorRetentionRunInputSchema))
            .output(orchestratorRetentionRunRowSchema)
            .errors(errors)
            .build(),
        appendPlatformAuditEvent: standard
            .zod(
                orchestratorPlatformAuditEventSchema,
                'orchestratorPlatformAuditEventAppend'
            )
            .create()
            .path('/internal/orchestrator/platform/platform-audit/events/append')
            .input((b) =>
                b.body(orchestratorPlatformAuditEventAppendInputSchema)
            )
            .output(orchestratorPlatformAuditEventSchema)
            .errors(errors)
            .build(),
        listPlatformAuditEvents: standard
            .zod(
                orchestratorPlatformAuditEventsListOutputSchema,
                'orchestratorPlatformAuditEventsList'
            )
            .create()
            .path('/internal/orchestrator/platform/platform-audit/events/list')
            .input((b) =>
                b.body(orchestratorPlatformAuditEventsListInputSchema)
            )
            .output(orchestratorPlatformAuditEventsListOutputSchema)
            .errors(errors)
            .build(),
        windowPlatformAuditEvents: standard
            .zod(
                orchestratorPlatformAuditEventsWindowOutputSchema,
                'orchestratorPlatformAuditEventsWindow'
            )
            .create()
            .path(
                '/internal/orchestrator/platform/platform-audit/events/window'
            )
            .input((b) =>
                b.body(orchestratorPlatformAuditEventsWindowInputSchema)
            )
            .output(orchestratorPlatformAuditEventsWindowOutputSchema)
            .errors(errors)
            .build(),
        exportPlatformAuditEvents: standard
            .zod(
                orchestratorPlatformAuditEventsExportOutputSchema,
                'orchestratorPlatformAuditEventsExport'
            )
            .create()
            .path(
                '/internal/orchestrator/platform/platform-audit/events/export'
            )
            .input((b) =>
                b.body(orchestratorPlatformAuditEventsExportInputSchema)
            )
            .output(orchestratorPlatformAuditEventsExportOutputSchema)
            .errors(errors)
            .build(),
        getPlatformAuditStats: standard
            .zod(
                orchestratorPlatformAuditStatsSchema,
                'orchestratorPlatformAuditStatsGet'
            )
            .create()
            .path('/internal/orchestrator/platform/platform-audit/stats')
            .input((b) => b.body(z.object({})))
            .output(orchestratorPlatformAuditStatsSchema)
            .errors(errors)
            .build(),
        listPlatformAuditCheckpoints: standard
            .zod(
                orchestratorPlatformAuditCheckpointsListOutputSchema,
                'orchestratorPlatformAuditCheckpointsList'
            )
            .create()
            .path(
                '/internal/orchestrator/platform/platform-audit/checkpoints/list'
            )
            .input((b) =>
                b.body(orchestratorPlatformAuditCheckpointsListInputSchema)
            )
            .output(orchestratorPlatformAuditCheckpointsListOutputSchema)
            .errors(errors)
            .build(),
        prunePlatformAudit: standard
            .zod(
                orchestratorPlatformAuditPruneOutputSchema,
                'orchestratorPlatformAuditPrune'
            )
            .create()
            .path('/internal/orchestrator/platform/platform-audit/prune')
            .input((b) => b.body(orchestratorPlatformAuditPruneInputSchema))
            .output(orchestratorPlatformAuditPruneOutputSchema)
            .errors(errors)
            .build(),
        countPlatformAuditEvents: standard
            .zod(
                orchestratorPlatformAuditCountOutputSchema,
                'orchestratorPlatformAuditEventsCount'
            )
            .create()
            .path('/internal/orchestrator/platform/platform-audit/count')
            .input((b) =>
                b.body(orchestratorPlatformAuditCountInputSchema)
            )
            .output(orchestratorPlatformAuditCountOutputSchema)
            .errors(errors)
            .build(),
        countPlatformAuditEventsByAction: standard
            .zod(
                orchestratorPlatformAuditCountByActionOutputSchema,
                'orchestratorPlatformAuditEventsCountByAction'
            )
            .create()
            .path(
                '/internal/orchestrator/platform/platform-audit/count-by-action'
            )
            .input((b) =>
                b.body(orchestratorPlatformAuditCountInputSchema)
            )
            .output(orchestratorPlatformAuditCountByActionOutputSchema)
            .errors(errors)
            .build(),
        listRetentionPolicies: standard
            .zod(
                orchestratorRetentionPolicyListOutputSchema,
                'orchestratorPlatformRetentionPoliciesList'
            )
            .create()
            .path('/internal/orchestrator/platform/retention-policies/list')
            .input((b) => b.body(z.object({})))
            .output(orchestratorRetentionPolicyListOutputSchema)
            .errors(errors)
            .build(),
        upsertRetentionPolicy: standard
            .zod(
                orchestratorRetentionPolicySchema,
                'orchestratorPlatformRetentionPolicyUpsert'
            )
            .create()
            .path('/internal/orchestrator/platform/retention-policies/upsert')
            .input((b) =>
                b.body(orchestratorRetentionPolicyUpsertInputSchema)
            )
            .output(orchestratorRetentionPolicySchema)
            .errors(errors)
            .build(),
        listLegalHolds: standard
            .zod(
                orchestratorLegalHoldListOutputSchema,
                'orchestratorPlatformLegalHoldsList'
            )
            .create()
            .path('/internal/orchestrator/platform/legal-holds/list')
            .input((b) =>
                b.body(orchestratorLegalHoldListQueryInputSchema)
            )
            .output(orchestratorLegalHoldListOutputSchema)
            .errors(errors)
            .build(),
        getLegalHold: standard
            .zod(
                orchestratorLegalHoldRowSchema,
                'orchestratorPlatformLegalHoldGet'
            )
            .create()
            .path('/internal/orchestrator/platform/legal-holds/get')
            .input((b) => b.body(orchestratorLegalHoldFindInputSchema))
            .output(orchestratorLegalHoldRowSchema.nullable())
            .errors(errors)
            .build(),
        listRetentionRuns: standard
            .zod(
                orchestratorRetentionRunsListOutputSchema,
                'orchestratorPlatformRetentionRunsList'
            )
            .create()
            .path('/internal/orchestrator/platform/retention-runs/list')
            .input((b) => b.body(orchestratorRetentionRunsListInputSchema))
            .output(orchestratorRetentionRunsListOutputSchema)
            .errors(errors)
            .build(),
        insertComplianceEvidenceBundle: standard
            .zod(
                orchestratorComplianceEvidenceBundleRowSchema,
                'orchestratorComplianceEvidenceBundleInsert'
            )
            .create()
            .path(
                '/internal/orchestrator/platform/compliance/evidence/insert'
            )
            .input((b) =>
                b.body(orchestratorComplianceEvidenceBundleInsertInputSchema)
            )
            .output(orchestratorComplianceEvidenceBundleRowSchema)
            .errors(errors)
            .build(),
        listComplianceEvidenceBundles: standard
            .zod(
                orchestratorComplianceEvidenceBundlesPageSchema,
                'orchestratorComplianceEvidenceBundlesList'
            )
            .create()
            .path('/internal/orchestrator/platform/compliance/evidence/list')
            .input((b) =>
                b.body(orchestratorComplianceEvidenceBundlesListInputSchema)
            )
            .output(orchestratorComplianceEvidenceBundlesPageSchema)
            .errors(errors)
            .build(),
        getComplianceEvidenceBundle: standard
            .zod(
                orchestratorComplianceEvidenceBundleRowSchema,
                'orchestratorComplianceEvidenceBundleGet'
            )
            .create()
            .path('/internal/orchestrator/platform/compliance/evidence/get')
            .input((b) =>
                b.body(orchestratorComplianceEvidenceBundleGetInputSchema)
            )
            .output(orchestratorComplianceEvidenceBundleRowSchema.nullable())
            .errors(errors)
            .build(),
        insertDsarRequest: standard
            .zod(
                orchestratorDsarRequestRowSchema,
                'orchestratorComplianceDsarInsert'
            )
            .create()
            .path('/internal/orchestrator/platform/compliance/dsar/insert')
            .input((b) =>
                b.body(orchestratorDsarRequestInsertInputSchema)
            )
            .output(orchestratorDsarRequestRowSchema)
            .errors(errors)
            .build(),
        updateDsarRequest: standard
            .zod(
                orchestratorDsarRequestRowSchema,
                'orchestratorComplianceDsarUpdate'
            )
            .create()
            .path('/internal/orchestrator/platform/compliance/dsar/update')
            .input((b) =>
                b.body(orchestratorDsarRequestUpdateInputSchema)
            )
            .output(orchestratorDsarRequestRowSchema.nullable())
            .errors(errors)
            .build(),
        listDsarRequests: standard
            .zod(
                orchestratorDsarRequestsPageSchema,
                'orchestratorComplianceDsarList'
            )
            .create()
            .path('/internal/orchestrator/platform/compliance/dsar/list')
            .input((b) =>
                b.body(orchestratorDsarRequestsListInputSchema)
            )
            .output(orchestratorDsarRequestsPageSchema)
            .errors(errors)
            .build(),
        getDsarRequest: standard
            .zod(
                orchestratorDsarRequestRowSchema,
                'orchestratorComplianceDsarGet'
            )
            .create()
            .path('/internal/orchestrator/platform/compliance/dsar/get')
            .input((b) => b.body(orchestratorDsarRequestGetInputSchema))
            .output(orchestratorDsarRequestRowSchema.nullable())
            .errors(errors)
            .build(),
        dsarRequestSummary: standard
            .zod(
                orchestratorDsarRequestSummaryOutputSchema,
                'orchestratorComplianceDsarSummary'
            )
            .create()
            .path('/internal/orchestrator/platform/compliance/dsar/summary')
            .input((b) =>
                b.body(orchestratorDsarRequestSummaryInputSchema)
            )
            .output(orchestratorDsarRequestSummaryOutputSchema)
            .errors(errors)
            .build(),
        latestUpgradeRun: orchestratorUpgradeRunLatestContract,
        findUpgradeRunByPlan: orchestratorUpgradeRunFindByPlanContract,
        findUpgradeRunByOperation:
            orchestratorUpgradeRunFindByOperationContract,
        listUpgradeRuns: orchestratorUpgradeRunListContract,
        upsertUpgradeRunFromPlan: orchestratorUpgradeRunUpsertContract,
        updateUpgradeRunByPlan: orchestratorUpgradeRunUpdateContract,
        mirrorObservedUpgradeRun: orchestratorUpgradeRunMirrorContract,
        readAppliedMigrations: orchestratorAppliedMigrationJournalContract,
        readBackupSchedule: orchestratorBackupScheduleReadContract,
        ensureBackupSchedule: orchestratorBackupScheduleEnsureContract,
        updateBackupSchedule: orchestratorBackupScheduleUpdateContract,
        claimBackupScheduleLease:
            orchestratorBackupScheduleClaimLeaseContract,
        releaseBackupScheduleLease:
            orchestratorBackupScheduleReleaseLeaseContract,
        markBackupScheduleAttempt:
            orchestratorBackupScheduleMarkAttemptContract,
        markBackupScheduleSuccess:
            orchestratorBackupScheduleMarkSuccessContract,
        markBackupScheduleError:
            orchestratorBackupScheduleMarkErrorContract,
        startBackupRun: orchestratorBackupRunStartContract,
        finishBackupRun: orchestratorBackupRunFinishContract,
        recordBackupRunDrill: orchestratorBackupRunRecordDrillContract,
        recordBackupRunPruned: orchestratorBackupRunRecordPrunedContract,
        listBackupRuns: orchestratorBackupRunListContract,
        probeDatabase: orchestratorPlatformProbeDatabaseContract,
    })

export type OrchestratorPlatformInternalContract =
    typeof orchestratorPlatformInternalContract

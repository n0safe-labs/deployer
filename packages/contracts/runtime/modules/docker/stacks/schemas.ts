import z from 'zod/v4'

export const composeStackStatusSchema = z.enum([
    'stopped',
    'deploying',
    'running',
    'degraded',
    'failed',
    'removing',
])
export type ComposeStackStatus = z.output<typeof composeStackStatusSchema>

export const composeStackOriginSchema = z.enum(['managed', 'adopted'])
export type ComposeStackOrigin = z.output<typeof composeStackOriginSchema>

export const composeStackSourceKindSchema = z.enum(['paste', 'git', 'adopted'])
export type ComposeStackSourceKind = z.output<
    typeof composeStackSourceKindSchema
>

export const composeStackOperationActionSchema = z.enum([
    'create',
    'update',
    'adopt',
    'up',
    'down',
    'redeploy',
    'git_sync',
])
export type ComposeStackOperationAction = z.output<
    typeof composeStackOperationActionSchema
>

export const composeStackOperationStatusSchema = z.enum([
    'running',
    'succeeded',
    'partial',
    'failed',
    'refused',
])
export type ComposeStackOperationStatus = z.output<
    typeof composeStackOperationStatusSchema
>

export const composeStackNameSchema = z
    .string()
    .trim()
    .min(1)
    .max(63)
    .regex(
        /^[a-z0-9][a-z0-9-]*$/,
        'Use lowercase letters, digits and dashes, starting with a letter or digit'
    )

export const composeStackEnvironmentSchema = z.string().trim().min(1).max(128)

/** Relative compose path inside the stack workspace; no absolute paths, no traversal. */
export const composeStackPathSchema = z
    .string()
    .trim()
    .min(1)
    .max(255)
    .superRefine((value, ctx) => {
        if (value.startsWith('/') || value.includes('\\')) {
            ctx.addIssue({
                code: 'custom',
                message:
                    'Compose path must be a relative path using forward slashes',
            })
            return
        }
        const segments = value.split('/')
        if (
            segments.some(
                (segment) =>
                    segment === '' || segment === '.' || segment === '..'
            )
        ) {
            ctx.addIssue({
                code: 'custom',
                message: 'Compose path cannot contain empty, . or .. segments',
            })
            return
        }
        if (!segments.every((segment) => /^[A-Za-z0-9._-]+$/.test(segment))) {
            ctx.addIssue({
                code: 'custom',
                message: 'Compose path contains unsupported characters',
            })
        }
    })

export const composeStackContentSchema = z.string().min(1).max(1_000_000)

export const composeStackHashSchema = z
    .string()
    .regex(/^[0-9a-f]{64}$/, 'Expected a lowercase sha256 hex digest')

export const composeStackProfilesSchema = z
    .array(z.string().trim().min(1).max(64))
    .max(32)

export const composeStackEnvRefsSchema = z
    .array(
        z
            .string()
            .trim()
            .min(1)
            .max(255)
            .regex(
                /^[A-Za-z][A-Za-z0-9_.:-]*$/,
                'env refs name a reference, never a secret value'
            )
    )
    .max(200)

export const composeStackSourceSchema = z.object({
    provider: z.string().trim().min(1).max(64).nullable().optional(),
    connectionId: z.string().trim().min(1).max(128).nullable().optional(),
    repository: z.string().trim().min(1).max(512).nullable().optional(),
    branch: z.string().trim().min(1).max(255).nullable().optional(),
    path: z.string().trim().min(1).max(255).nullable().optional(),
    commit: z.string().trim().min(1).max(128).nullable().optional(),
})
export type ComposeStackSource = z.output<typeof composeStackSourceSchema>

export const composeStackSchema = z.object({
    id: z.uuid(),
    projectId: z.uuid(),
    environment: z.string().min(1),
    name: z.string().min(1),
    origin: composeStackOriginSchema,
    composePath: z.string().min(1),
    composeContent: composeStackContentSchema,
    composeHash: composeStackHashSchema,
    deployedHash: composeStackHashSchema.nullable(),
    profiles: z.array(z.string()),
    envRefs: z.array(z.string()),
    sourceKind: composeStackSourceKindSchema,
    sourceProvider: z.string().nullable(),
    sourceConnectionId: z.string().nullable(),
    sourceRepository: z.string().nullable(),
    sourceBranch: z.string().nullable(),
    sourcePath: z.string().nullable(),
    sourceCommit: z.string().nullable(),
    status: composeStackStatusSchema,
    lastOperationId: z.uuid().nullable(),
    lastError: z.string().nullable(),
    rowVersion: z.number().int().min(1),
    createdBy: z.string(),
    updatedBy: z.string(),
    createdAt: z.string(),
    updatedAt: z.string(),
})
export type ComposeStack = z.output<typeof composeStackSchema>

export const composeStackSummarySchema = composeStackSchema.omit({
    composeContent: true,
    envRefs: true,
})
export type ComposeStackSummary = z.output<typeof composeStackSummarySchema>

export const composeStackServiceResultStatusSchema = z.enum([
    'succeeded',
    'failed',
    'skipped',
    'running',
    'unknown',
])

export const composeStackServiceResultSchema = z.object({
    status: composeStackServiceResultStatusSchema,
    containerId: z.string().nullable().optional(),
    serviceId: z.string().nullable().optional(),
    error: z.string().nullable().optional(),
    updatedAt: z.string().optional(),
})
export type ComposeStackServiceResult = z.output<
    typeof composeStackServiceResultSchema
>

export const composeStackOperationSchema = z.object({
    id: z.uuid(),
    stackId: z.uuid(),
    action: composeStackOperationActionSchema,
    status: composeStackOperationStatusSchema,
    idempotencyKey: z.string().nullable(),
    actorId: z.string(),
    actorLabel: z.string(),
    serviceResults: z.record(z.string(), composeStackServiceResultSchema),
    errorCode: z.string().nullable(),
    errorMessage: z.string().nullable(),
    logExcerpt: z.string().nullable(),
    startedAt: z.string(),
    finishedAt: z.string().nullable(),
    createdAt: z.string(),
    updatedAt: z.string(),
})
export type ComposeStackOperation = z.output<typeof composeStackOperationSchema>

export const composeStackMutationResultSchema = z.object({
    stack: composeStackSchema,
    operation: composeStackOperationSchema,
})
export type ComposeStackMutationResult = z.output<
    typeof composeStackMutationResultSchema
>

export const composeStackOperationListQuerySchema = z.object({
    limit: z.coerce.number().int().min(1).max(50).default(20),
})
export type ComposeStackOperationListQuery = z.output<
    typeof composeStackOperationListQuerySchema
>

export const composeStackOperationListSchema = z.object({
    items: z.array(composeStackOperationSchema),
    limit: z.number().int().min(1).max(50),
})
export type ComposeStackOperationList = z.output<
    typeof composeStackOperationListSchema
>

export const composeStackListQuerySchema = z.object({
    projectId: z.uuid().optional(),
    environment: composeStackEnvironmentSchema.optional(),
    status: composeStackStatusSchema.optional(),
    limit: z.coerce.number().int().min(1).max(100).default(50),
    offset: z.coerce.number().int().min(0).max(100_000).default(0),
})
export type ComposeStackListQuery = z.output<typeof composeStackListQuerySchema>

export const composeStackListSchema = z.object({
    items: z.array(composeStackSummarySchema),
    total: z.number().int().nonnegative(),
    limit: z.number().int().min(1).max(100),
    offset: z.number().int().nonnegative(),
})
export type ComposeStackList = z.output<typeof composeStackListSchema>

export const composeStackIdempotencyHeadersSchema = z.object({
    'idempotency-key': z.string().trim().min(1).max(200).optional(),
})
export type ComposeStackIdempotencyHeaders = z.output<
    typeof composeStackIdempotencyHeadersSchema
>

export const composeStackParamsSchema = z.object({
    stackId: z.uuid(),
})
export type ComposeStackParams = z.output<typeof composeStackParamsSchema>

export const composeStackCreateBodySchema = z.object({
    projectId: z.uuid(),
    environment: composeStackEnvironmentSchema,
    name: composeStackNameSchema,
    composePath: composeStackPathSchema.default('compose.yaml'),
    composeContent: composeStackContentSchema,
    expectedComposeHash: composeStackHashSchema.optional(),
    profiles: composeStackProfilesSchema.default([]),
    envRefs: composeStackEnvRefsSchema.default([]),
    source: composeStackSourceSchema.optional(),
})
export type ComposeStackCreateBody = z.output<
    typeof composeStackCreateBodySchema
>

export const composeStackAdoptBodySchema = z.object({
    projectId: z.uuid(),
    environment: composeStackEnvironmentSchema,
    name: composeStackNameSchema,
    adoptExisting: z.literal(true),
    composePath: composeStackPathSchema.default('compose.yaml'),
    composeContent: composeStackContentSchema,
    expectedComposeHash: composeStackHashSchema.optional(),
    profiles: composeStackProfilesSchema.default([]),
    envRefs: composeStackEnvRefsSchema.default([]),
    source: composeStackSourceSchema.optional(),
})
export type ComposeStackAdoptBody = z.output<typeof composeStackAdoptBodySchema>

export const composeStackUpdateBodySchema = z.object({
    expectedRowVersion: z.number().int().min(1),
    name: composeStackNameSchema.optional(),
    composePath: composeStackPathSchema.optional(),
    composeContent: composeStackContentSchema.optional(),
    expectedComposeHash: composeStackHashSchema.optional(),
    profiles: composeStackProfilesSchema.optional(),
    envRefs: composeStackEnvRefsSchema.optional(),
    source: composeStackSourceSchema.optional(),
})
export type ComposeStackUpdateBody = z.output<
    typeof composeStackUpdateBodySchema
>

export const composeStackActionBodySchema = z.object({
    expectedRowVersion: z.number().int().min(1).optional(),
})
export type ComposeStackActionBody = z.output<
    typeof composeStackActionBodySchema
>

export const composeStackLogsQuerySchema = z.object({
    tail: z.coerce.number().int().min(1).max(1000).default(200),
    service: z.string().trim().min(1).max(128).optional(),
    operationId: z.uuid().optional(),
})
export type ComposeStackLogsQuery = z.output<typeof composeStackLogsQuerySchema>

export const composeStackLogLineSchema = z.object({
    service: z.string().nullable(),
    line: z.string(),
    timestamp: z.string().nullable(),
})
export type ComposeStackLogLine = z.output<typeof composeStackLogLineSchema>

export const composeStackLogsSchema = z.object({
    stackId: z.uuid(),
    operationId: z.uuid().nullable(),
    lines: z.array(composeStackLogLineSchema).max(1000),
    truncated: z.boolean(),
    generatedAt: z.string(),
})
export type ComposeStackLogs = z.output<typeof composeStackLogsSchema>

export const composeStackLiveServiceSchema = z.object({
    service: z.string().min(1),
    status: z.enum([
        'running',
        'stopped',
        'missing',
        'failed',
        'degraded',
        'unknown',
    ]),
    containerId: z.string().nullable(),
    serviceId: z.string().nullable(),
    detail: z.string().nullable(),
})
export type ComposeStackLiveService = z.output<
    typeof composeStackLiveServiceSchema
>

export const composeStackStatusResultSchema = z.object({
    stack: composeStackSchema,
    services: z.array(composeStackLiveServiceSchema),
    generatedAt: z.string(),
})
export type ComposeStackStatusResult = z.output<
    typeof composeStackStatusResultSchema
>

export const composeStackGitSyncBodySchema = z.object({
    expectedRowVersion: z.number().int().min(1).optional(),
})
export type ComposeStackGitSyncBody = z.output<
    typeof composeStackGitSyncBodySchema
>

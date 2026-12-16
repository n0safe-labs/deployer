/**
 * C06 — git-provider connection, preview and status-check wire shapes.
 *
 * These schemas are the view layer of `/git-providers`: a connection NEVER
 * carries a secret (the row's `privateKey`, `clientSecret`, `accessToken` and
 * `webhookSecret` have no field here), and a preview carries the runtime state
 * of the deployment that backs it instead of a guess.
 */
import z from 'zod/v4'

export const gitProviderSchema = z.enum([
    'github',
    'gitlab',
    'bitbucket',
    'gitea',
])

export const gitConnectionAuthKindSchema = z.enum([
    'app',
    'token',
    'app_password',
])

export const gitConnectionStatusSchema = z.enum([
    'connected',
    'not_configured',
    'unauthorized',
    'error',
])

/** What the last probe actually proved the credential can do. */
export const gitProviderCapabilitiesSchema = z.object({
    repositoryRead: z.boolean(),
    branchRead: z.boolean(),
    webhookRegistration: z.boolean(),
    statusWrite: z.boolean(),
    checkRuns: z.boolean(),
})

/** The operator view of a connection — every credential field is intentionally absent. */
export const gitProviderConnectionSchema = z.object({
    id: z.string(),
    name: z.string(),
    provider: gitProviderSchema,
    baseUrl: z.string(),
    authKind: gitConnectionAuthKindSchema,
    accountLogin: z.string().nullable(),
    username: z.string().nullable(),
    appId: z.string().nullable(),
    clientId: z.string().nullable(),
    installationId: z.string().nullable(),
    /**
     * The mirrored legacy provider-app row id (`github_apps.id`, …). The runtime
     * clone-credential resolvers still key on the legacy row, so a service create
     * sends this id as `providerAppId`. Null when the connection has no mirror.
     */
    legacyAppId: z.string().nullable(),
    capabilities: gitProviderCapabilitiesSchema,
    status: gitConnectionStatusSchema,
    statusDetail: z.string().nullable(),
    lastProbedAt: z.string().nullable(),
    /** True when a webhook secret is stored; the secret itself is never returned. */
    webhookConfigured: z.boolean(),
    webhookUrl: z.string().nullable(),
    isActive: z.boolean(),
    createdAt: z.string(),
    updatedAt: z.string(),
})

/** The result of one live probe, persisted and returned even when it failed. */
export const gitProviderProbeSchema = z.object({
    id: z.string(),
    status: gitConnectionStatusSchema,
    detail: z.string().nullable(),
    accountLogin: z.string().nullable(),
    capabilities: gitProviderCapabilitiesSchema,
    checkedAt: z.string(),
})

/** A repository the connection can read. */
export const gitProviderRepositorySchema = z.object({
    id: z.string(),
    owner: z.string(),
    name: z.string(),
    fullName: z.string(),
    url: z.string(),
    private: z.boolean(),
    defaultBranch: z.string(),
    description: z.string().nullable(),
    updatedAt: z.string().nullable(),
})

export const gitProviderBranchSchema = z.object({
    name: z.string(),
    commitSha: z.string().nullable(),
    isDefault: z.boolean(),
})

export const gitProviderWebhookRegistrationSchema = z.object({
    registered: z.boolean(),
    webhookId: z.string().nullable(),
    url: z.string().nullable(),
    /** Why the registration was refused, when it was. */
    reason: z.string().nullable(),
})

export const previewStatusStateSchema = z.enum([
    'queued',
    'in_progress',
    'success',
    'failure',
    'error',
])

export const pullRequestPreviewStatusSchema = z.enum([
    'queued',
    'provisioning',
    'ready',
    'failed',
    'destroying',
    'destroyed',
    'skipped',
])

export const previewStatusCheckViewSchema = z.object({
    id: z.string(),
    state: previewStatusStateSchema,
    context: z.string(),
    /** The commit this check was published for (one persisted check per preview + commit). */
    commitSha: z.string(),
    targetUrl: z.string().nullable(),
    externalCheckId: z.string().nullable(),
    refusalReason: z.string().nullable(),
    updatedAt: z.string(),
})

export const pullRequestPreviewSchema = z.object({
    id: z.string(),
    connectionId: z.string(),
    connectionName: z.string(),
    provider: gitProviderSchema,
    repositoryFullName: z.string(),
    repositoryUrl: z.string(),
    pullRequestNumber: z.number().int(),
    headSha: z.string(),
    headBranch: z.string().nullable(),
    baseBranch: z.string(),
    serviceId: z.string(),
    serviceName: z.string(),
    projectId: z.string(),
    status: pullRequestPreviewStatusSchema,
    statusDetail: z.string().nullable(),
    previewName: z.string(),
    previewDomain: z.string().nullable(),
    previewUrl: z.string().nullable(),
    deploymentId: z.string().nullable(),
    deploymentStatus: z.string().nullable(),
    environmentName: z.string(),
    ttlAt: z.string().nullable(),
    closedAt: z.string().nullable(),
    lastDeliveryId: z.string().nullable(),
    statusCheck: previewStatusCheckViewSchema.nullable(),
    createdAt: z.string(),
    updatedAt: z.string(),
})

export type GitProvider = z.output<typeof gitProviderSchema>
export type GitConnectionAuthKind = z.output<typeof gitConnectionAuthKindSchema>
export type GitConnectionStatus = z.output<typeof gitConnectionStatusSchema>
export type GitProviderCapabilities = z.output<
    typeof gitProviderCapabilitiesSchema
>
export type GitProviderConnectionView = z.output<
    typeof gitProviderConnectionSchema
>
export type GitProviderProbeView = z.output<typeof gitProviderProbeSchema>
export type GitProviderRepositoryView = z.output<
    typeof gitProviderRepositorySchema
>
export type GitProviderBranchView = z.output<typeof gitProviderBranchSchema>
export type GitProviderWebhookRegistrationView = z.output<
    typeof gitProviderWebhookRegistrationSchema
>
export type PreviewStatusState = z.output<typeof previewStatusStateSchema>
export type PullRequestPreviewStatus = z.output<
    typeof pullRequestPreviewStatusSchema
>
export type PreviewStatusCheckView = z.output<
    typeof previewStatusCheckViewSchema
>
export type PullRequestPreviewView = z.output<typeof pullRequestPreviewSchema>

export const previewApprovalStatusSchema = z.enum([
    'pending',
    'approved',
    'rejected',
    'withdrawn',
])

export const previewApprovalSchema = z.object({
    id: z.string(),
    previewId: z.string(),
    projectId: z.string(),
    serviceId: z.string(),
    serviceName: z.string(),
    connectionId: z.string(),
    connectionName: z.string(),
    provider: gitProviderSchema,
    previewName: z.string(),
    repositoryFullName: z.string(),
    pullRequestNumber: z.number().int(),
    headSha: z.string(),
    headBranch: z.string().nullable(),
    baseBranch: z.string(),
    previewStatus: pullRequestPreviewStatusSchema,
    status: previewApprovalStatusSchema,
    requestedBy: z.string(),
    requestedDeliveryId: z.string().nullable(),
    decidedBy: z.string().nullable(),
    decidedAt: z.string().nullable(),
    decisionReason: z.string().nullable(),
    createdAt: z.string(),
    updatedAt: z.string(),
})

export const previewAccessModeSchema = z.enum(['none', 'sign-in', 'token'])

export const previewAccessStatusSchema = z.enum([
    'active',
    'pending',
    'refused',
])

export const previewAccessStateSchema = z.object({
    previewId: z.string(),
    mode: previewAccessModeSchema,
    status: previewAccessStatusSchema,
    enforced: z.boolean(),
    reason: z.string().nullable(),
    /** Persisted auth-provider binding ref, when an auth middleware was bound. */
    authProviderRef: z.string().nullable().optional(),
    /** Traefik middleware name attached to the preview route. */
    middlewareRef: z.string().nullable().optional(),
    /** Traefik route/router identity the middleware is attached to. */
    routerRef: z.string().nullable().optional(),
    updatedAt: z.string(),
})

export const previewSecretSourceSchema = z.enum([
    'literal',
    'environment-variable',
    'platform-secret',
])

export const previewSecretBindingClassificationSchema = z.enum([
    'secret',
    'non-secret',
    'sealed',
])
export type PreviewSecretBindingClassification = z.output<
    typeof previewSecretBindingClassificationSchema
>

export const previewSecretBindingSchema = z.object({
    id: z.string(),
    serviceId: z.string(),
    projectId: z.string(),
    key: z.string(),
    source: previewSecretSourceSchema,
    secretRef: z.string().nullable(),
    hasValue: z.boolean(),
    required: z.boolean(),
    classification: previewSecretBindingClassificationSchema,
    inheritFromBaseline: z.boolean(),
    createdBy: z.string(),
    updatedBy: z.string().nullable(),
    createdAt: z.string(),
    updatedAt: z.string(),
})

export const previewDependencyBindingModeSchema = z.enum([
    'shared',
    'staging',
    'isolated',
    'ephemeral',
    'external',
])

export const previewDependencyBindingSeedSchema = z.enum([
    'none',
    'schema',
    'latest-backup',
])

export const previewDependencyBindingSchema = z.object({
    id: z.string(),
    serviceId: z.string(),
    projectId: z.string(),
    dependencyKey: z.string(),
    dependencyServiceId: z.string().nullable(),
    mode: previewDependencyBindingModeSchema,
    seed: previewDependencyBindingSeedSchema,
    externalUrl: z.string().nullable(),
    linkConfig: z.record(z.string(), z.string()),
    createdBy: z.string(),
    updatedBy: z.string().nullable(),
    createdAt: z.string(),
    updatedAt: z.string(),
})

export const previewOperatorActionSchema = z.object({
    id: z.string(),
    previewId: z.string().nullable(),
    projectId: z.string().nullable(),
    serviceId: z.string().nullable(),
    action: z.enum([
        'trigger',
        'retry',
        'redeploy',
        'extend',
        'teardown',
        'approve',
        'reject',
    ]),
    actorId: z.string(),
    outcome: z.enum(['succeeded', 'refused', 'failed']),
    reason: z.string().nullable(),
    detail: z.record(z.string(), z.unknown()).nullable(),
    createdAt: z.string(),
})

export const previewOperatorOutcomeSchema = z.object({
    id: z.string(),
    serviceId: z.string(),
    status: pullRequestPreviewStatusSchema,
    reason: z.string().nullable(),
    deploymentId: z.string().nullable(),
})

export const previewExtendOutputSchema = z.object({
    id: z.string(),
    ttlAt: z.string().nullable(),
    previousTtlAt: z.string().nullable(),
    extendedHours: z.number().int(),
})

export const previewApprovalDecisionSchema = z.object({
    approval: previewApprovalSchema,
    preview: previewOperatorOutcomeSchema,
})

export const previewApprovalListSchema = z.object({
    approvals: z.array(previewApprovalSchema),
    total: z.number().int(),
    limit: z.number().int(),
    offset: z.number().int(),
})

export const previewAccessOutputSchema = z.object({
    access: previewAccessStateSchema.nullable(),
})

export const previewSecretBindingsOutputSchema = z.object({
    bindings: z.array(previewSecretBindingSchema),
})

export const previewDependencyBindingsOutputSchema = z.object({
    bindings: z.array(previewDependencyBindingSchema),
})

export const previewRemoveBindingOutputSchema = z.object({
    id: z.string(),
    removed: z.boolean(),
    alreadyGone: z.boolean(),
})

export const previewOperatorActionsOutputSchema = z.object({
    actions: z.array(previewOperatorActionSchema),
    total: z.number().int(),
    limit: z.number().int(),
    offset: z.number().int(),
})

export const previewApprovalsQuerySchema = z.object({
    projectId: z.uuid().optional(),
    serviceId: z.uuid().optional(),
    previewId: z.uuid().optional(),
    status: previewApprovalStatusSchema.default('pending'),
    limit: z.coerce.number().int().min(1).max(200).default(50),
    offset: z.coerce.number().int().min(0).default(0),
})

export const previewOperatorActionsQuerySchema = z.object({
    limit: z.coerce.number().int().min(1).max(200).default(50),
    offset: z.coerce.number().int().min(0).default(0),
})

export type PreviewApprovalStatus = z.output<typeof previewApprovalStatusSchema>
export type PreviewApproval = z.output<typeof previewApprovalSchema>
export type PreviewAccessMode = z.output<typeof previewAccessModeSchema>
export type PreviewAccessStatus = z.output<typeof previewAccessStatusSchema>
export type PreviewAccessState = z.output<typeof previewAccessStateSchema>
export type PreviewSecretSource = z.output<typeof previewSecretSourceSchema>
export type PreviewSecretBinding = z.output<typeof previewSecretBindingSchema>
export type PreviewDependencyBindingMode = z.output<
    typeof previewDependencyBindingModeSchema
>
export type PreviewDependencyBindingSeed = z.output<
    typeof previewDependencyBindingSeedSchema
>
export type PreviewDependencyBinding = z.output<
    typeof previewDependencyBindingSchema
>
export type PreviewOperatorAction = z.output<typeof previewOperatorActionSchema>
export type PreviewOperatorOutcome = z.output<
    typeof previewOperatorOutcomeSchema
>
export type PreviewExtendOutput = z.output<typeof previewExtendOutputSchema>
export type PreviewApprovalDecision = z.output<
    typeof previewApprovalDecisionSchema
>
export type PreviewApprovalList = z.output<typeof previewApprovalListSchema>
export type PreviewAccessOutput = z.output<typeof previewAccessOutputSchema>
export type PreviewSecretBindingsOutput = z.output<
    typeof previewSecretBindingsOutputSchema
>
export type PreviewDependencyBindingsOutput = z.output<
    typeof previewDependencyBindingsOutputSchema
>
export type PreviewRemoveBindingOutput = z.output<
    typeof previewRemoveBindingOutputSchema
>
export type PreviewOperatorActionsOutput = z.output<
    typeof previewOperatorActionsOutputSchema
>
export type PreviewApprovalsQuery = z.output<typeof previewApprovalsQuerySchema>
export type PreviewOperatorActionsQuery = z.output<
    typeof previewOperatorActionsQuerySchema
>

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

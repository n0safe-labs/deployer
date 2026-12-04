/**
 * GitLab Code Provider Contracts
 *
 * Account CRUD for GitLab source provider configurations plus the inbound
 * webhook endpoint. A GitLab account is an instance URL + a personal/project
 * access token (no OAuth app manifest, unlike GitHub). Exposed as
 * `orpc.providers.code.gitlab.*`.
 */
import { standard, standardDomainErrorContracts } from '@deployer/orpc-utils'
import type { InferInputSchema } from '@deployer/orpc-utils'

import z from 'zod/v4'

import { isRecord } from '@n0safe-labs/type-guards'

// ─── Schemas ──────────────────────────────────────────────────────────────

/** The last delivery the account received, for the provider screen. */
export const gitlabWebhookDeliverySchema = z.object({
    deliveryId: z.string(),
    event: z.string(),
    receivedAt: z.string(),
})

export const gitlabAppConfigSchema = z.object({
    id: z.string(),
    name: z.string().min(1, 'Name is required'),
    url: z.string().min(1, 'GitLab URL is required'),
    isActive: z.boolean(),
    /** Whether a webhook secret is stored. The secret itself is never returned. */
    webhookConfigured: z.boolean(),
    /** The address to paste into GitLab's webhook form, when the platform has a public URL. */
    webhookUrl: z.string().nullable(),
    /** The newest verified delivery, or null before the first one. */
    lastDelivery: gitlabWebhookDeliverySchema.nullable(),
    /** The newest active preview across the account's services, or null. */
    lastPreviewUrl: z.string().nullable(),
    createdAt: z.string(),
    updatedAt: z.string(),
})

export const createGitlabAppInputSchema = z.object({
    name: z.string().min(1, 'Name is required'),
    url: z.string().min(1, 'GitLab URL is required'),
    accessToken: z.string().min(1, 'Access token is required'),
    /** Optional: without it the webhook endpoint fails closed for this account. */
    webhookSecret: z.string().min(1).optional(),
})

export const updateGitlabAppInputSchema = z.object({
    name: z.string().min(1).optional(),
    url: z.string().min(1).optional(),
    accessToken: z.string().min(1).optional(),
    /** A new token, or null to clear it (webhooks then fail closed). */
    webhookSecret: z.string().min(1).nullable().optional(),
})

const gitlabAppListOutputSchema = z.object({
    apps: z.array(gitlabAppConfigSchema),
    total: z.number(),
})

const gitlabAppOps = standard.zod(gitlabAppConfigSchema, 'gitlabApp')

// ─── Contracts ────────────────────────────────────────────────────────────

export const gitlabAppListContract = gitlabAppOps
    .list()
    .path('/gitlab/apps')
    .input(z.object({}))
    .output(gitlabAppListOutputSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const gitlabAppCreateContract = gitlabAppOps
    .create()
    .path('/gitlab/apps')
    .input((b) => b.body(createGitlabAppInputSchema))
    .output(gitlabAppConfigSchema)
    .errors((e) => [
        // 409 duplicate name; 400 invalid URL/token.
        ...standardDomainErrorContracts(e),
    ])
    .build()

export const gitlabAppUpdateContract = gitlabAppOps
    .update()
    .input((b) =>
        b
            .params((p) => p`/gitlab/apps/${p('id', z.string())}`)
            .body(updateGitlabAppInputSchema)
    )
    .output(gitlabAppConfigSchema)
    .errors((e) => [
        // 404 for an unknown app id; 409 duplicate name.
        ...standardDomainErrorContracts(e),
    ])
    .build()

export const gitlabAppDeleteContract = gitlabAppOps
    .delete()
    .input((b) => b.params((p) => p`/gitlab/apps/${p('id', z.string())}`))
    .output(z.object({ success: z.boolean() }))
    .errors((e) => [
        // 404 for unknown app id.
        ...standardDomainErrorContracts(e),
    ])
    .build()

// ─── Webhook Contract ─────────────────────────────────────────────────────

/**
 * A GitLab merge request, as the event parser narrows it. The fields are the
 * ones the preview lifecycle reads; GitLab sends more and the schema is a
 * passthrough (`z.custom`), so unknown additions do not break a delivery.
 */
export type GitlabProject = {
    id: number
    name?: string
    path_with_namespace?: string
    web_url?: string
    homepage?: string
    default_branch?: string
}

/** `Push Hook`: the branch, commit and per-commit file lists runtime's trigger source reads. */
export type GitlabPushEvent = {
    object_kind: 'push'
    event_name?: 'push'
    before?: string
    after: string
    ref: string
    checkout_sha?: string | null
    message?: string | null
    project_id?: number
    project: GitlabProject
    repository?: {
        name?: string
        url?: string
        homepage?: string
        description?: string
    } | null
    commits?: readonly {
        id?: string
        message?: string
        title?: string
        added?: readonly string[]
        modified?: readonly string[]
        removed?: readonly string[]
    }[]
    total_commits_count?: number
}

/** The actions GitLab puts on `object_attributes.action` (older payloads omit it). */
export type GitlabMergeRequestAction =
    'open' | 'close' | 'reopen' | 'update' | 'merge' | 'approved' | 'unapproved'

export type GitlabMergeRequestAttributes = {
    id?: number
    iid: number
    target_branch: string
    source_branch: string
    source_project_id?: number | null
    target_project_id?: number | null
    title: string
    description?: string | null
    state?: 'opened' | 'closed' | 'merged' | 'locked' | string
    action?: GitlabMergeRequestAction | string
    url?: string
    draft?: boolean
    work_in_progress?: boolean
    last_commit?: { id?: string; message?: string; title?: string } | null
    labels?: readonly ({ title?: string } | string)[]
}

/** `Merge Request Hook`. */
export type GitlabMergeRequestEvent = {
    object_kind: 'merge_request'
    event_type?: 'merge_request'
    project: GitlabProject
    object_attributes: GitlabMergeRequestAttributes
    labels?: readonly ({ title?: string } | string)[]
    changes?: Record<string, unknown>
}

/** Every payload the endpoint accepts; unknown event kinds are acknowledged and ignored. */
export type GitlabWebhookEvent =
    GitlabPushEvent | GitlabMergeRequestEvent | Record<string, unknown>

/**
 * GitLab POSTs raw JSON to `/webhooks/gitlab` with `X-Gitlab-Event`,
 * `X-Gitlab-Token`, and (on newer versions) `X-Gitlab-Event-UUID` /
 * `Idempotency-Key`. The guard reads those headers from the DETAILED input
 * structure the ORPC codec produces: `{ body, headers }`.
 */
export const gitlabWebhookPayloadSchema = z.custom<GitlabWebhookEvent>()

export const gitlabWebhookHeadersSchema = z.object({
    'x-gitlab-event': z.string().optional(),
    /** A unique UUID per delivery on GitLab >= 17.4; the idempotency key. */
    'x-gitlab-event-uuid': z.string().optional(),
    /** GitLab's explicit retry key, when the instance sends one. */
    'idempotency-key': z.string().optional(),
    /** The shared secret configured on the GitLab webhook. */
    'x-gitlab-token': z.string().optional(),
    /** Some GitLab versions name the signing token this way. */
    'x-gitlab-secret-token': z.string().optional(),
    'x-gitlab-instance': z.string().optional(),
    'x-gitlab-webhook-uuid': z.string().optional(),
})

const gitlabWebhookOutputSchema = z.object({
    received: z.literal(true),
    deliveryId: z.string(),
    action: z.string().optional(),
    reason: z.string().optional(),
})

const gitlabWebhookOps = standard.zod(
    gitlabWebhookOutputSchema,
    'gitlabWebhook'
)

export const gitlabWebhookContract = gitlabWebhookOps
    .create()
    .path('/webhooks/gitlab')
    .input((b) =>
        b.body(gitlabWebhookPayloadSchema).headers(gitlabWebhookHeadersSchema)
    )
    .output(gitlabWebhookOutputSchema)
    .errors((e) => [
        // 400 malformed webhook payload; 401 missing/mismatched token.
        ...standardDomainErrorContracts(e),
    ])
    .build()

export type GitlabWebhookInput = z.infer<
    InferInputSchema<typeof gitlabWebhookContract>
>

// ─── Webhook type guards ───────────────────────────────────────────────────

/** Narrow a verified body to a `Push Hook` (event header AND the fields the gate reads). */
export function isGitlabPushEvent(
    eventType: string,
    payload: GitlabWebhookEvent
): payload is GitlabPushEvent {
    if (eventType !== 'push' || !isRecord(payload)) return false
    const record = payload as unknown as Record<string, unknown>
    return (
        (record.object_kind === 'push' || record.event_name === 'push') &&
        typeof record.ref === 'string' &&
        typeof record.after === 'string' &&
        isRecord(record.project) &&
        typeof record.project.id === 'number' &&
        Array.isArray(record.commits)
    )
}

/** Narrow a verified body to a `Merge Request Hook`; the lifecycle needs an iid and a source branch. */
export function isGitlabMergeRequestEvent(
    eventType: string,
    payload: GitlabWebhookEvent
): payload is GitlabMergeRequestEvent {
    if (eventType !== 'merge_request' || !isRecord(payload)) return false
    const record = payload as unknown as Record<string, unknown>
    if (!isRecord(record.object_attributes)) return false
    const attributes = record.object_attributes
    return (
        (record.object_kind === 'merge_request' ||
            record.event_type === 'merge_request') &&
        typeof attributes.iid === 'number' &&
        Number.isInteger(attributes.iid) &&
        typeof attributes.source_branch === 'string' &&
        typeof attributes.target_branch === 'string' &&
        typeof attributes.title === 'string' &&
        isRecord(record.project) &&
        typeof record.project.id === 'number'
    )
}

// ─── Aggregated Contract ─────────────────────────────────────────────────

export const gitlabAppContract = {
    list: gitlabAppListContract,
    create: gitlabAppCreateContract,
    update: gitlabAppUpdateContract,
    delete: gitlabAppDeleteContract,
    webhook: gitlabWebhookContract,
}

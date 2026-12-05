/**
 * Gitea Code Provider Contracts
 *
 * Account CRUD for Gitea source provider configurations, repository
 * browsing (repositories, branches, tags) and the inbound webhook endpoint.
 * A Gitea account is an instance URL + a personal/project access token (no
 * OAuth app manifest — unlike GitHub). Exposed as `orpc.providers.code.gitea.*`.
 */
import z from 'zod/v4'

import { isRecord } from '@n0safe-labs/type-guards'

import { standard, standardDomainErrorContracts } from '@deployer/orpc-utils'
import type { InferInputSchema } from '@deployer/orpc-utils'

// ─── Account schemas ──────────────────────────────────────────────────────

/** The last delivery the account received, for the provider screen. */
export const giteaWebhookDeliverySchema = z.object({
    deliveryId: z.string(),
    event: z.string(),
    receivedAt: z.string(),
})

export const giteaAppConfigSchema = z.object({
    id: z.string(),
    name: z.string().min(1, 'Name is required'),
    url: z.string().min(1, 'Gitea URL is required'),
    /** The login `GET /api/v1/user` answered during validation; null before one is known. */
    username: z.string().nullable(),
    isActive: z.boolean(),
    /** Whether a webhook secret is stored. The secret itself is never returned. */
    webhookConfigured: z.boolean(),
    /** The address to paste into Gitea's webhook form, when the platform has a public URL. */
    webhookUrl: z.string().nullable(),
    /** The newest verified delivery, or null before the first one. */
    lastDelivery: giteaWebhookDeliverySchema.nullable(),
    /** The newest active preview across the account's services, or null. */
    lastPreviewUrl: z.string().nullable(),
    createdAt: z.string(),
    updatedAt: z.string(),
})

export const createGiteaAppInputSchema = z.object({
    name: z.string().min(1, 'Name is required').max(120),
    url: z.string().min(1, 'Gitea URL is required'),
    accessToken: z.string().min(1, 'Access token is required'),
    /** Optional: without it the webhook endpoint fails closed for this account. */
    webhookSecret: z.string().min(1).optional(),
})

export const updateGiteaAppInputSchema = z.object({
    name: z.string().min(1).max(120).optional(),
    url: z.string().min(1).optional(),
    accessToken: z.string().min(1).optional(),
    /** A new token, or null to clear it (webhooks then fail closed). */
    webhookSecret: z.string().min(1).nullable().optional(),
    /** Pause the account without deleting its credentials. */
    isActive: z.boolean().optional(),
})

const giteaAppListOutputSchema = z.object({
    apps: z.array(giteaAppConfigSchema),
    total: z.number(),
})

const giteaAppOps = standard.zod(giteaAppConfigSchema, 'giteaApp')

// ─── Repository browsing ──────────────────────────────────────────────────

/** One repository the account's token can read. */
export const giteaRepoSchema = z.object({
    id: z.number(),
    name: z.string(),
    /** `owner/name`. */
    fullName: z.string(),
    owner: z.string(),
    description: z.string().nullable(),
    private: z.boolean(),
    defaultBranch: z.string(),
    htmlUrl: z.string(),
    cloneUrl: z.string(),
    sshUrl: z.string().nullable(),
    language: z.string().nullable(),
    updatedAt: z.string(),
})

export const giteaBranchSchema = z.object({
    name: z.string(),
    sha: z.string(),
    protected: z.boolean(),
})

export const giteaTagSchema = z.object({
    name: z.string(),
    sha: z.string(),
})

/** Page size is bounded on the wire; one page is one answer. */
const PAGE_QUERY = {
    accountId: z.string().optional(),
    page: z.coerce.number().int().min(1).max(10_000).optional(),
    limit: z.coerce.number().int().min(1).max(50).optional(),
}

const repoListQuerySchema = z.object(PAGE_QUERY)

const repoListOutputSchema = z.object({
    /** The account the page was read with; null when no active account exists. */
    accountId: z.string().nullable(),
    repos: z.array(giteaRepoSchema),
    page: z.number(),
    limit: z.number(),
    /** Pass back as `page` for the next page; null at the end. */
    nextPage: z.number().nullable(),
    /** The account reaches more repositories than this page returned. */
    truncated: z.boolean(),
})

const listBranchesQuerySchema = z.object(PAGE_QUERY)

const branchListOutputSchema = z.object({
    accountId: z.string().nullable(),
    owner: z.string(),
    repo: z.string(),
    branches: z.array(giteaBranchSchema),
    page: z.number(),
    limit: z.number(),
    nextPage: z.number().nullable(),
    truncated: z.boolean(),
})

const listTagsQuerySchema = z.object(PAGE_QUERY)

const tagListOutputSchema = z.object({
    accountId: z.string().nullable(),
    owner: z.string(),
    repo: z.string(),
    tags: z.array(giteaTagSchema),
    page: z.number(),
    limit: z.number(),
    nextPage: z.number().nullable(),
    truncated: z.boolean(),
})

// ─── Contracts ────────────────────────────────────────────────────────────

export const giteaAppListContract = giteaAppOps
    .list()
    .path('/gitea/apps')
    .input(z.object({}))
    .output(giteaAppListOutputSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const giteaAppCreateContract = giteaAppOps
    .create()
    .path('/gitea/apps')
    .input((b) => b.body(createGiteaAppInputSchema))
    .output(giteaAppConfigSchema)
    .errors((e) => [
        // 409 duplicate name; 400 invalid URL/token.
        ...standardDomainErrorContracts(e),
    ])
    .build()

export const giteaAppUpdateContract = giteaAppOps
    .update()
    .input((b) =>
        b
            .params((p) => p`/gitea/apps/${p('id', z.string())}`)
            .body(updateGiteaAppInputSchema)
    )
    .output(giteaAppConfigSchema)
    .errors((e) => [
        // 404 for an unknown app id; 409 duplicate name.
        ...standardDomainErrorContracts(e),
    ])
    .build()

export const giteaAppDeleteContract = giteaAppOps
    .delete()
    .input((b) => b.params((p) => p`/gitea/apps/${p('id', z.string())}`))
    .output(z.object({ success: z.boolean() }))
    .errors((e) => [
        // 404 for unknown app id.
        ...standardDomainErrorContracts(e),
    ])
    .build()

const repoOps = standard.zod(giteaRepoSchema, 'giteaRepo')

export const giteaListReposContract = repoOps
    .list()
    .path('/gitea/repos')
    .input((b) => b.query(repoListQuerySchema))
    .output(repoListOutputSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const giteaListBranchesContract = repoOps
    .list()
    .input((b) =>
        b
            .params(
                (p) =>
                    p`/gitea/repos/${p('owner', z.string())}/${p('repo', z.string())}/branches`
            )
            .query(listBranchesQuerySchema)
    )
    .output(branchListOutputSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const giteaListTagsContract = repoOps
    .list()
    .input((b) =>
        b
            .params(
                (p) =>
                    p`/gitea/repos/${p('owner', z.string())}/${p('repo', z.string())}/tags`
            )
            .query(listTagsQuerySchema)
    )
    .output(tagListOutputSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

// ─── Webhook contract ─────────────────────────────────────────────────────

/**
 * A Gitea repository, as the event parser narrows it. Gitea's payloads are
 * GitHub-compatible; the fields below are the ones this feature reads and the
 * schema is a passthrough (`z.custom`), so unknown additions do not break a
 * delivery.
 */
export type GiteaRepository = {
    id: number
    name?: string
    full_name?: string
    html_url?: string
    clone_url?: string
    ssh_url?: string
    default_branch?: string
    private?: boolean
    fork?: boolean
    owner?: { login?: string } | null
}

/** Gitea labels are objects with `name` (GitHub uses `name` too, GitLab uses `title`). */
export type GiteaLabel = { id?: number; name?: string } | string

export type GiteaUser = {
    id?: number
    login?: string
    username?: string
    full_name?: string
}

/** Gitea `push` — the GitHub-compatible payload. */
export type GiteaPushEvent = {
    ref: string
    before?: string
    after: string
    compare_url?: string
    commits?: readonly {
        id?: string
        message?: string
        added?: readonly string[]
        modified?: readonly string[]
        removed?: readonly string[]
    }[]
    head_commit?: {
        id?: string
        message?: string
        added?: readonly string[]
        modified?: readonly string[]
        removed?: readonly string[]
    } | null
    repository: GiteaRepository
    pusher?: GiteaUser | null
    sender?: GiteaUser | null
}

/** The actions Gitea puts on `pull_request`. */
export type GiteaPullRequestAction =
    | 'opened'
    | 'closed'
    | 'reopened'
    | 'edited'
    | 'synchronized'
    | 'assigned'
    | 'unassigned'
    | 'label_updated'
    | 'label_cleared'
    | 'milestoned'
    | 'demilestoned'
    | 'review_requested'
    | 'review_request_removed'
    | (string & {})

export type GiteaPullRequestRef = {
    label?: string
    ref: string
    sha: string
    repo_id?: number
    repo?: GiteaRepository | null
}

export type GiteaPullRequestAttributes = {
    id?: number
    number: number
    title: string
    body?: string | null
    state?: string
    draft?: boolean
    merged?: boolean
    merged_at?: string | null
    merge_commit_sha?: string | null
    html_url?: string
    url?: string
    labels?: readonly GiteaLabel[]
    head: GiteaPullRequestRef
    base: GiteaPullRequestRef
}

/** `pull_request` — every action is acknowledged; the lifecycle decides which deploy. */
export type GiteaPullRequestEvent = {
    action: GiteaPullRequestAction
    number?: number
    pull_request: GiteaPullRequestAttributes
    repository: GiteaRepository
    sender?: GiteaUser | null
    commit_id?: string | null
}

/** Every payload the endpoint accepts; unknown event kinds are acknowledged and ignored. */
export type GiteaWebhookEvent =
    GiteaPushEvent | GiteaPullRequestEvent | Record<string, unknown>

/**
 * Gitea POSTs raw JSON to `/webhooks/gitea` with `X-Gitea-Event`,
 * `X-Gitea-Signature` (bare hex HMAC-SHA256) and `X-Gitea-Delivery`.
 * Gitea also sends the GitHub-compatible `X-Hub-Signature-256` with a
 * `sha256=` prefix, which this endpoint accepts as a fallback. Forgejo sends
 * the same values under `X-Forgejo-*`.
 */
export const giteaWebhookPayloadSchema = z.custom<GiteaWebhookEvent>()

export const giteaWebhookHeadersSchema = z.object({
    'x-gitea-event': z.string().optional(),
    'x-gitea-delivery': z.string().optional(),
    /** Bare lowercase hex HMAC-SHA256 of the raw body. */
    'x-gitea-signature': z.string().optional(),
    /** A more specific event name (e.g. `pull_request_review_comment`). */
    'x-gitea-event-type': z.string().optional(),
    /** GitHub-compatible copy of the signature, prefixed `sha256=`. */
    'x-hub-signature-256': z.string().optional(),
    'x-forgejo-event': z.string().optional(),
    'x-forgejo-delivery': z.string().optional(),
    'x-forgejo-signature': z.string().optional(),
})

const giteaWebhookOutputSchema = z.object({
    received: z.literal(true),
    deliveryId: z.string(),
    action: z.string().optional(),
    reason: z.string().optional(),
})

const giteaWebhookOps = standard.zod(giteaWebhookOutputSchema, 'giteaWebhook')

export const giteaWebhookContract = giteaWebhookOps
    .create()
    .path('/webhooks/gitea')
    .input((b) =>
        b.body(giteaWebhookPayloadSchema).headers(giteaWebhookHeadersSchema)
    )
    .output(giteaWebhookOutputSchema)
    .errors((e) => [
        // 400 malformed webhook payload; 401 missing/mismatched signature.
        ...standardDomainErrorContracts(e),
    ])
    .build()

export type GiteaWebhookInput = z.infer<
    InferInputSchema<typeof giteaWebhookContract>
>

// ─── Webhook type guards ───────────────────────────────────────────────────

/** Narrow a verified body to a `push` (event header AND the fields the gate reads). */
export function isGiteaPushEvent(
    eventType: string,
    payload: GiteaWebhookEvent
): payload is GiteaPushEvent {
    if (eventType !== 'push' || !isRecord(payload)) return false
    const record = payload as unknown as Record<string, unknown>
    return (
        typeof record.ref === 'string' &&
        typeof record.after === 'string' &&
        isRecord(record.repository) &&
        typeof record.repository.id === 'number'
    )
}

/** Narrow a verified body to a `pull_request`; the lifecycle needs a number, head and base. */
export function isGiteaPullRequestEvent(
    eventType: string,
    payload: GiteaWebhookEvent
): payload is GiteaPullRequestEvent {
    if (eventType !== 'pull_request' || !isRecord(payload)) return false
    const record = payload as unknown as Record<string, unknown>
    if (!isRecord(record.pull_request)) return false
    const pullRequest = record.pull_request
    if (!isRecord(pullRequest.head) || !isRecord(pullRequest.base)) {
        return false
    }
    return (
        typeof record.action === 'string' &&
        typeof pullRequest.number === 'number' &&
        Number.isInteger(pullRequest.number) &&
        pullRequest.number > 0 &&
        typeof pullRequest.title === 'string' &&
        typeof pullRequest.head.ref === 'string' &&
        typeof pullRequest.head.sha === 'string' &&
        typeof pullRequest.base.ref === 'string' &&
        isRecord(record.repository) &&
        typeof record.repository.id === 'number'
    )
}

// ─── Aggregated Contract ─────────────────────────────────────────────────

export const giteaAppContract = {
    list: giteaAppListContract,
    create: giteaAppCreateContract,
    update: giteaAppUpdateContract,
    delete: giteaAppDeleteContract,
    listRepos: giteaListReposContract,
    listBranches: giteaListBranchesContract,
    listTags: giteaListTagsContract,
    webhook: giteaWebhookContract,
}

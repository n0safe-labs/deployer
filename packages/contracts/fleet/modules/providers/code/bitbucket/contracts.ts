/**
 * Bitbucket Cloud Code Provider Contracts
 *
 * Account CRUD for Bitbucket Cloud source provider configurations, repository
 * browsing (workspaces, repositories, branches, tags) and the inbound webhook
 * endpoint. A Bitbucket Cloud account is a workspace slug plus an app
 * password or access token — there is no self-hosted instance URL to configure.
 * Exposed as `orpc.providers.code.bitbucket.*` once the aggregate router wires
 * this module.
 */
import { standard, standardDomainErrorContracts } from '@deployer/orpc-utils'
import type { InferInputSchema } from '@deployer/orpc-utils'

import { isRecord } from '@n0safe-labs/type-guards'
import z from 'zod/v4'

// ─── Account schemas ──────────────────────────────────────────────────────

/**
 * How the stored secret authenticates:
 *   - `app_password`: HTTP Basic with `username` + the password;
 *   - `access_token`: a repository/project/workspace access token (Bearer for
 *     REST, the password for the static `x-token-auth` username over git).
 */
export const bitbucketAuthTypeSchema = z.enum(['app_password', 'access_token'])
export type BitbucketAuthType = z.infer<typeof bitbucketAuthTypeSchema>

/**
 * The account's derived status. `webhook_missing` is a ready account whose
 * deliveries would fail closed until an operator stores the signing secret.
 */
export const bitbucketAppStatusSchema = z.enum([
    'ready',
    'webhook_missing',
    'disabled',
])
export type BitbucketAppStatus = z.infer<typeof bitbucketAppStatusSchema>

/** The last delivery the account received, for the provider screen. */
export const bitbucketWebhookDeliverySchema = z.object({
    deliveryId: z.string(),
    event: z.string(),
    receivedAt: z.string(),
})

export const bitbucketAppConfigSchema = z.object({
    id: z.string(),
    name: z.string().min(1, 'Name is required'),
    /** Bitbucket Cloud workspace slug. */
    workspace: z.string().min(1, 'Workspace is required'),
    /** Bitbucket username for Basic auth; null when a token-only account has none. */
    username: z.string().nullable(),
    authType: bitbucketAuthTypeSchema,
    isActive: z.boolean(),
    /** Ready / webhook missing / disabled — one value the UI can render directly. */
    status: bitbucketAppStatusSchema,
    /** Whether a webhook secret is stored. The secret itself is never returned. */
    webhookConfigured: z.boolean(),
    /** The address to paste into Bitbucket's webhook form, when the platform has a public URL. */
    webhookUrl: z.string().nullable(),
    /** The newest verified delivery, or null before the first one. */
    lastDelivery: bitbucketWebhookDeliverySchema.nullable(),
    /** The newest active preview across the account's services, or null. */
    lastPreviewUrl: z.string().nullable(),
    createdAt: z.string(),
    updatedAt: z.string(),
})

const usernameRequiredForBasic = (value: {
    authType?: BitbucketAuthType | undefined
    username?: string | undefined
}): boolean =>
    value.authType !== 'access_token' &&
    (value.username === undefined || value.username.trim() === '')

export const createBitbucketAppInputSchema = z
    .object({
        name: z.string().min(1, 'Name is required').max(120),
        workspace: z.string().min(1, 'Workspace is required').max(100),
        username: z.string().min(1).optional(),
        authType: bitbucketAuthTypeSchema.default('app_password'),
        accessToken: z.string().min(1, 'Access token is required'),
        /** Optional: without it the webhook endpoint fails closed for this account. */
        webhookSecret: z.string().min(1).optional(),
        isActive: z.boolean().optional(),
    })
    .superRefine((value, ctx) => {
        if (usernameRequiredForBasic(value)) {
            ctx.addIssue({
                code: 'custom',
                path: ['username'],
                message: 'A Bitbucket username is required for an app password',
            })
        }
    })

export const updateBitbucketAppInputSchema = z
    .object({
        name: z.string().min(1).max(120).optional(),
        workspace: z.string().min(1).max(100).optional(),
        username: z.string().min(1).nullable().optional(),
        authType: bitbucketAuthTypeSchema.optional(),
        accessToken: z.string().min(1).optional(),
        /** A new secret, or null to clear it (webhooks then fail closed). */
        webhookSecret: z.string().min(1).nullable().optional(),
        /** Pause the account without deleting its credentials. */
        isActive: z.boolean().optional(),
    })
    .superRefine((value, ctx) => {
        // The effective values are validated in the controller, where the
        // existing row is known; this catches the unambiguous case.
        if (
            value.authType === 'app_password' &&
            value.username !== undefined &&
            value.username !== null &&
            value.username.trim() === ''
        ) {
            ctx.addIssue({
                code: 'custom',
                path: ['username'],
                message: 'A Bitbucket username is required for an app password',
            })
        }
    })

const bitbucketAppListOutputSchema = z.object({
    apps: z.array(bitbucketAppConfigSchema),
    total: z.number(),
})

const bitbucketAppOps = standard.zod(bitbucketAppConfigSchema, 'bitbucketApp')

// ─── Repository browsing ──────────────────────────────────────────────────

/** One Bitbucket Cloud workspace the stored credential can read. */
export const bitbucketWorkspaceSchema = z.object({
    uuid: z.string(),
    slug: z.string(),
    name: z.string(),
})

/** One repository in a workspace. */
export const bitbucketRepoSchema = z.object({
    uuid: z.string(),
    slug: z.string(),
    name: z.string(),
    /** `workspace/slug`. */
    fullName: z.string(),
    workspace: z.string(),
    description: z.string().nullable(),
    private: z.boolean(),
    defaultBranch: z.string(),
    htmlUrl: z.string(),
    cloneUrl: z.string(),
    language: z.string().nullable(),
    updatedAt: z.string(),
})

export const bitbucketBranchSchema = z.object({
    name: z.string(),
    sha: z.string(),
    /** The workspace/repository default branch, when Bitbucket marks one. */
    isDefault: z.boolean(),
})

export const bitbucketTagSchema = z.object({
    name: z.string(),
    sha: z.string(),
})

/** Page size is bounded on the wire; one page is one answer. */
const PAGE_QUERY = {
    accountId: z.string().optional(),
    page: z.coerce.number().int().min(1).max(10_000).optional(),
    limit: z.coerce.number().int().min(1).max(100).optional(),
}

const workspaceListOutputSchema = z.object({
    accountId: z.string(),
    workspaces: z.array(bitbucketWorkspaceSchema),
    page: z.number(),
    limit: z.number(),
    nextPage: z.number().nullable(),
    truncated: z.boolean(),
})

const repoListQuerySchema = z.object({
    ...PAGE_QUERY,
    /** Defaults to the account's own workspace. */
    workspace: z.string().optional(),
})

const repoListOutputSchema = z.object({
    /** The account the page was read with. */
    accountId: z.string(),
    workspace: z.string(),
    repos: z.array(bitbucketRepoSchema),
    page: z.number(),
    limit: z.number(),
    /** Pass back as `page` for the next page; null at the end. */
    nextPage: z.number().nullable(),
    /** The workspace reaches more repositories than this page returned. */
    truncated: z.boolean(),
})

const branchListOutputSchema = z.object({
    accountId: z.string(),
    workspace: z.string(),
    repo: z.string(),
    branches: z.array(bitbucketBranchSchema),
    page: z.number(),
    limit: z.number(),
    nextPage: z.number().nullable(),
    truncated: z.boolean(),
})

const tagListOutputSchema = z.object({
    accountId: z.string(),
    workspace: z.string(),
    repo: z.string(),
    tags: z.array(bitbucketTagSchema),
    page: z.number(),
    limit: z.number(),
    nextPage: z.number().nullable(),
    truncated: z.boolean(),
})

// ─── Contracts ────────────────────────────────────────────────────────────

export const bitbucketAppListContract = bitbucketAppOps
    .list()
    .path('/bitbucket/apps')
    .input(z.object({}))
    .output(bitbucketAppListOutputSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const bitbucketAppCreateContract = bitbucketAppOps
    .create()
    .path('/bitbucket/apps')
    .input((b) => b.body(createBitbucketAppInputSchema))
    .output(bitbucketAppConfigSchema)
    .errors((e) => [
        // 409 duplicate name/workspace; 400 invalid workspace or credential.
        ...standardDomainErrorContracts(e),
    ])
    .build()

export const bitbucketAppUpdateContract = bitbucketAppOps
    .update()
    .input((b) =>
        b
            .params((p) => p`/bitbucket/apps/${p('id', z.string())}`)
            .body(updateBitbucketAppInputSchema)
    )
    .output(bitbucketAppConfigSchema)
    .errors((e) => [
        // 404 for an unknown app id; 409 duplicate name/workspace.
        ...standardDomainErrorContracts(e),
    ])
    .build()

export const bitbucketAppDeleteContract = bitbucketAppOps
    .delete()
    .input((b) => b.params((p) => p`/bitbucket/apps/${p('id', z.string())}`))
    .output(z.object({ success: z.boolean() }))
    .errors((e) => [
        // 404 for unknown app id.
        ...standardDomainErrorContracts(e),
    ])
    .build()

const workspaceOps = standard.zod(
    bitbucketWorkspaceSchema,
    'bitbucketWorkspace'
)
const repoOps = standard.zod(bitbucketRepoSchema, 'bitbucketRepo')

export const bitbucketListWorkspacesContract = workspaceOps
    .list()
    .path('/bitbucket/workspaces')
    .input((b) => b.query(z.object(PAGE_QUERY)))
    .output(workspaceListOutputSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const bitbucketListReposContract = repoOps
    .list()
    .path('/bitbucket/repos')
    .input((b) => b.query(repoListQuerySchema))
    .output(repoListOutputSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const bitbucketListBranchesContract = repoOps
    .list()
    .input((b) =>
        b
            .params(
                (p) =>
                    p`/bitbucket/repos/${p('workspace', z.string())}/${p('repo', z.string())}/branches`
            )
            .query(z.object(PAGE_QUERY))
    )
    .output(branchListOutputSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const bitbucketListTagsContract = repoOps
    .list()
    .input((b) =>
        b
            .params(
                (p) =>
                    p`/bitbucket/repos/${p('workspace', z.string())}/${p('repo', z.string())}/tags`
            )
            .query(z.object(PAGE_QUERY))
    )
    .output(tagListOutputSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

// ─── Webhook contract ─────────────────────────────────────────────────────

/** The repository object Bitbucket repeats on push and pull-request payloads. */
export type BitbucketRepository = {
    type?: string
    uuid?: string
    name?: string
    full_name?: string
    is_private?: boolean
    mainbranch?: { name?: string } | null
    workspace?: { slug?: string; name?: string } | null
    links?: {
        html?: { href?: string } | null
        clone?: readonly { name?: string; href?: string }[] | null
    } | null
}

/** A branch/tag reference; `new` is null on a deleted branch. */
export type BitbucketRef = {
    type?: string
    name?: string
    target?: {
        type?: string
        hash?: string
        message?: string
        date?: string
        links?: Record<string, unknown> | null
    } | null
}

export type BitbucketCommit = {
    hash?: string
    message?: string
    date?: string
    /** Some relays include the changed paths on each commit. */
    files?: readonly string[]
    added?: readonly string[]
    modified?: readonly string[]
    removed?: readonly string[]
}

export type BitbucketPushChange = {
    old?: BitbucketRef | null
    new?: BitbucketRef | null
    created?: boolean
    closed?: boolean
    forced?: boolean
    truncated?: boolean
    commits?: readonly BitbucketCommit[]
}

/** `repo:push` — one delivery can carry several branch/tag changes. */
export type BitbucketPushEvent = {
    push: { changes: readonly BitbucketPushChange[] }
    repository: BitbucketRepository
    actor?: { display_name?: string; nickname?: string } | null
}

export type BitbucketPullRequestRepository = BitbucketRepository & {
    uuid?: string
}

export type BitbucketPullRequestEndpoint = {
    branch?: { name?: string } | null
    commit?: { hash?: string } | null
    repository?: BitbucketPullRequestRepository | null
}

/** Bitbucket Cloud has no native PR labels; the field is accepted when a relay adds it. */
export type BitbucketPullRequestLabel =
    { name?: string; title?: string } | string

export type BitbucketPullRequest = {
    id: number
    title: string
    description?: string | null
    state?: string
    draft?: boolean
    labels?: readonly BitbucketPullRequestLabel[]
    source?: BitbucketPullRequestEndpoint | null
    destination?: BitbucketPullRequestEndpoint | null
    links?: { html?: { href?: string } | null } | null
    updated_on?: string
}

/** `pullrequest:created/updated/fulfilled/rejected`. */
export type BitbucketPullRequestEvent = {
    pullrequest: BitbucketPullRequest
    repository: BitbucketRepository
    actor?: { display_name?: string; nickname?: string } | null
}

/** Every payload the endpoint accepts; unknown event kinds are acknowledged and ignored. */
export type BitbucketWebhookEvent =
    BitbucketPushEvent | BitbucketPullRequestEvent | Record<string, unknown>

/**
 * Bitbucket Cloud POSTs raw JSON to `/webhooks/bitbucket` with:
 *   - `X-Event-Key`       — `repo:push`, `pullrequest:created`, …
 *   - `X-Hub-Signature`   — `sha256=<hex>` HMAC-SHA256 of the RAW body
 *   - `X-Hook-UUID`       — the webhook's own UUID (stable across deliveries)
 *   - `X-Request-UUID`    — a per-request UUID (may change on a retry)
 *
 * The guard reads these from the DETAILED input structure the ORPC codec
 * produces: `{ body, headers }`.
 */
export const bitbucketWebhookPayloadSchema = z.custom<BitbucketWebhookEvent>()

export const bitbucketWebhookHeadersSchema = z.object({
    'x-event-key': z.string().optional(),
    /** `sha256=<hex>` HMAC-SHA256 over the raw body. */
    'x-hub-signature': z.string().optional(),
    /** Some proxies normalize the header to the GitHub spelling. */
    'x-hub-signature-256': z.string().optional(),
    'x-hook-uuid': z.string().optional(),
    'x-request-uuid': z.string().optional(),
    'user-agent': z.string().optional(),
})

const bitbucketWebhookOutputSchema = z.object({
    received: z.literal(true),
    deliveryId: z.string(),
    action: z.string().optional(),
    reason: z.string().optional(),
})

const bitbucketWebhookOps = standard.zod(
    bitbucketWebhookOutputSchema,
    'bitbucketWebhook'
)

export const bitbucketWebhookContract = bitbucketWebhookOps
    .create()
    .path('/webhooks/bitbucket')
    .input((b) =>
        b
            .body(bitbucketWebhookPayloadSchema)
            .headers(bitbucketWebhookHeadersSchema)
    )
    .output(bitbucketWebhookOutputSchema)
    .errors((e) => [
        // 400 malformed webhook payload; 401 missing/mismatched signature.
        ...standardDomainErrorContracts(e),
    ])
    .build()

export type BitbucketWebhookInput = z.infer<
    InferInputSchema<typeof bitbucketWebhookContract>
>

// ─── Webhook type guards ───────────────────────────────────────────────────

/** Narrow a verified body to `repo:push`; a delivery without changes is not deployable. */
export function isBitbucketPushEvent(
    payload: BitbucketWebhookEvent
): payload is BitbucketPushEvent {
    if (!isRecord(payload)) return false
    const record = payload as unknown as Record<string, unknown>
    const push = record.push
    return (
        isRecord(push) &&
        Array.isArray(push.changes) &&
        isRecord(record.repository) &&
        typeof record.repository.full_name === 'string'
    )
}

/**
 * Narrow a verified body to a pull request. The id, title and both endpoints
 * are the fields the preview lifecycle reads; a closed/merged payload may omit
 * the commit hash, which the cleanup path does not need.
 */
export function isBitbucketPullRequestEvent(
    payload: BitbucketWebhookEvent
): payload is BitbucketPullRequestEvent {
    if (!isRecord(payload)) return false
    const record = payload as unknown as Record<string, unknown>
    const pullRequest = record.pullrequest
    if (!isRecord(pullRequest)) return false
    if (!isRecord(pullRequest.source) || !isRecord(pullRequest.destination)) {
        return false
    }
    const sourceBranch = pullRequest.source.branch
    const destinationBranch = pullRequest.destination.branch
    return (
        typeof pullRequest.id === 'number' &&
        Number.isInteger(pullRequest.id) &&
        pullRequest.id > 0 &&
        typeof pullRequest.title === 'string' &&
        isRecord(sourceBranch) &&
        typeof sourceBranch.name === 'string' &&
        isRecord(destinationBranch) &&
        typeof destinationBranch.name === 'string' &&
        isRecord(record.repository) &&
        typeof record.repository.full_name === 'string'
    )
}

// ─── Event vocabulary ─────────────────────────────────────────────────────

/** The normalized event names the controller dispatches on. */
export type BitbucketEventType = 'push' | 'pullrequest' | string

/**
 * Bitbucket's `X-Event-Key` → the provider/event vocabulary the rest of the
 * system uses. Unknown keys are lowercased and returned verbatim so the
 * controller can acknowledge them with a precise reason.
 */
export function normalizeBitbucketEventKey(raw: string): BitbucketEventType {
    const key = raw.trim().toLowerCase()
    if (key === 'repo:push') return 'push'
    if (key.startsWith('pullrequest:')) return 'pullrequest'
    return key
}

/** The PR lifecycle action a verified `X-Event-Key` names. */
export type BitbucketPullRequestAction =
    'open' | 'update' | 'close' | 'merge' | 'ignored'

export function bitbucketPullRequestAction(
    eventKey: string
): BitbucketPullRequestAction {
    switch (eventKey.trim().toLowerCase()) {
        case 'pullrequest:created':
            return 'open'
        case 'pullrequest:updated':
            return 'update'
        case 'pullrequest:rejected':
            return 'close'
        case 'pullrequest:fulfilled':
            return 'merge'
        default:
            return 'ignored'
    }
}

// ─── Aggregated Contract ─────────────────────────────────────────────────

export const bitbucketCodeProviderContract = {
    list: bitbucketAppListContract,
    create: bitbucketAppCreateContract,
    update: bitbucketAppUpdateContract,
    delete: bitbucketAppDeleteContract,
    listWorkspaces: bitbucketListWorkspacesContract,
    listRepos: bitbucketListReposContract,
    listBranches: bitbucketListBranchesContract,
    listTags: bitbucketListTagsContract,
    webhook: bitbucketWebhookContract,
}

export type BitbucketCodeProviderContract = typeof bitbucketCodeProviderContract

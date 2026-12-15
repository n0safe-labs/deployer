/**
 * C06 — git-provider CONNECTION procedures.
 *
 * A connection is the platform's one credential-bearing record per provider
 * account. Reads never return a secret; writes accept a secret only to store
 * it (the sealed columns are the only place it lands), and an omitted field on
 * update keeps the stored value — an empty string never clears one.
 */
import { standard, standardDomainErrorContracts } from '@deployer/orpc-utils'

import z from 'zod/v4'

import {
    gitConnectionAuthKindSchema,
    gitProviderBranchSchema,
    gitProviderConnectionSchema,
    gitProviderProbeSchema,
    gitProviderRepositorySchema,
    gitProviderSchema,
    gitProviderWebhookRegistrationSchema,
} from './schema'

// ─── Inputs ────────────────────────────────────────────────────────────────

/**
 * Create a connection. Which credential fields are required depends on
 * `provider`/`authKind`; the API validates that combination (a GitHub App
 * needs `appId` + `privateKey` + `clientId` + `clientSecret`, a token needs
 * `accessToken`, …), so the contract keeps them all optional and one sentence
 * explains a missing one instead of a schema error naming three fields.
 */
export const createGitProviderConnectionInputSchema = z.object({
    name: z.string().min(1).max(120),
    provider: gitProviderSchema,
    /** API base URL; omitted uses the provider's public default. */
    baseUrl: z.url().optional(),
    authKind: gitConnectionAuthKindSchema,
    accessToken: z.string().min(1).optional(),
    username: z.string().min(1).optional(),
    appId: z.string().min(1).optional(),
    clientId: z.string().min(1).optional(),
    clientSecret: z.string().min(1).optional(),
    privateKey: z.string().min(1).optional(),
    installationId: z.string().min(1).optional(),
    webhookSecret: z.string().min(1).optional(),
    /** Register a webhook immediately after a connected probe. */
    registerWebhook: z
        .object({ repositoryFullName: z.string().min(1).max(500) })
        .optional(),
})
export type CreateGitProviderConnectionInput = z.input<
    typeof createGitProviderConnectionInputSchema
>

/**
 * Patch a connection. Same fields, all optional: an omitted credential keeps
 * the stored one, and an empty string is rejected rather than treated as a
 * delete.
 */
export const updateGitProviderConnectionInputSchema =
    createGitProviderConnectionInputSchema.partial()
export type UpdateGitProviderConnectionInput = z.input<
    typeof updateGitProviderConnectionInputSchema
>

export const removeGitProviderConnectionInputSchema = z.object({
    confirm: z.literal(true),
})

export const listGitProviderRepositoriesQuerySchema = z.object({
    page: z.coerce.number().int().min(1).max(10_000).optional(),
    limit: z.coerce.number().int().min(1).max(100).optional(),
})
export type ListGitProviderRepositoriesQuery = z.output<
    typeof listGitProviderRepositoriesQuerySchema
>

export const registerGitProviderWebhookInputSchema = z.object({
    repositoryFullName: z.string().min(1).max(500),
})
export type RegisterGitProviderWebhookInput = z.input<
    typeof registerGitProviderWebhookInputSchema
>

// ─── Outputs ───────────────────────────────────────────────────────────────

const connectionWithProbeSchema = z.object({
    connection: gitProviderConnectionSchema,
    probe: gitProviderProbeSchema,
})

const connectionListSchema = z.object({
    connections: z.array(gitProviderConnectionSchema),
})

const repositoryListSchema = z.object({
    repositories: z.array(gitProviderRepositorySchema),
    /** True when the provider had more pages than were read. */
    truncated: z.boolean(),
})

const branchListSchema = z.object({
    branches: z.array(gitProviderBranchSchema),
})

const removeConnectionOutputSchema = z.object({
    id: z.string(),
    removed: z.boolean(),
    /** True when the row was already absent; remove is idempotent. */
    alreadyGone: z.boolean(),
})

// ─── Contracts ─────────────────────────────────────────────────────────────

const connectionOps = standard.zod(
    gitProviderConnectionSchema,
    'gitProviderConnection'
)
const repositoriesOps = standard.zod(
    gitProviderRepositorySchema,
    'gitProviderRepository'
)
const branchOps = standard.zod(gitProviderBranchSchema, 'gitProviderBranch')
const webhookOps = standard.zod(
    gitProviderWebhookRegistrationSchema,
    'gitProviderWebhook'
)

export const listGitProviderConnectionsContract = connectionOps
    .list()
    .path('/git-providers/connections')
    .input(z.object({}))
    .output(connectionListSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const getGitProviderConnectionContract = connectionOps
    .read()
    .input((b) =>
        b.params((p) => p`/git-providers/connections/${p('id', z.uuid())}`)
    )
    .output(gitProviderConnectionSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const createGitProviderConnectionContract = connectionOps
    .create()
    .path('/git-providers/connections')
    .input((b) => b.body(createGitProviderConnectionInputSchema))
    .output(connectionWithProbeSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const updateGitProviderConnectionContract = connectionOps
    .update()
    .input((b) =>
        b
            .params((p) => p`/git-providers/connections/${p('id', z.uuid())}`)
            .body(updateGitProviderConnectionInputSchema)
    )
    .output(connectionWithProbeSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

/** Probe now: a result, never an upstream 401 (the screen shows the refusal). */
export const probeGitProviderConnectionContract = connectionOps
    .create()
    .input((b) =>
        b
            .params(
                (p) => p`/git-providers/connections/${p('id', z.uuid())}/probe`
            )
            .body(z.object({}))
    )
    .output(gitProviderProbeSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

/**
 * Remove a connection. Destructive, so the client must confirm explicitly;
 * the call is idempotent and reports `alreadyGone` instead of 404.
 */
export const removeGitProviderConnectionContract = connectionOps
    .create()
    .input((b) =>
        b
            .params(
                (p) => p`/git-providers/connections/${p('id', z.uuid())}/remove`
            )
            .body(removeGitProviderConnectionInputSchema)
    )
    .output(removeConnectionOutputSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const listGitProviderConnectionRepositoriesContract = repositoriesOps
    .list()
    .input((b) =>
        b
            .params(
                (p) =>
                    p`/git-providers/connections/${p('id', z.uuid())}/repositories`
            )
            .query(listGitProviderRepositoriesQuerySchema)
    )
    .output(repositoryListSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const listGitProviderConnectionBranchesContract = branchOps
    .list()
    .input((b) =>
        b.params(
            (p) =>
                p`/git-providers/connections/${p('id', z.uuid())}/branches/${p(
                    'owner',
                    z.string().min(1)
                )}/${p('repository', z.string().min(1))}`
        )
    )
    .output(branchListSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const registerGitProviderWebhookContract = webhookOps
    .create()
    .input((b) =>
        b
            .params(
                (p) =>
                    p`/git-providers/connections/${p('id', z.uuid())}/webhooks`
            )
            .body(registerGitProviderWebhookInputSchema)
    )
    .output(gitProviderWebhookRegistrationSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const connectionsContract = {
    list: listGitProviderConnectionsContract,
    get: getGitProviderConnectionContract,
    create: createGitProviderConnectionContract,
    update: updateGitProviderConnectionContract,
    probe: probeGitProviderConnectionContract,
    remove: removeGitProviderConnectionContract,
    repositories: listGitProviderConnectionRepositoriesContract,
    branches: listGitProviderConnectionBranchesContract,
    registerWebhook: registerGitProviderWebhookContract,
}

export type ConnectionsContract = typeof connectionsContract

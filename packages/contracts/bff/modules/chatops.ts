import { oc } from '@orpc/contract'
import z from 'zod/v4'

import { standard, standardDomainErrorContracts } from '@deployer/orpc-utils'

/**
 * ChatOps — run release commands from Slack, Discord or Teams (C09).
 *
 * ── WHAT THIS SURFACE IS ─────────────────────────────────────────────────────
 * Two halves with opposite trust shapes:
 *
 * 1. The ADMIN surface below (`connections`, `invocations`) is authenticated oRPC.
 *    Secrets are write-only: a create/update may carry them, no read ever answers
 *    with one — the view exposes `*Configured` booleans only.
 * 2. The INBOUND webhook is deliberately NOT an oRPC procedure. Each provider
 *    signs the exact request bytes (Slack `x-slack-signature`, Discord
 *    `x-signature-ed25519`, Teams a RS256 JWT), so the signature is the
 *    authentication and the route reads `req.rawBody` like the billing webhook.
 *    It therefore carries no access declaration and never enters the dashboard
 *    contract; see the BFF chatops module for the verifier suite.
 *
 * ── WHY A COMMAND IS AN INVOCATION ROW ───────────────────────────────────────
 * Every inbound event is recorded once (`chatops_invocations`, unique on
 * connection + provider event id). A provider retry answers with the stored
 * result instead of executing twice, and a refusal (`unauthorized`, `refused`,
 * `not_configured`) is a row too — an unaudited refusal is a silent one.
 *
 * ── WHY DISPATCH GOES THROUGH RELEASES ───────────────────────────────────────
 * The BFF releases service owns trigger/rollback/approve against the runtime,
 * including its role, approval and passkey gates. ChatOps maps an external user
 * to a platform user through `userMappings` and then asks that service; it never
 * calls a system actor and never decides an approval itself.
 */

export const chatopsProviderSchema = z.enum(['slack', 'discord', 'teams'])
export type ChatopsProvider = z.output<typeof chatopsProviderSchema>

export const chatopsScopeSchema = z.enum(['platform', 'project'])
export type ChatopsScope = z.output<typeof chatopsScopeSchema>

export const chatopsConnectionStatusSchema = z.enum([
    'not_configured',
    'unauthorized',
    'connected',
    'error',
    'disabled',
])
export type ChatopsConnectionStatus = z.output<
    typeof chatopsConnectionStatusSchema
>

export const chatopsInvocationStatusSchema = z.enum([
    'received',
    'authorized',
    'running',
    'succeeded',
    'failed',
    'refused',
    'not_configured',
    'unauthorized',
])
export type ChatopsInvocationStatus = z.output<
    typeof chatopsInvocationStatusSchema
>

/** One external-user mapping: who outside, who inside, with which ceiling role. */
export const chatopsUserMappingSchema = z.object({
    userId: z.string().min(1),
    role: z.string().min(1),
})
export type ChatopsUserMapping = z.output<typeof chatopsUserMappingSchema>

/**
 * A connection as an operator reads it. Secret columns are `*Configured`
 * booleans — the sealed plaintext never leaves the store.
 */
export const chatopsConnectionSchema = z.object({
    id: z.string(),
    organizationId: z.string().nullable(),
    scope: chatopsScopeSchema,
    projectId: z.string().nullable(),
    provider: chatopsProviderSchema,
    name: z.string(),
    workspaceId: z.string(),
    appId: z.string().nullable(),
    status: chatopsConnectionStatusSchema,
    capabilities: z.array(z.string()),
    userMappings: z.record(z.string(), chatopsUserMappingSchema),
    isEnabled: z.boolean(),
    signingSecretConfigured: z.boolean(),
    botTokenConfigured: z.boolean(),
    publicKeyConfigured: z.boolean(),
    lastVerifiedAt: z.iso.datetime().nullable(),
    createdAt: z.iso.datetime(),
    updatedAt: z.iso.datetime(),
})
export type ChatopsConnection = z.output<typeof chatopsConnectionSchema>

export const chatopsConnectionsSchema = z.object({
    items: z.array(chatopsConnectionSchema),
})
export type ChatopsConnections = z.output<typeof chatopsConnectionsSchema>

/** One recorded inbound command. `payload` stays server-side, redacted. */
export const chatopsInvocationSchema = z.object({
    id: z.string(),
    connectionId: z.string(),
    providerEventId: z.string(),
    command: z.string(),
    externalUserId: z.string().nullable(),
    channelId: z.string().nullable(),
    status: chatopsInvocationStatusSchema,
    resultSummary: z.string().nullable(),
    error: z.string().nullable(),
    invokedAt: z.iso.datetime(),
})
export type ChatopsInvocation = z.output<typeof chatopsInvocationSchema>

export const chatopsInvocationsSchema = z.object({
    items: z.array(chatopsInvocationSchema),
})
export type ChatopsInvocations = z.output<typeof chatopsInvocationsSchema>

const userMappingsInput = z
    .record(z.string(), chatopsUserMappingSchema)
    .default({})

export const chatopsConnectionCreateInputSchema = z.object({
    scope: chatopsScopeSchema.default('platform'),
    projectId: z.string().min(1).nullable().default(null),
    provider: chatopsProviderSchema,
    name: z.string().trim().min(1).max(120),
    workspaceId: z.string().trim().min(1).max(256),
    appId: z.string().trim().max(256).nullable().default(null),
    /** Write-only. Stored sealed; never answered by a read. */
    signingSecret: z.string().min(1).max(4096).optional(),
    /** Write-only. Stored sealed; never answered by a read. */
    botToken: z.string().min(1).max(8192).optional(),
    /** Discord application public key (hex), or a Teams JWKS-friendly thumbprint. */
    publicKey: z.string().trim().max(4096).nullable().default(null),
    capabilities: z.array(z.string().trim().min(1).max(64)).max(32).default([]),
    userMappings: userMappingsInput,
    isEnabled: z.boolean().default(true),
})
export type ChatopsConnectionCreateInput = z.output<
    typeof chatopsConnectionCreateInputSchema
>

/**
 * The update body: every field optional and NO defaults.
 *
 * `.partial()` on the create body would keep its `.default()` wrappers, and Zod
 * applies a default to an absent optional field — a label-only PATCH would then
 * silently clear the secrets and mappings. Keep this schema explicit.
 */
export const chatopsConnectionPatchInputSchema = z.object({
    name: z.string().trim().min(1).max(120).optional(),
    workspaceId: z.string().trim().min(1).max(256).optional(),
    appId: z.string().trim().max(256).nullable().optional(),
    signingSecret: z.string().min(1).max(4096).optional(),
    botToken: z.string().min(1).max(8192).optional(),
    publicKey: z.string().trim().max(4096).nullable().optional(),
    status: chatopsConnectionStatusSchema.optional(),
    capabilities: z.array(z.string().trim().min(1).max(64)).max(32).optional(),
    userMappings: z.record(z.string(), chatopsUserMappingSchema).optional(),
    isEnabled: z.boolean().optional(),
})
export type ChatopsConnectionPatchInput = z.output<
    typeof chatopsConnectionPatchInputSchema
>

export const chatopsInvocationsListInputSchema = z.object({
    connectionId: z.string().min(1).optional(),
    limit: z.coerce.number().int().min(1).max(200).default(50),
})
export type ChatopsInvocationsListInput = z.output<
    typeof chatopsInvocationsListInputSchema
>

const connectionsOps = standard.zod(
    chatopsConnectionsSchema,
    'chatopsConnections'
)
const connectionOps = standard.zod(chatopsConnectionSchema, 'chatopsConnection')
const invocationsOps = standard.zod(
    chatopsInvocationsSchema,
    'chatopsInvocations'
)

/** Every ChatOps connection of the active organization, secrets excluded. */
export const chatopsConnectionsListContract = connectionsOps
    .list()
    .path('/chatops/connections')
    .input(z.object({}).optional())
    .output(chatopsConnectionsSchema)
    .summary(
        'ChatOps connections (secrets are reported as configured booleans)'
    )
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

/** Connect a Slack/Discord/Teams workspace. Secrets are write-only. */
export const chatopsConnectionCreateContract = connectionOps
    .create()
    .path('/chatops/connections')
    .input((b) => b.body(chatopsConnectionCreateInputSchema))
    .output(chatopsConnectionSchema)
    .summary('Create a ChatOps connection')
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

/** Patch a connection. An absent secret field leaves the stored secret alone. */
export const chatopsConnectionUpdateContract = connectionOps
    .update({ idFieldName: 'id', idSchema: z.string().min(1) })
    .path('/chatops/connections/{id}')
    .input((b) =>
        b
            .params(z.object({ id: z.string().min(1) }))
            .body(chatopsConnectionPatchInputSchema)
    )
    .output(chatopsConnectionSchema)
    .summary('Update a ChatOps connection')
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

/** Turn a connection off. Its rows and invocations stay for the audit trail. */
export const chatopsConnectionDisableContract = connectionOps
    .create()
    .path('/chatops/connections/{id}/disable')
    .input((b) =>
        b
            .params(z.object({ id: z.string().min(1) }))
            .body(z.object({}).optional())
    )
    .output(chatopsConnectionSchema)
    .summary('Disable a ChatOps connection')
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

/** The recorded inbound commands, newest first. */
export const chatopsInvocationsListContract = invocationsOps
    .list()
    .path('/chatops/invocations')
    .input((b) => b.query(chatopsInvocationsListInputSchema))
    .output(chatopsInvocationsSchema)
    .summary('ChatOps invocation audit rows')
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const chatopsContract = oc.router({
    connectionsList: chatopsConnectionsListContract,
    connectionCreate: chatopsConnectionCreateContract,
    connectionUpdate: chatopsConnectionUpdateContract,
    connectionDisable: chatopsConnectionDisableContract,
    invocationsList: chatopsInvocationsListContract,
})

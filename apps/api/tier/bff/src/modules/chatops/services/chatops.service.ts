import { Cause, Context, Effect, Option } from 'effect'

import type {
    ChatopsConnection,
    ChatopsConnectionCreateInput,
    ChatopsConnectionPatchInput,
    ChatopsInvocation,
    ChatopsProvider,
} from '@deployer/bff-contracts/modules/chatops'
import type { PlatformSecret } from '@deployer/shared/core/modules/auth/orpc/secrets'
import type { ServiceClients } from '@deployer/shared/server'
import { currentOrganizationId } from '@deployer/shared/core/modules/tenant/tenant-context'

import { PlatformAuditService } from '../../platform-audit/services/platform-audit.service'
import {
    ChatopsConnectionInvalidError,
    ChatopsConnectionNotFoundError,
} from '../chatops.errors'
import {
    ChatopsJwksPort,
    ChatopsReleasesPort,
    ChatopsStorePort,
    type ChatopsConnectionRecord,
    type ChatopsInvocationPatch,
    type ChatopsInvocationRecord,
    type ChatopsReleasesReads,
} from '../chatops.port'
import {
    chatopsCommandWord,
    parseChatopsCommand,
    parseChatopsEvent,
    type ChatopsCommand,
} from '../parsers'
import {
    peekJwtKidAndIssuer,
    verifyDiscordSignature,
    verifySlackSignature,
    verifyTeamsJwt,
} from '../signatures'

import type { PlatformAuditRepository } from '../../platform-audit/repositories/platform-audit.repository'

/**
 * ChatOps: provider webhooks in, release commands out — audited both ways.
 *
 * ── THE INBOUND ORDER IS THE SECURITY ────────────────────────────────────────
 * 1. Parse (untrusted) only far enough to name the workspace and event id.
 * 2. Locate the connection by provider + workspace; a missing or secret-less
 *    connection is a typed `not_configured` refusal, recorded when a row can
 *    carry it (no connection, no FK — that refusal is answer-only).
 * 3. Verify the provider signature over the EXACT raw body. Failure records
 *    `unauthorized` and executes nothing.
 * 4. Idempotency: a known `(connection, provider_event_id)` answers with the
 *    stored invocation and never re-executes.
 * 5. Map the external user; unmapped is `unauthorized`.
 * 6. Dispatch through the BFF releases service. Its refusals map to
 *    `refused`/`unauthorized`; this module never calls a system actor and
 *    never decides an approval itself.
 *
 * The webhook face returns plain `{status, body}` values (not thrown domain
 * errors) because the plain Nest controller maps them onto HTTP exactly like
 * the billing webhook; the admin face is ordinary oRPC over the same store.
 */

export type ChatopsInboundResult = {
    readonly httpStatus: number
    readonly body: Readonly<Record<string, unknown>>
}

export type ChatopsInboundHeaders = {
    readonly slackSignature?: string
    readonly slackTimestamp?: string
    readonly discordSignature?: string
    readonly discordTimestamp?: string
    readonly authorization?: string
}

const TEAMS_JWKS_URL =
    'https://login.microsoftonline.com/common/discovery/v2.0/keys'
const TEAMS_ISSUER = 'https://api.botframework.com'

const oneLine = (value: string): string =>
    value.replace(/\s+/g, ' ').trim().slice(0, 500)

const isRefusal = (error: unknown): boolean => {
    if (typeof error !== 'object' || error === null) return false
    const candidate = error as {
        code?: unknown
        status?: unknown
        name?: unknown
        message?: unknown
    }
    if (candidate.code === 'FORBIDDEN' || candidate.status === 403) {
        return true
    }
    if (
        typeof candidate.name === 'string' &&
        /forbidden|unauthorized/i.test(candidate.name)
    ) {
        return true
    }
    return (
        typeof candidate.message === 'string' &&
        /forbidden|unauthorized|not permitted|passkey|step.?up/i.test(
            candidate.message
        )
    )
}

const errorText = (error: unknown): string => {
    if (error instanceof Error) return oneLine(error.message)
    if (
        typeof error === 'object' &&
        error !== null &&
        'message' in error &&
        typeof (error as { message?: unknown }).message === 'string'
    ) {
        return oneLine((error as { message: string }).message)
    }
    return 'downstream release service refused the command'
}

const toConnectionView = (row: ChatopsConnectionRecord): ChatopsConnection => ({
    id: row.id,
    organizationId: row.organizationId,
    scope: row.scope,
    projectId: row.projectId,
    provider: row.provider,
    name: row.name,
    workspaceId: row.workspaceId,
    appId: row.appId,
    status: row.status,
    capabilities: [...row.capabilities],
    userMappings: Object.fromEntries(
        Object.entries(row.userMappings).map(([externalId, mapping]) => [
            externalId,
            { userId: mapping.userId, role: mapping.role },
        ])
    ),
    isEnabled: row.isEnabled,
    signingSecretConfigured: row.signingSecret !== null,
    botTokenConfigured: row.botToken !== null,
    publicKeyConfigured: row.publicKey !== null,
    lastVerifiedAt: row.lastVerifiedAt?.toISOString() ?? null,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
})

const toInvocationView = (row: ChatopsInvocationRecord): ChatopsInvocation => ({
    id: row.id,
    connectionId: row.connectionId,
    providerEventId: row.providerEventId,
    command: row.command,
    externalUserId: row.externalUserId,
    channelId: row.channelId,
    status: row.status,
    resultSummary: row.resultSummary,
    error: row.error,
    invokedAt: row.invokedAt.toISOString(),
})

/** The credential a provider needs before it can be called `connected`. */
function missingCredential(
    provider: ChatopsProvider,
    row: ChatopsConnectionRecord
): string | null {
    switch (provider) {
        case 'slack':
            return row.signingSecret === null ? 'signing secret' : null
        case 'discord':
            return row.publicKey === null ? 'public key' : null
        case 'teams':
            return row.botToken === null ? 'bot token' : null
    }
}

export type ChatopsServiceShape = {
    readonly handleInbound: (
        provider: ChatopsProvider,
        rawBody: Buffer | undefined,
        headers: ChatopsInboundHeaders
    ) => Effect.Effect<
        ChatopsInboundResult,
        unknown,
        | ChatopsStorePort
        | ChatopsJwksPort
        | ChatopsReleasesPort
        | PlatformAuditRepository
        | ServiceClients
        | PlatformSecret
    >
    readonly listConnections: () => Effect.Effect<
        { items: ChatopsConnection[] },
        unknown,
        ChatopsStorePort | ServiceClients | PlatformSecret
    >
    readonly createConnection: (
        input: ChatopsConnectionCreateInput,
        actorUserId: string
    ) => Effect.Effect<
        ChatopsConnection,
        unknown,
        ChatopsStorePort | ServiceClients | PlatformSecret
    >
    readonly updateConnection: (
        id: string,
        input: ChatopsConnectionPatchInput,
        actorUserId: string
    ) => Effect.Effect<
        ChatopsConnection,
        unknown,
        ChatopsStorePort | ServiceClients | PlatformSecret
    >
    readonly disableConnection: (
        id: string,
        actorUserId: string
    ) => Effect.Effect<
        ChatopsConnection,
        unknown,
        ChatopsStorePort | ServiceClients | PlatformSecret
    >
    readonly listInvocations: (
        connectionId: string | undefined,
        limit: number
    ) => Effect.Effect<
        { items: ChatopsInvocation[] },
        unknown,
        ChatopsStorePort | ServiceClients | PlatformSecret
    >
}

class ChatopsServiceImpl implements ChatopsServiceShape {
    handleInbound(
        provider: ChatopsProvider,
        rawBody: Buffer | undefined,
        headers: ChatopsInboundHeaders
    ): ReturnType<ChatopsServiceShape['handleInbound']> {
        return Effect.gen({ self: this }, function* () {
            if (rawBody === undefined) {
                return {
                    httpStatus: 400,
                    body: {
                        error: 'raw body missing: the edge must preserve the signed bytes',
                    },
                }
            }
            const rawText = rawBody.toString('utf8')
            const event = parseChatopsEvent(provider, rawText)
            const store = yield* ChatopsStorePort

            const connection = yield* store.findByProviderWorkspace(
                provider,
                event.workspaceId,
                currentOrganizationId()
            )
            if (connection === null) {
                return {
                    httpStatus: 404,
                    body: {
                        error: 'not_configured: no connection for this workspace',
                    },
                }
            }

            const command = parseChatopsCommand(event.text)
            const nowSeconds = Math.floor(Date.now() / 1000)

            // Signature verification: the auth of this route.
            let signatureOk: boolean
            switch (provider) {
                case 'slack': {
                    signatureOk =
                        connection.signingSecret !== null &&
                        verifySlackSignature({
                            signingSecret: connection.signingSecret,
                            signatureHeader: headers.slackSignature,
                            timestampHeader: headers.slackTimestamp,
                            rawBody: rawText,
                            nowSeconds,
                        })
                    break
                }
                case 'discord': {
                    signatureOk =
                        connection.publicKey !== null &&
                        verifyDiscordSignature({
                            publicKeyHex: connection.publicKey,
                            signatureHex: headers.discordSignature,
                            timestampHeader: headers.discordTimestamp,
                            rawBody: rawText,
                            nowSeconds,
                        })
                    break
                }
                case 'teams': {
                    if (
                        connection.botToken === null ||
                        connection.appId === null
                    ) {
                        signatureOk = false
                    } else {
                        const jwksPort = yield* ChatopsJwksPort
                        const jwks = yield* jwksPort
                            .fetchJwks(TEAMS_JWKS_URL)
                            .pipe(Effect.catch(() => Effect.succeed(null)))
                        const peek = peekJwtKidAndIssuer(headers.authorization)
                        signatureOk =
                            jwks !== null &&
                            verifyTeamsJwt({
                                authorizationHeader: headers.authorization,
                                jwks,
                                issuer: peek.issuer ?? TEAMS_ISSUER,
                                audience: connection.appId,
                                nowSeconds,
                            }).ok
                    }
                    break
                }
            }

            const finish = (
                status: ChatopsInboundResult['httpStatus'],
                body: Readonly<Record<string, unknown>>
            ): ChatopsInboundResult => ({ httpStatus: status, body })

            const persist = (
                invocationStatus: 'unauthorized' | 'not_configured' | 'refused',
                error: string
            ) =>
                Effect.gen(function* () {
                    const prior = yield* store.findInvocationByEvent(
                        connection.id,
                        event.providerEventId
                    )
                    if (prior !== null) return prior
                    const inserted = yield* store.insertInvocation({
                        connectionId: connection.id,
                        providerEventId: event.providerEventId,
                        command: chatopsCommandWord(command),
                        externalUserId: event.externalUserId,
                        channelId: event.channelId,
                        status: invocationStatus,
                        payload: event.payload,
                    })
                    return yield* store.updateInvocation(inserted.id, {
                        status: invocationStatus,
                        error: oneLine(error),
                    })
                })

            // A connection without its verification credential can never verify:
            // that is the typed `not_configured` refusal, distinct from a forged
            // signature against a configured connection (`unauthorized`).
            const missing = missingCredential(provider, connection)
            if (missing !== null) {
                yield* persist(
                    'not_configured',
                    `connection is missing its ${missing}`
                )
                return finish(404, {
                    error: `not_configured: missing ${missing}`,
                })
            }
            if (!signatureOk) {
                yield* persist('unauthorized', 'signature verification failed')
                return finish(401, { error: 'unauthorized' })
            }
            if (!connection.isEnabled || connection.status === 'disabled') {
                yield* persist('not_configured', 'connection is disabled')
                return finish(403, {
                    error: 'not_configured: connection disabled',
                })
            }

            // Idempotency: a retry answers with the stored result.
            const prior = yield* store.findInvocationByEvent(
                connection.id,
                event.providerEventId
            )
            if (prior !== null) {
                return finish(200, {
                    text: prior.resultSummary ?? prior.status,
                    invocationId: prior.id,
                    status: prior.status,
                    duplicate: true,
                })
            }

            const inserted = yield* store.insertInvocation({
                connectionId: connection.id,
                providerEventId: event.providerEventId,
                command: chatopsCommandWord(command),
                externalUserId: event.externalUserId,
                channelId: event.channelId,
                status: 'received',
                payload: event.payload,
            })

            const settle = (
                patch: ChatopsInvocationPatch,
                httpStatus: number,
                body: Readonly<Record<string, unknown>>
            ) =>
                Effect.gen({ self: this }, function* () {
                    const updated = yield* store.updateInvocation(
                        inserted.id,
                        patch
                    )
                    yield* this.auditInvocation(connection, event, updated)
                    return finish(httpStatus, body)
                })

            const mapping =
                event.externalUserId === null
                    ? undefined
                    : connection.userMappings[event.externalUserId]
            if (mapping === undefined) {
                return yield* settle(
                    {
                        status: 'unauthorized',
                        error: 'external user is not mapped to a platform user',
                    },
                    403,
                    { error: 'unauthorized: user is not mapped' }
                )
            }
            if (command.kind === 'unknown') {
                return yield* settle(
                    {
                        status: 'refused',
                        error: `unknown command: ${oneLine(command.raw)}`,
                    },
                    200,
                    {
                        text: 'Unknown command. Use status, deploy, rollback or approve.',
                    }
                )
            }

            yield* store.updateInvocation(inserted.id, {
                status: 'authorized',
            })

            const releases = yield* ChatopsReleasesPort
            const dispatched = yield* this.dispatch(
                releases,
                command,
                mapping.userId
            )
            if (dispatched.ok) {
                return yield* settle(
                    { status: 'succeeded', resultSummary: dispatched.summary },
                    200,
                    { text: dispatched.summary, invocationId: inserted.id }
                )
            }
            const status = dispatched.refusal ? 'refused' : 'failed'
            return yield* settle({ status, error: dispatched.message }, 200, {
                text: dispatched.message,
                invocationId: inserted.id,
            })
        })
    }

    private dispatch(
        releases: ChatopsReleasesReads,
        command: Exclude<ChatopsCommand, { kind: 'unknown' }>,
        userId: string
    ) {
        return Effect.gen(function* () {
            const outcome = yield* Effect.exit(
                Effect.gen(function* () {
                    switch (command.kind) {
                        case 'status': {
                            const detail = yield* releases.get(
                                command.releaseId,
                                userId
                            )
                            return `Release ${detail.id}: ${detail.status}`
                        }
                        case 'deploy': {
                            const started = yield* releases.trigger({
                                serviceId: command.serviceId,
                                environmentId: command.environmentId,
                                ...(command.ref === null
                                    ? {}
                                    : { branch: command.ref }),
                            })
                            return `Started release ${started.releaseId}: ${started.message}`
                        }
                        case 'rollback': {
                            const done = yield* releases.rollback(
                                command.releaseId,
                                command.targetId,
                                'ChatOps rollback'
                            )
                            return `Rollback started: ${done.message}`
                        }
                        case 'approve': {
                            const decided = yield* releases.approve(
                                command.releaseId,
                                'ChatOps approval'
                            )
                            return `Approval recorded: release ${decided.id} is ${decided.approvalStatus}`
                        }
                    }
                })
            )
            if (outcome._tag === 'Success') {
                return {
                    ok: true as const,
                    summary: oneLine(outcome.value),
                }
            }
            const failure = Cause.squash(outcome.cause)
            return {
                ok: false as const,
                refusal: isRefusal(failure),
                message: errorText(failure),
            }
        })
    }

    private auditInvocation(
        connection: ChatopsConnectionRecord,
        event: { providerEventId: string; externalUserId: string | null },
        invocation: ChatopsInvocationRecord
    ) {
        return Effect.gen(function* () {
            const audit = yield* Effect.serviceOption(PlatformAuditService)
            if (Option.isNone(audit)) return
            yield* audit.value.recordQuietly({
                actorUserId: null,
                actorLabel: `chatops:${connection.provider}:${event.externalUserId ?? 'unknown'}`,
                action: 'chatops.invocation',
                resourceType: 'chatops_invocation',
                resourceId: invocation.id,
                summary: `${connection.provider} command '${invocation.command}' ${invocation.status}`,
                metadata: {
                    method: 'POST',
                    path: `/chatops/webhooks/${connection.provider}`,
                    status: 200,
                },
            })
        })
    }

    listConnections(): ReturnType<ChatopsServiceShape['listConnections']> {
        return Effect.gen(function* () {
            const store = yield* ChatopsStorePort
            const rows = yield* store.listConnections(currentOrganizationId())
            return { items: rows.map(toConnectionView) }
        })
    }

    createConnection(
        input: ChatopsConnectionCreateInput,
        actorUserId: string
    ): ReturnType<ChatopsServiceShape['createConnection']> {
        return Effect.gen(function* () {
            if (input.scope === 'project' && input.projectId === null) {
                return yield* new ChatopsConnectionInvalidError({
                    reason: 'A project-scoped connection must name its project.',
                })
            }
            if (input.scope === 'platform' && input.projectId !== null) {
                return yield* new ChatopsConnectionInvalidError({
                    reason: 'A platform-scoped connection carries no project.',
                })
            }
            const store = yield* ChatopsStorePort
            const hasCredential =
                input.signingSecret !== undefined ||
                input.botToken !== undefined ||
                input.publicKey !== null
            const row = yield* store.createConnection({
                organizationId: currentOrganizationId(),
                scope: input.scope,
                projectId: input.projectId,
                provider: input.provider,
                name: input.name.trim(),
                workspaceId: input.workspaceId.trim(),
                signingSecret: input.signingSecret ?? null,
                botToken: input.botToken ?? null,
                publicKey: input.publicKey,
                appId: input.appId,
                // Credentials present but unverified until a probe proves them.
                status: hasCredential ? 'unauthorized' : 'not_configured',
                capabilities: input.capabilities,
                userMappings: input.userMappings,
                isEnabled: input.isEnabled,
                createdBy: actorUserId,
            })
            return toConnectionView(row)
        })
    }

    updateConnection(
        id: string,
        input: ChatopsConnectionPatchInput,
        _actorUserId: string
    ): ReturnType<ChatopsServiceShape['updateConnection']> {
        return Effect.gen(function* () {
            const store = yield* ChatopsStorePort
            const row = yield* store.updateConnection(
                id,
                currentOrganizationId(),
                {
                    ...(input.name === undefined
                        ? {}
                        : { name: input.name.trim() }),
                    ...(input.workspaceId === undefined
                        ? {}
                        : { workspaceId: input.workspaceId.trim() }),
                    ...(input.appId === undefined
                        ? {}
                        : { appId: input.appId }),
                    ...(input.signingSecret === undefined
                        ? {}
                        : { signingSecret: input.signingSecret }),
                    ...(input.botToken === undefined
                        ? {}
                        : { botToken: input.botToken }),
                    ...(input.publicKey === undefined
                        ? {}
                        : { publicKey: input.publicKey }),
                    ...(input.status === undefined
                        ? {}
                        : { status: input.status }),
                    ...(input.capabilities === undefined
                        ? {}
                        : { capabilities: input.capabilities }),
                    ...(input.userMappings === undefined
                        ? {}
                        : { userMappings: input.userMappings }),
                    ...(input.isEnabled === undefined
                        ? {}
                        : { isEnabled: input.isEnabled }),
                }
            )
            if (row === null) {
                return yield* new ChatopsConnectionNotFoundError({
                    connectionId: id,
                })
            }
            return toConnectionView(row)
        })
    }

    disableConnection(
        id: string,
        _actorUserId: string
    ): ReturnType<ChatopsServiceShape['disableConnection']> {
        return Effect.gen(function* () {
            const store = yield* ChatopsStorePort
            const row = yield* store.updateConnection(
                id,
                currentOrganizationId(),
                { isEnabled: false, status: 'disabled' }
            )
            if (row === null) {
                return yield* new ChatopsConnectionNotFoundError({
                    connectionId: id,
                })
            }
            return toConnectionView(row)
        })
    }

    listInvocations(
        connectionId: string | undefined,
        limit: number
    ): ReturnType<ChatopsServiceShape['listInvocations']> {
        return Effect.gen(function* () {
            const store = yield* ChatopsStorePort
            const rows = yield* store.listInvocations(connectionId, limit)
            return { items: rows.map(toInvocationView) }
        })
    }
}

export class ChatopsService extends Context.Service<
    ChatopsService,
    ChatopsServiceShape
>()('bff/ChatopsService') {
    static readonly live = ChatopsServiceImpl
}

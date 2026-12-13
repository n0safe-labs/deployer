import { Context, Effect } from 'effect'

import type {
    DatabasePort,
    StorageFailure,
} from '@deployer/shared/core/modules/database/storage'

import type {
    ReleaseDecisionResult,
    ReleaseDetail,
    ReleaseStarted,
    ReleaseTriggerInput,
    ReleaseTriggerResult,
} from '@deployer/bff-contracts/modules/releases'

import type { Jwks } from '../workload-identity/jwt'

import type {
    ChatopsConnectionStatus,
    ChatopsInvocationStatus,
    ChatopsProvider,
    ChatopsScope,
} from '@deployer/bff-contracts/modules/chatops'

export type ChatopsUserMappingRecord = {
    readonly userId: string
    readonly role: string
}

/**
 * One connection row as the service reads it. The secret fields are present
 * here (decrypted by the `encryptedText` codec) because signature verification
 * needs them; they never cross into a contract answer.
 */
export type ChatopsConnectionRecord = {
    readonly id: string
    readonly organizationId: string
    readonly scope: ChatopsScope
    readonly projectId: string | null
    readonly provider: ChatopsProvider
    readonly name: string
    readonly workspaceId: string
    readonly signingSecret: string | null
    readonly botToken: string | null
    readonly publicKey: string | null
    readonly appId: string | null
    readonly status: ChatopsConnectionStatus
    readonly capabilities: readonly string[]
    readonly userMappings: Readonly<Record<string, ChatopsUserMappingRecord>>
    readonly isEnabled: boolean
    readonly lastVerifiedAt: Date | null
    readonly createdAt: Date
    readonly updatedAt: Date
}

export type ChatopsInvocationRecord = {
    readonly id: string
    readonly connectionId: string
    readonly providerEventId: string
    readonly command: string
    readonly externalUserId: string | null
    readonly channelId: string | null
    readonly status: ChatopsInvocationStatus
    readonly resultSummary: string | null
    readonly error: string | null
    readonly invokedAt: Date
}

export type NewChatopsConnection = {
    readonly organizationId: string
    readonly scope: ChatopsScope
    readonly projectId: string | null
    readonly provider: ChatopsProvider
    readonly name: string
    readonly workspaceId: string
    readonly signingSecret: string | null
    readonly botToken: string | null
    readonly publicKey: string | null
    readonly appId: string | null
    readonly status: ChatopsConnectionStatus
    readonly capabilities: readonly string[]
    readonly userMappings: Readonly<Record<string, ChatopsUserMappingRecord>>
    readonly isEnabled: boolean
    readonly createdBy: string | null
}

export type ChatopsConnectionPatch = {
    readonly name?: string
    readonly workspaceId?: string
    readonly appId?: string | null
    readonly signingSecret?: string | null
    readonly botToken?: string | null
    readonly publicKey?: string | null
    readonly status?: ChatopsConnectionStatus
    readonly capabilities?: readonly string[]
    readonly userMappings?: Readonly<Record<string, ChatopsUserMappingRecord>>
    readonly isEnabled?: boolean
}

export type NewChatopsInvocation = {
    readonly connectionId: string
    readonly providerEventId: string
    readonly command: string
    readonly externalUserId: string | null
    readonly channelId: string | null
    readonly status: ChatopsInvocationStatus
    readonly payload: Readonly<Record<string, unknown>> | null
}

export type ChatopsInvocationPatch = {
    readonly status?: ChatopsInvocationStatus
    readonly resultSummary?: string | null
    readonly error?: string | null
}

export type ChatopsStoreReads = {
    readonly listConnections: (
        organizationId: string
    ) => Effect.Effect<
        readonly ChatopsConnectionRecord[],
        StorageFailure,
        DatabasePort
    >
    readonly findConnectionById: (
        id: string,
        organizationId: string
    ) => Effect.Effect<
        ChatopsConnectionRecord | null,
        StorageFailure,
        DatabasePort
    >
    /**
     * The webhook lookup: provider + workspace, preferring the request's tenant
     * then any enabled row — a signature from another tenant's workspace must
     * still verify against ITS connection, never a same-named neighbour's.
     */
    readonly findByProviderWorkspace: (
        provider: ChatopsProvider,
        workspaceId: string,
        preferredOrganizationId: string
    ) => Effect.Effect<
        ChatopsConnectionRecord | null,
        StorageFailure,
        DatabasePort
    >
    readonly createConnection: (
        input: NewChatopsConnection
    ) => Effect.Effect<ChatopsConnectionRecord, StorageFailure, DatabasePort>
    readonly updateConnection: (
        id: string,
        organizationId: string,
        patch: ChatopsConnectionPatch
    ) => Effect.Effect<
        ChatopsConnectionRecord | null,
        StorageFailure,
        DatabasePort
    >
    readonly insertInvocation: (
        input: NewChatopsInvocation
    ) => Effect.Effect<ChatopsInvocationRecord, StorageFailure, DatabasePort>
    readonly findInvocationByEvent: (
        connectionId: string,
        providerEventId: string
    ) => Effect.Effect<
        ChatopsInvocationRecord | null,
        StorageFailure,
        DatabasePort
    >
    readonly updateInvocation: (
        id: string,
        patch: ChatopsInvocationPatch
    ) => Effect.Effect<ChatopsInvocationRecord, StorageFailure, DatabasePort>
    readonly listInvocations: (
        connectionId: string | undefined,
        limit: number
    ) => Effect.Effect<
        readonly ChatopsInvocationRecord[],
        StorageFailure,
        DatabasePort
    >
}

export class ChatopsStorePort extends Context.Service<
    ChatopsStorePort,
    ChatopsStoreReads
>()('bff/ChatopsStorePort') {}

/**
 * The BFF releases service, narrowed to the four verbs ChatOps may ask for.
 *
 * ── WHY THE PORT IS THE RELEASES SERVICE ITSELF ──────────────────────────────
 * Trigger/rollback/approve/get already encode the runtime's role, approval and
 * state rules, and the caller's credentials travel with the Effect context.
 * ChatOps adds identity (external user → mapped user) and auditing, and nothing
 * else: no system actor, no direct runtime call, no approval decided here. A
 * downstream refusal therefore stays a refusal (see the service's mapping).
 */
export type ChatopsReleasesReads = {
    readonly trigger: (
        input: ReleaseTriggerInput
    ) => Effect.Effect<ReleaseTriggerResult, unknown, never>
    readonly rollback: (
        id: string,
        targetId: string,
        reason: string | undefined
    ) => Effect.Effect<ReleaseStarted, unknown, never>
    readonly approve: (
        id: string,
        comment: string | undefined
    ) => Effect.Effect<ReleaseDecisionResult, unknown, never>
    readonly get: (
        id: string,
        userId: string
    ) => Effect.Effect<ReleaseDetail, unknown, never>
}

export class ChatopsReleasesPort extends Context.Service<
    ChatopsReleasesPort,
    ChatopsReleasesReads
>()('bff/ChatopsReleasesPort') {}

/**
 * Fetch a JWKS document. Injectable because discovery is a network call the
 * specs must never make; the live implementation caches per URL with a TTL.
 */
export type ChatopsJwksFetcher = {
    readonly fetchJwks: (jwksUrl: string) => Effect.Effect<Jwks, unknown>
}

export class ChatopsJwksPort extends Context.Service<
    ChatopsJwksPort,
    ChatopsJwksFetcher
>()('bff/ChatopsJwksPort') {}

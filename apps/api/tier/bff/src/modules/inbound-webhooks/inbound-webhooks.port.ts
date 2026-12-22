import { Context, Effect } from 'effect'

import type {
    InboundWebhookAuthMode,
    InboundWebhookEventStatus,
} from '@deployer/bff-contracts/modules/webhooks/inbound-webhooks'
import type {
    DatabasePort,
    StorageFailure,
} from '@deployer/shared/core/modules/database/storage'

/** Metadata-only endpoint row; secret columns are never selected for admin reads. */
export type InboundWebhookEndpointViewRecord = {
    readonly id: string
    readonly organizationId: string
    readonly projectId: string | null
    readonly name: string
    readonly enabled: boolean
    readonly authMode: InboundWebhookAuthMode
    readonly eventTypes: readonly string[]
    readonly maxPayloadBytes: number
    readonly rateLimitPerMinute: number
    readonly runbookId: string | null
    readonly runbookTriggerConfig: Readonly<Record<string, unknown>>
    readonly secretRotatedAt: Date | null
    readonly previousSecretExpiresAt: Date | null
    readonly rowVersion: number
    readonly createdBy: string | null
    readonly updatedBy: string | null
    readonly createdAt: Date
    readonly updatedAt: Date
}

/** Internal verifier/rotation row: sealed codec returns plaintext in-process only. */
export type InboundWebhookEndpointAuthRecord =
    InboundWebhookEndpointViewRecord & {
        readonly secret: string
        readonly previousSecret: string | null
    }

export type InboundWebhookEventRecord = {
    readonly id: string
    readonly endpointId: string
    readonly organizationId: string
    readonly eventType: string
    readonly idempotencyKey: string | null
    readonly payload: Readonly<Record<string, unknown>>
    readonly payloadBytes: number
    readonly status: InboundWebhookEventStatus
    readonly matchedRunbookId: string | null
    readonly runbookRunId: string | null
    readonly error: string | null
    readonly sourceIp: string | null
    readonly attempts: number
    readonly nextAttemptAt: Date | null
    readonly lockedUntil: Date | null
    readonly receivedAt: Date
    readonly processedAt: Date | null
}

export type InboundWebhookEndpointInsert = {
    readonly organizationId: string
    readonly projectId: string | null
    readonly name: string
    readonly enabled: boolean
    readonly authMode: InboundWebhookAuthMode
    readonly secret: string
    readonly eventTypes: readonly string[]
    readonly maxPayloadBytes: number
    readonly rateLimitPerMinute: number
    readonly runbookId: string | null
    readonly runbookTriggerConfig: Readonly<Record<string, unknown>>
    readonly createdBy: string | null
}

export type InboundWebhookEndpointPatch = {
    readonly name?: string
    readonly projectId?: string | null
    readonly enabled?: boolean
    readonly authMode?: InboundWebhookAuthMode
    readonly eventTypes?: readonly string[]
    readonly maxPayloadBytes?: number
    readonly rateLimitPerMinute?: number
    readonly runbookId?: string | null
    readonly runbookTriggerConfig?: Readonly<Record<string, unknown>>
    readonly updatedBy: string | null
}

export type InboundWebhookSecretRotationPatch = {
    readonly secret: string
    readonly previousSecret: string | null
    readonly previousSecretExpiresAt: Date | null
    readonly secretRotatedAt: Date
    readonly updatedBy: string | null
}

export type InboundWebhookEventInsert = {
    readonly endpointId: string
    readonly organizationId: string
    readonly eventType: string
    readonly idempotencyKey: string | null
    readonly payload: Readonly<Record<string, unknown>>
    readonly payloadBytes: number
    readonly status: InboundWebhookEventStatus
    readonly matchedRunbookId?: string | null
    readonly runbookRunId?: string | null
    readonly error?: string | null
    readonly sourceIp?: string | null
    readonly attempts?: number
    readonly nextAttemptAt?: Date | null
    readonly lockedUntil?: Date | null
    readonly receivedAt: Date
    readonly processedAt?: Date | null
}

export type InboundWebhookEventSettlePatch = {
    readonly status: InboundWebhookEventStatus
    readonly matchedRunbookId?: string | null
    readonly runbookRunId?: string | null
    readonly error?: string | null
    readonly processedAt: Date | null
    readonly nextAttemptAt?: Date | null
    readonly lockedUntil?: Date | null
}

export type InboundWebhookEventListInput = {
    readonly endpointId?: string
    readonly status?: InboundWebhookEventStatus
    readonly limit: number
}

type RepoEffect<A> = Effect.Effect<A, StorageFailure, DatabasePort>

export type InboundWebhookRepositoryShape = {
    readonly listEndpoints: (
        organizationId: string
    ) => RepoEffect<InboundWebhookEndpointViewRecord[]>
    readonly findEndpointById: (
        id: string,
        organizationId: string
    ) => RepoEffect<InboundWebhookEndpointViewRecord | null>
    readonly findEndpointWithSecrets: (
        id: string,
        organizationId: string
    ) => RepoEffect<InboundWebhookEndpointAuthRecord | null>
    readonly findEndpointForInbound: (
        id: string
    ) => RepoEffect<InboundWebhookEndpointAuthRecord | null>
    readonly findEndpointInternal: (
        id: string
    ) => RepoEffect<InboundWebhookEndpointViewRecord | null>
    readonly insertEndpoint: (
        input: InboundWebhookEndpointInsert
    ) => RepoEffect<InboundWebhookEndpointViewRecord>
    readonly updateEndpoint: (
        id: string,
        organizationId: string,
        expectedRowVersion: number,
        patch: InboundWebhookEndpointPatch
    ) => RepoEffect<InboundWebhookEndpointViewRecord | null>
    readonly rotateEndpointSecret: (
        id: string,
        organizationId: string,
        expectedRowVersion: number,
        patch: InboundWebhookSecretRotationPatch
    ) => RepoEffect<InboundWebhookEndpointViewRecord | null>
    readonly removeEndpoint: (
        id: string,
        organizationId: string
    ) => RepoEffect<boolean>
    readonly findEventByIdempotencyKey: (
        endpointId: string,
        idempotencyKey: string
    ) => RepoEffect<InboundWebhookEventRecord | null>
    readonly insertEvent: (input: InboundWebhookEventInsert) => RepoEffect<{
        readonly event: InboundWebhookEventRecord
        readonly inserted: boolean
    }>
    readonly countEventsSince: (
        endpointId: string,
        since: Date
    ) => RepoEffect<number>
    readonly listReceivedEventsDue: (
        now: Date,
        limit: number
    ) => RepoEffect<InboundWebhookEventRecord[]>
    readonly claimReceivedEvent: (
        id: string,
        now: Date,
        leaseUntil: Date
    ) => RepoEffect<InboundWebhookEventRecord | null>
    readonly settleEvent: (
        id: string,
        patch: InboundWebhookEventSettlePatch
    ) => RepoEffect<InboundWebhookEventRecord | null>
    readonly listEvents: (
        organizationId: string,
        input: InboundWebhookEventListInput
    ) => RepoEffect<InboundWebhookEventRecord[]>
    readonly findEventById: (
        id: string,
        organizationId: string
    ) => RepoEffect<InboundWebhookEventRecord | null>
    readonly findEventByIdAny: (
        id: string
    ) => RepoEffect<InboundWebhookEventRecord | null>
}

export class InboundWebhookRepository extends Context.Service<
    InboundWebhookRepository,
    InboundWebhookRepositoryShape
>()('bff/InboundWebhookRepository') {}

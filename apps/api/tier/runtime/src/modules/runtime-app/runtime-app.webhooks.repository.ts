import { Context } from 'effect'
import {
    and,
    asc,
    desc,
    eq,
    gt,
    inArray,
    isNull,
    lt,
    lte,
    or,
    sql,
} from 'drizzle-orm'

import type { WorkloadAssertionClaims } from '@deployer/runtime-app-contracts'
import { runtimeAppAuditEvents } from '@deployer/schema/global/runtime/runtime-app-audit'
import {
    runtimeAppEvents,
    type RuntimeAppEventRow,
} from '@deployer/schema/global/runtime/runtime-app-events'
import {
    runtimeAppWebhookDeliveries,
    runtimeAppWebhookEndpoints,
    runtimeAppWebhookInboundDeliveries,
    runtimeAppWebhookSubscriptions,
    type RuntimeAppWebhookDeliveryRow,
    type RuntimeAppWebhookEndpointRow,
    type RuntimeAppWebhookInboundDeliveryRow,
    type RuntimeAppWebhookSubscriptionRow,
} from '@deployer/schema/global/runtime/runtime-app-h04-webhooks'
import type { GlobalDatabaseServiceShape } from '@deployer/shared/core/modules/database/services/global-database.service'

import type { RuntimeAppAuditOutcome } from './runtime-app.g04.rules'
import type {
    RuntimeAppWebhookInboundDeliveryStatus,
    RuntimeAppWebhookOutboundDeliveryStatus,
} from './runtime-app.webhooks.rules'
import type { WebhookDeliveryCursor } from './runtime-app.webhooks.rules'

// ─── records (mirror persisted rows, Dates kept; secret is abstracted) ───────

type WebhookEndpointBase = {
    readonly id: string
    readonly organizationId: string
    readonly projectId: string | null
    readonly environmentId: string | null
    readonly environment: string | null
    readonly serviceId: string
    readonly deploymentId: string
    readonly workloadId: string
    readonly name: string
    readonly enabled: boolean
    readonly tokenHash: string
    readonly secretRotatedAt: Date | null
    readonly eventFilters: string[]
    readonly maxBodyBytes: number
    readonly rateLimitPerMinute: number
    readonly forwardTimeoutMs: number
    readonly createdBy: string | null
    readonly createdAt: Date
    readonly updatedAt: Date
}

export type RuntimeAppWebhookEndpointRecord = WebhookEndpointBase & {
    readonly secret: string
}

export type RuntimeAppWebhookEndpointView = WebhookEndpointBase

export type RuntimeAppWebhookEndpointPatch = {
    readonly name?: string
    readonly enabled?: boolean
    readonly tokenHash?: string
    readonly secret?: string
    readonly secretRotatedAt?: Date | null
    readonly eventFilters?: string[]
    readonly maxBodyBytes?: number
    readonly rateLimitPerMinute?: number
    readonly forwardTimeoutMs?: number
    readonly updatedAt?: Date
}

export type RuntimeAppWebhookInboundDeliveryRecord = {
    readonly id: string
    readonly endpointId: string
    readonly organizationId: string
    readonly projectId: string | null
    readonly environmentId: string | null
    readonly environment: string | null
    readonly serviceId: string
    readonly deploymentId: string
    readonly workloadId: string
    readonly eventType: string | null
    readonly idempotencyKey: string | null
    readonly bodySha256: string
    readonly bodySizeBytes: number
    readonly signatureVerified: boolean
    readonly status: RuntimeAppWebhookInboundDeliveryStatus
    readonly httpStatus: number | null
    readonly forwardStatusCode: number | null
    readonly attempts: number
    readonly durationMs: number | null
    readonly lastError: string | null
    readonly refusalCode: string | null
    readonly dependency: string | null
    readonly manualPath: string | null
    readonly metadata: Record<string, unknown>
    readonly receivedAt: Date
    readonly completedAt: Date | null
    readonly createdAt: Date
    readonly updatedAt: Date
}

export type RuntimeAppWebhookInboundDeliveryInsert =
    RuntimeAppWebhookInboundDeliveryRecord

export type RuntimeAppWebhookInboundDeliveryPatch = {
    readonly status?: RuntimeAppWebhookInboundDeliveryStatus
    readonly httpStatus?: number | null
    readonly forwardStatusCode?: number | null
    readonly attempts?: number
    readonly durationMs?: number | null
    readonly lastError?: string | null
    readonly refusalCode?: string | null
    readonly dependency?: string | null
    readonly manualPath?: string | null
    readonly metadata?: Record<string, unknown>
    readonly completedAt?: Date | null
    readonly updatedAt?: Date
}

type WebhookSubscriptionBase = {
    readonly id: string
    readonly organizationId: string
    readonly projectId: string | null
    readonly environmentId: string | null
    readonly environment: string | null
    readonly serviceId: string
    readonly deploymentId: string
    readonly workloadId: string
    readonly name: string
    readonly url: string
    readonly secretRotatedAt: Date | null
    readonly eventFilters: string[]
    readonly enabled: boolean
    readonly timeoutMs: number
    readonly maxAttempts: number
    readonly backoffBaseMs: number
    readonly backoffMaxMs: number
    readonly lastEventSequence: number
    readonly createdBy: string | null
    readonly createdAt: Date
    readonly updatedAt: Date
}

export type RuntimeAppWebhookSubscriptionRecord = WebhookSubscriptionBase & {
    readonly secret: string
}

export type RuntimeAppWebhookSubscriptionView = WebhookSubscriptionBase

export type RuntimeAppWebhookDeliveryRecord = {
    readonly id: string
    readonly subscriptionId: string
    readonly organizationId: string
    readonly projectId: string | null
    readonly environmentId: string | null
    readonly environment: string | null
    readonly serviceId: string
    readonly deploymentId: string
    readonly workloadId: string
    readonly eventId: string
    readonly eventType: string
    readonly payload: Record<string, unknown>
    readonly status: RuntimeAppWebhookOutboundDeliveryStatus
    readonly attempts: number
    readonly maxAttempts: number
    readonly nextAttemptAt: Date
    readonly leaseOwner: string | null
    readonly leaseExpiresAt: Date | null
    readonly lastStatusCode: number | null
    readonly lastError: string | null
    readonly refusalCode: string | null
    readonly dependency: string | null
    readonly manualPath: string | null
    readonly deliveredAt: Date | null
    readonly completedAt: Date | null
    readonly createdAt: Date
    readonly updatedAt: Date
}

export type RuntimeAppWebhookDeliveryInsert = RuntimeAppWebhookDeliveryRecord

export type RuntimeAppWebhookDeliveryPatch = {
    readonly status?: RuntimeAppWebhookOutboundDeliveryStatus
    readonly attempts?: number
    readonly nextAttemptAt?: Date
    readonly leaseOwner?: string | null
    readonly leaseExpiresAt?: Date | null
    readonly lastStatusCode?: number | null
    readonly lastError?: string | null
    readonly refusalCode?: string | null
    readonly dependency?: string | null
    readonly manualPath?: string | null
    readonly deliveredAt?: Date | null
    readonly completedAt?: Date | null
    readonly updatedAt?: Date
}

export type RuntimeAppWebhookEventCandidate = {
    readonly sequence: number
    readonly eventId: string
    readonly type: string
    readonly payload: Record<string, unknown>
    readonly publishedAt: Date
}

export type RuntimeAppWebhookAuditEvent = {
    readonly claims: Pick<
        WorkloadAssertionClaims,
        | 'organizationId'
        | 'projectId'
        | 'environmentId'
        | 'environment'
        | 'serviceId'
        | 'deploymentId'
        | 'sub'
        | 'requestId'
        | 'traceparent'
    >
    readonly action: string
    readonly resourceType: string
    readonly resourceId?: string | null
    readonly outcome: RuntimeAppAuditOutcome
    readonly reason?: string | null
    readonly metadata?: Record<string, unknown> | null
    readonly createdAt?: Date
}

export type RuntimeAppWebhookRepositoryScope = Pick<
    WorkloadAssertionClaims,
    'organizationId' | 'serviceId' | 'deploymentId' | 'sub'
>

export type RuntimeAppWebhookInboundDeliveryFilter = {
    readonly cursor?: WebhookDeliveryCursor | null
    readonly limit: number
    readonly endpointId?: string | null
    readonly status?: RuntimeAppWebhookInboundDeliveryStatus | null
}

export type RuntimeAppWebhookOutboundDeliveryFilter = {
    readonly cursor?: WebhookDeliveryCursor | null
    readonly limit: number
    readonly subscriptionId?: string | null
    readonly status?: RuntimeAppWebhookOutboundDeliveryStatus | null
}

export type RuntimeAppWebhookClaimInput = {
    readonly now: Date
    readonly leaseMs: number
    readonly limit: number
    readonly workerId: string
}

export type RuntimeAppWebhooksRepositoryShape = {
    readonly listEndpoints: (
        claims: WorkloadAssertionClaims
    ) => Promise<RuntimeAppWebhookEndpointView[]>
    readonly findEndpoint: (
        claims: WorkloadAssertionClaims,
        endpointId: string
    ) => Promise<RuntimeAppWebhookEndpointView | null>
    readonly findEndpointByTokenHash: (
        tokenHash: string
    ) => Promise<RuntimeAppWebhookEndpointRecord | null>
    readonly insertEndpoint: (
        row: RuntimeAppWebhookEndpointRecord
    ) => Promise<RuntimeAppWebhookEndpointView>
    readonly updateEndpoint: (
        claims: WorkloadAssertionClaims,
        endpointId: string,
        patch: RuntimeAppWebhookEndpointPatch
    ) => Promise<RuntimeAppWebhookEndpointView | null>
    readonly deleteEndpoint: (
        claims: WorkloadAssertionClaims,
        endpointId: string,
        now: Date
    ) => Promise<RuntimeAppWebhookEndpointView | null>
    readonly countActiveEndpoints: (
        claims: WorkloadAssertionClaims
    ) => Promise<number>
    readonly countCreatesSince: (
        claims: WorkloadAssertionClaims,
        since: Date
    ) => Promise<number>

    readonly insertInboundDelivery: (
        row: RuntimeAppWebhookInboundDeliveryInsert
    ) => Promise<RuntimeAppWebhookInboundDeliveryRecord>
    readonly findInboundByIdempotency: (
        endpointId: string,
        idempotencyKey: string
    ) => Promise<RuntimeAppWebhookInboundDeliveryRecord | null>
    readonly updateInboundDelivery: (
        deliveryId: string,
        patch: RuntimeAppWebhookInboundDeliveryPatch
    ) => Promise<RuntimeAppWebhookInboundDeliveryRecord | null>
    readonly listInboundDeliveries: (
        claims: WorkloadAssertionClaims,
        filter: RuntimeAppWebhookInboundDeliveryFilter
    ) => Promise<RuntimeAppWebhookInboundDeliveryRecord[]>
    readonly countReceivedSince: (
        endpointId: string,
        since: Date
    ) => Promise<number>

    readonly listSubscriptions: (
        claims: WorkloadAssertionClaims
    ) => Promise<RuntimeAppWebhookSubscriptionView[]>
    readonly listActiveSubscriptions: (
        limit?: number
    ) => Promise<RuntimeAppWebhookSubscriptionView[]>
    readonly findSubscription: (
        claims: WorkloadAssertionClaims,
        subscriptionId: string
    ) => Promise<RuntimeAppWebhookSubscriptionView | null>
    readonly findSubscriptionForDelivery: (
        subscriptionId: string
    ) => Promise<RuntimeAppWebhookSubscriptionRecord | null>
    readonly insertSubscription: (
        row: RuntimeAppWebhookSubscriptionRecord
    ) => Promise<RuntimeAppWebhookSubscriptionView>
    readonly deleteSubscription: (
        claims: WorkloadAssertionClaims,
        subscriptionId: string
    ) => Promise<RuntimeAppWebhookSubscriptionView | null>
    readonly countSubscriptions: (
        claims: WorkloadAssertionClaims
    ) => Promise<number>
    readonly countSubscriptionCreatesSince: (
        claims: WorkloadAssertionClaims,
        since: Date
    ) => Promise<number>

    readonly listEventsAfterCursor: (
        scope: RuntimeAppWebhookRepositoryScope,
        afterSequence: number,
        limit: number
    ) => Promise<RuntimeAppWebhookEventCandidate[]>
    readonly updateSubscriptionCursor: (
        subscriptionId: string,
        lastEventSequence: number
    ) => Promise<void>
    readonly enqueueDeliveries: (
        rows: readonly RuntimeAppWebhookDeliveryInsert[]
    ) => Promise<RuntimeAppWebhookDeliveryRecord[]>
    readonly claimDueDeliveries: (
        input: RuntimeAppWebhookClaimInput
    ) => Promise<RuntimeAppWebhookDeliveryRecord[]>
    readonly recoverExpiredLeases: (
        now: Date,
        limit?: number
    ) => Promise<RuntimeAppWebhookDeliveryRecord[]>
    readonly completeDelivery: (
        deliveryId: string,
        leaseOwner: string,
        patch: RuntimeAppWebhookDeliveryPatch
    ) => Promise<RuntimeAppWebhookDeliveryRecord | null>
    readonly listOutboundDeliveries: (
        claims: WorkloadAssertionClaims,
        filter: RuntimeAppWebhookOutboundDeliveryFilter
    ) => Promise<RuntimeAppWebhookDeliveryRecord[]>
    readonly findOutboundDelivery: (
        claims: WorkloadAssertionClaims,
        deliveryId: string
    ) => Promise<RuntimeAppWebhookDeliveryRecord | null>

    readonly recordAudit: (event: RuntimeAppWebhookAuditEvent) => Promise<void>
}

// ─── row mappers ────────────────────────────────────────────────────────────

function mapEndpointBase(
    row: Omit<RuntimeAppWebhookEndpointRow, 'secretSealed'>
): RuntimeAppWebhookEndpointView {
    return {
        id: row.id,
        organizationId: row.organizationId,
        projectId: row.projectId,
        environmentId: row.environmentId,
        environment: row.environment,
        serviceId: row.serviceId,
        deploymentId: row.deploymentId,
        workloadId: row.workloadId,
        name: row.name,
        enabled: row.enabled,
        tokenHash: row.tokenHash,
        secretRotatedAt: row.secretRotatedAt,
        eventFilters: Array.isArray(row.eventFilters)
            ? [...row.eventFilters]
            : ['*'],
        maxBodyBytes: row.maxBodyBytes,
        rateLimitPerMinute: row.rateLimitPerMinute,
        forwardTimeoutMs: row.forwardTimeoutMs,
        createdBy: row.createdBy,
        createdAt: row.createdAt,
        updatedAt: row.updatedAt,
    }
}

function mapEndpointRecord(
    row: RuntimeAppWebhookEndpointRow
): RuntimeAppWebhookEndpointRecord {
    return { ...mapEndpointBase(row), secret: row.secretSealed }
}

function mapSubscriptionBase(
    row: Omit<RuntimeAppWebhookSubscriptionRow, 'secretSealed'>
): RuntimeAppWebhookSubscriptionView {
    return {
        id: row.id,
        organizationId: row.organizationId,
        projectId: row.projectId,
        environmentId: row.environmentId,
        environment: row.environment,
        serviceId: row.serviceId,
        deploymentId: row.deploymentId,
        workloadId: row.workloadId,
        name: row.name,
        url: row.url,
        secretRotatedAt: row.secretRotatedAt,
        eventFilters: Array.isArray(row.eventFilters)
            ? [...row.eventFilters]
            : ['*'],
        enabled: row.enabled,
        timeoutMs: row.timeoutMs,
        maxAttempts: row.maxAttempts,
        backoffBaseMs: row.backoffBaseMs,
        backoffMaxMs: row.backoffMaxMs,
        lastEventSequence: row.lastEventSequence,
        createdBy: row.createdBy,
        createdAt: row.createdAt,
        updatedAt: row.updatedAt,
    }
}

function mapSubscriptionRecord(
    row: RuntimeAppWebhookSubscriptionRow
): RuntimeAppWebhookSubscriptionRecord {
    return { ...mapSubscriptionBase(row), secret: row.secretSealed }
}

function mapInboundDeliveryRow(
    row: RuntimeAppWebhookInboundDeliveryRow
): RuntimeAppWebhookInboundDeliveryRecord {
    return {
        id: row.id,
        endpointId: row.endpointId,
        organizationId: row.organizationId,
        projectId: row.projectId,
        environmentId: row.environmentId,
        environment: row.environment,
        serviceId: row.serviceId,
        deploymentId: row.deploymentId,
        workloadId: row.workloadId,
        eventType: row.eventType,
        idempotencyKey: row.idempotencyKey,
        bodySha256: row.bodySha256,
        bodySizeBytes: row.bodySizeBytes,
        signatureVerified: row.signatureVerified,
        status: row.status,
        httpStatus: row.httpStatus,
        forwardStatusCode: row.forwardStatusCode,
        attempts: row.attempts,
        durationMs: row.durationMs,
        lastError: row.lastError,
        refusalCode: row.refusalCode,
        dependency: row.dependency,
        manualPath: row.manualPath,
        metadata: row.metadata ?? {},
        receivedAt: row.receivedAt,
        completedAt: row.completedAt,
        createdAt: row.createdAt,
        updatedAt: row.updatedAt,
    }
}

function mapDeliveryRow(
    row: RuntimeAppWebhookDeliveryRow
): RuntimeAppWebhookDeliveryRecord {
    return {
        id: row.id,
        subscriptionId: row.subscriptionId,
        organizationId: row.organizationId,
        projectId: row.projectId,
        environmentId: row.environmentId,
        environment: row.environment,
        serviceId: row.serviceId,
        deploymentId: row.deploymentId,
        workloadId: row.workloadId,
        eventId: row.eventId,
        eventType: row.eventType,
        payload: row.payload ?? {},
        status: row.status,
        attempts: row.attempts,
        maxAttempts: row.maxAttempts,
        nextAttemptAt: row.nextAttemptAt,
        leaseOwner: row.leaseOwner,
        leaseExpiresAt: row.leaseExpiresAt,
        lastStatusCode: row.lastStatusCode,
        lastError: row.lastError,
        refusalCode: row.refusalCode,
        dependency: row.dependency,
        manualPath: row.manualPath,
        deliveredAt: row.deliveredAt,
        completedAt: row.completedAt,
        createdAt: row.createdAt,
        updatedAt: row.updatedAt,
    }
}

function mapEventCandidate(
    row: RuntimeAppEventRow
): RuntimeAppWebhookEventCandidate {
    const payload = row.payload
    return {
        sequence: Number(row.sequence),
        eventId: row.eventId,
        type: row.type,
        payload:
            typeof payload === 'object' &&
            payload !== null &&
            !Array.isArray(payload)
                ? (payload as Record<string, unknown>)
                : {},
        publishedAt: row.publishedAt,
    }
}

const ENDPOINT_INSERT_COLUMNS = {
    id: runtimeAppWebhookEndpoints.id,
    organizationId: runtimeAppWebhookEndpoints.organizationId,
    projectId: runtimeAppWebhookEndpoints.projectId,
    environmentId: runtimeAppWebhookEndpoints.environmentId,
    environment: runtimeAppWebhookEndpoints.environment,
    serviceId: runtimeAppWebhookEndpoints.serviceId,
    deploymentId: runtimeAppWebhookEndpoints.deploymentId,
    workloadId: runtimeAppWebhookEndpoints.workloadId,
    name: runtimeAppWebhookEndpoints.name,
    enabled: runtimeAppWebhookEndpoints.enabled,
    tokenHash: runtimeAppWebhookEndpoints.tokenHash,
    secretSealed: runtimeAppWebhookEndpoints.secretSealed,
    secretRotatedAt: runtimeAppWebhookEndpoints.secretRotatedAt,
    eventFilters: runtimeAppWebhookEndpoints.eventFilters,
    maxBodyBytes: runtimeAppWebhookEndpoints.maxBodyBytes,
    rateLimitPerMinute: runtimeAppWebhookEndpoints.rateLimitPerMinute,
    forwardTimeoutMs: runtimeAppWebhookEndpoints.forwardTimeoutMs,
    createdBy: runtimeAppWebhookEndpoints.createdBy,
    createdAt: runtimeAppWebhookEndpoints.createdAt,
    updatedAt: runtimeAppWebhookEndpoints.updatedAt,
}

const ENDPOINT_VIEW_COLUMNS = {
    id: runtimeAppWebhookEndpoints.id,
    organizationId: runtimeAppWebhookEndpoints.organizationId,
    projectId: runtimeAppWebhookEndpoints.projectId,
    environmentId: runtimeAppWebhookEndpoints.environmentId,
    environment: runtimeAppWebhookEndpoints.environment,
    serviceId: runtimeAppWebhookEndpoints.serviceId,
    deploymentId: runtimeAppWebhookEndpoints.deploymentId,
    workloadId: runtimeAppWebhookEndpoints.workloadId,
    name: runtimeAppWebhookEndpoints.name,
    enabled: runtimeAppWebhookEndpoints.enabled,
    tokenHash: runtimeAppWebhookEndpoints.tokenHash,
    secretRotatedAt: runtimeAppWebhookEndpoints.secretRotatedAt,
    eventFilters: runtimeAppWebhookEndpoints.eventFilters,
    maxBodyBytes: runtimeAppWebhookEndpoints.maxBodyBytes,
    rateLimitPerMinute: runtimeAppWebhookEndpoints.rateLimitPerMinute,
    forwardTimeoutMs: runtimeAppWebhookEndpoints.forwardTimeoutMs,
    createdBy: runtimeAppWebhookEndpoints.createdBy,
    createdAt: runtimeAppWebhookEndpoints.createdAt,
    updatedAt: runtimeAppWebhookEndpoints.updatedAt,
}

const SUBSCRIPTION_VIEW_COLUMNS = {
    id: runtimeAppWebhookSubscriptions.id,
    organizationId: runtimeAppWebhookSubscriptions.organizationId,
    projectId: runtimeAppWebhookSubscriptions.projectId,
    environmentId: runtimeAppWebhookSubscriptions.environmentId,
    environment: runtimeAppWebhookSubscriptions.environment,
    serviceId: runtimeAppWebhookSubscriptions.serviceId,
    deploymentId: runtimeAppWebhookSubscriptions.deploymentId,
    workloadId: runtimeAppWebhookSubscriptions.workloadId,
    name: runtimeAppWebhookSubscriptions.name,
    url: runtimeAppWebhookSubscriptions.url,
    secretRotatedAt: runtimeAppWebhookSubscriptions.secretRotatedAt,
    eventFilters: runtimeAppWebhookSubscriptions.eventFilters,
    enabled: runtimeAppWebhookSubscriptions.enabled,
    timeoutMs: runtimeAppWebhookSubscriptions.timeoutMs,
    maxAttempts: runtimeAppWebhookSubscriptions.maxAttempts,
    backoffBaseMs: runtimeAppWebhookSubscriptions.backoffBaseMs,
    backoffMaxMs: runtimeAppWebhookSubscriptions.backoffMaxMs,
    lastEventSequence: runtimeAppWebhookSubscriptions.lastEventSequence,
    createdBy: runtimeAppWebhookSubscriptions.createdBy,
    createdAt: runtimeAppWebhookSubscriptions.createdAt,
    updatedAt: runtimeAppWebhookSubscriptions.updatedAt,
}

const DELIVERY_PATCH_KEYS = [
    'status',
    'attempts',
    'nextAttemptAt',
    'leaseOwner',
    'leaseExpiresAt',
    'lastStatusCode',
    'lastError',
    'refusalCode',
    'dependency',
    'manualPath',
    'deliveredAt',
    'completedAt',
    'updatedAt',
] as const

/** Live Drizzle repository for H04 F3 inbound/outbound webhook ledger tables. */
export class RuntimeAppWebhooksRepository extends Context.Service<
    RuntimeAppWebhooksRepository,
    RuntimeAppWebhooksRepositoryShape
>()('runtime/RuntimeAppWebhooksRepository') {
    static readonly live = class RuntimeAppWebhooksRepositoryImpl implements RuntimeAppWebhooksRepositoryShape {
        constructor(
            private readonly databaseService: GlobalDatabaseServiceShape
        ) {}

        private get db() {
            return this.databaseService.db
        }

        async listEndpoints(
            claims: WorkloadAssertionClaims
        ): Promise<RuntimeAppWebhookEndpointView[]> {
            const rows = await this.db
                .select(ENDPOINT_VIEW_COLUMNS)
                .from(runtimeAppWebhookEndpoints)
                .where(
                    and(
                        eq(
                            runtimeAppWebhookEndpoints.organizationId,
                            claims.organizationId
                        ),
                        eq(
                            runtimeAppWebhookEndpoints.serviceId,
                            claims.serviceId
                        ),
                        eq(
                            runtimeAppWebhookEndpoints.deploymentId,
                            claims.deploymentId
                        ),
                        eq(runtimeAppWebhookEndpoints.workloadId, claims.sub)
                    )
                )
                .orderBy(
                    desc(runtimeAppWebhookEndpoints.createdAt),
                    desc(runtimeAppWebhookEndpoints.id)
                )
            return rows.map((row) => mapEndpointBase(row))
        }

        async findEndpoint(
            claims: WorkloadAssertionClaims,
            endpointId: string
        ): Promise<RuntimeAppWebhookEndpointView | null> {
            const rows = await this.db
                .select(ENDPOINT_VIEW_COLUMNS)
                .from(runtimeAppWebhookEndpoints)
                .where(
                    and(
                        eq(runtimeAppWebhookEndpoints.id, endpointId),
                        eq(
                            runtimeAppWebhookEndpoints.organizationId,
                            claims.organizationId
                        ),
                        eq(
                            runtimeAppWebhookEndpoints.serviceId,
                            claims.serviceId
                        ),
                        eq(
                            runtimeAppWebhookEndpoints.deploymentId,
                            claims.deploymentId
                        ),
                        eq(runtimeAppWebhookEndpoints.workloadId, claims.sub)
                    )
                )
                .limit(1)
            return rows[0] === undefined ? null : mapEndpointBase(rows[0])
        }

        async findEndpointByTokenHash(
            tokenHash: string
        ): Promise<RuntimeAppWebhookEndpointRecord | null> {
            const rows = await this.db
                .select()
                .from(runtimeAppWebhookEndpoints)
                .where(eq(runtimeAppWebhookEndpoints.tokenHash, tokenHash))
                .limit(1)
            return rows[0] === undefined ? null : mapEndpointRecord(rows[0])
        }

        async insertEndpoint(
            row: RuntimeAppWebhookEndpointRecord
        ): Promise<RuntimeAppWebhookEndpointView> {
            const rows = await this.db
                .insert(runtimeAppWebhookEndpoints)
                .values({
                    id: row.id,
                    organizationId: row.organizationId,
                    projectId: row.projectId,
                    environmentId: row.environmentId,
                    environment: row.environment,
                    serviceId: row.serviceId,
                    deploymentId: row.deploymentId,
                    workloadId: row.workloadId,
                    name: row.name,
                    enabled: row.enabled,
                    tokenHash: row.tokenHash,
                    secretSealed: row.secret,
                    secretRotatedAt: row.secretRotatedAt,
                    eventFilters: row.eventFilters,
                    maxBodyBytes: row.maxBodyBytes,
                    rateLimitPerMinute: row.rateLimitPerMinute,
                    forwardTimeoutMs: row.forwardTimeoutMs,
                    createdBy: row.createdBy,
                    createdAt: row.createdAt,
                    updatedAt: row.updatedAt,
                })
                .returning(ENDPOINT_VIEW_COLUMNS)
            return mapEndpointBase(rows[0]!)
        }

        async updateEndpoint(
            claims: WorkloadAssertionClaims,
            endpointId: string,
            patch: RuntimeAppWebhookEndpointPatch
        ): Promise<RuntimeAppWebhookEndpointView | null> {
            const values: Record<string, unknown> = {}
            if (patch.name !== undefined) values.name = patch.name
            if (patch.enabled !== undefined) values.enabled = patch.enabled
            if (patch.tokenHash !== undefined)
                values.tokenHash = patch.tokenHash
            if (patch.secret !== undefined) values.secretSealed = patch.secret
            if (patch.secretRotatedAt !== undefined) {
                values.secretRotatedAt = patch.secretRotatedAt
            }
            if (patch.eventFilters !== undefined) {
                values.eventFilters = patch.eventFilters
            }
            if (patch.maxBodyBytes !== undefined) {
                values.maxBodyBytes = patch.maxBodyBytes
            }
            if (patch.rateLimitPerMinute !== undefined) {
                values.rateLimitPerMinute = patch.rateLimitPerMinute
            }
            if (patch.forwardTimeoutMs !== undefined) {
                values.forwardTimeoutMs = patch.forwardTimeoutMs
            }
            values.updatedAt = patch.updatedAt ?? new Date()
            const rows = await this.db
                .update(runtimeAppWebhookEndpoints)
                .set(values as never)
                .where(
                    and(
                        eq(runtimeAppWebhookEndpoints.id, endpointId),
                        eq(
                            runtimeAppWebhookEndpoints.organizationId,
                            claims.organizationId
                        ),
                        eq(
                            runtimeAppWebhookEndpoints.serviceId,
                            claims.serviceId
                        ),
                        eq(
                            runtimeAppWebhookEndpoints.deploymentId,
                            claims.deploymentId
                        ),
                        eq(runtimeAppWebhookEndpoints.workloadId, claims.sub)
                    )
                )
                .returning(ENDPOINT_VIEW_COLUMNS)
            return rows[0] === undefined ? null : mapEndpointBase(rows[0])
        }

        async deleteEndpoint(
            claims: WorkloadAssertionClaims,
            endpointId: string,
            now: Date
        ): Promise<RuntimeAppWebhookEndpointView | null> {
            void now
            const rows = await this.db
                .delete(runtimeAppWebhookEndpoints)
                .where(
                    and(
                        eq(runtimeAppWebhookEndpoints.id, endpointId),
                        eq(
                            runtimeAppWebhookEndpoints.organizationId,
                            claims.organizationId
                        ),
                        eq(
                            runtimeAppWebhookEndpoints.serviceId,
                            claims.serviceId
                        ),
                        eq(
                            runtimeAppWebhookEndpoints.deploymentId,
                            claims.deploymentId
                        ),
                        eq(runtimeAppWebhookEndpoints.workloadId, claims.sub)
                    )
                )
                .returning(ENDPOINT_VIEW_COLUMNS)
            return rows[0] === undefined ? null : mapEndpointBase(rows[0])
        }

        async countActiveEndpoints(
            claims: WorkloadAssertionClaims
        ): Promise<number> {
            const rows = await this.db
                .select({ count: sql<number>`count(*)::int` })
                .from(runtimeAppWebhookEndpoints)
                .where(
                    and(
                        eq(
                            runtimeAppWebhookEndpoints.organizationId,
                            claims.organizationId
                        ),
                        eq(
                            runtimeAppWebhookEndpoints.serviceId,
                            claims.serviceId
                        ),
                        eq(
                            runtimeAppWebhookEndpoints.deploymentId,
                            claims.deploymentId
                        ),
                        eq(runtimeAppWebhookEndpoints.workloadId, claims.sub)
                    )
                )
            return Number(rows[0]?.count ?? 0)
        }

        async countCreatesSince(
            claims: WorkloadAssertionClaims,
            since: Date
        ): Promise<number> {
            const rows = await this.db
                .select({ count: sql<number>`count(*)::int` })
                .from(runtimeAppWebhookEndpoints)
                .where(
                    and(
                        eq(
                            runtimeAppWebhookEndpoints.organizationId,
                            claims.organizationId
                        ),
                        eq(
                            runtimeAppWebhookEndpoints.serviceId,
                            claims.serviceId
                        ),
                        eq(
                            runtimeAppWebhookEndpoints.deploymentId,
                            claims.deploymentId
                        ),
                        eq(runtimeAppWebhookEndpoints.workloadId, claims.sub),
                        sql`${runtimeAppWebhookEndpoints.createdAt} >= ${since.toISOString()}`
                    )
                )
            return Number(rows[0]?.count ?? 0)
        }

        async insertInboundDelivery(
            row: RuntimeAppWebhookInboundDeliveryInsert
        ): Promise<RuntimeAppWebhookInboundDeliveryRecord> {
            const rows = await this.db
                .insert(runtimeAppWebhookInboundDeliveries)
                .values({
                    id: row.id,
                    endpointId: row.endpointId,
                    organizationId: row.organizationId,
                    projectId: row.projectId,
                    environmentId: row.environmentId,
                    environment: row.environment,
                    serviceId: row.serviceId,
                    deploymentId: row.deploymentId,
                    workloadId: row.workloadId,
                    eventType: row.eventType,
                    idempotencyKey: row.idempotencyKey,
                    bodySha256: row.bodySha256,
                    bodySizeBytes: row.bodySizeBytes,
                    signatureVerified: row.signatureVerified,
                    status: row.status,
                    httpStatus: row.httpStatus,
                    forwardStatusCode: row.forwardStatusCode,
                    attempts: row.attempts,
                    durationMs: row.durationMs,
                    lastError: row.lastError,
                    refusalCode: row.refusalCode,
                    dependency: row.dependency,
                    manualPath: row.manualPath,
                    metadata: row.metadata,
                    receivedAt: row.receivedAt,
                    completedAt: row.completedAt,
                    createdAt: row.createdAt,
                    updatedAt: row.updatedAt,
                })
                .returning()
            return mapInboundDeliveryRow(rows[0]!)
        }

        async findInboundByIdempotency(
            endpointId: string,
            idempotencyKey: string
        ): Promise<RuntimeAppWebhookInboundDeliveryRecord | null> {
            const rows = await this.db
                .select()
                .from(runtimeAppWebhookInboundDeliveries)
                .where(
                    and(
                        eq(
                            runtimeAppWebhookInboundDeliveries.endpointId,
                            endpointId
                        ),
                        eq(
                            runtimeAppWebhookInboundDeliveries.idempotencyKey,
                            idempotencyKey
                        )
                    )
                )
                .limit(1)
            return rows[0] === undefined ? null : mapInboundDeliveryRow(rows[0])
        }

        async updateInboundDelivery(
            deliveryId: string,
            patch: RuntimeAppWebhookInboundDeliveryPatch
        ): Promise<RuntimeAppWebhookInboundDeliveryRecord | null> {
            const values: Record<string, unknown> = {}
            const allowed: Array<keyof RuntimeAppWebhookInboundDeliveryPatch> =
                [
                    'status',
                    'httpStatus',
                    'forwardStatusCode',
                    'attempts',
                    'durationMs',
                    'lastError',
                    'refusalCode',
                    'dependency',
                    'manualPath',
                    'metadata',
                    'completedAt',
                    'updatedAt',
                ]
            for (const key of allowed) {
                if (patch[key] !== undefined) values[key] = patch[key]
            }
            values.updatedAt = patch.updatedAt ?? new Date()
            const rows = await this.db
                .update(runtimeAppWebhookInboundDeliveries)
                .set(values as never)
                .where(eq(runtimeAppWebhookInboundDeliveries.id, deliveryId))
                .returning()
            return rows[0] === undefined ? null : mapInboundDeliveryRow(rows[0])
        }

        async listInboundDeliveries(
            claims: WorkloadAssertionClaims,
            filter: RuntimeAppWebhookInboundDeliveryFilter
        ): Promise<RuntimeAppWebhookInboundDeliveryRecord[]> {
            const conditions = [
                eq(
                    runtimeAppWebhookInboundDeliveries.organizationId,
                    claims.organizationId
                ),
                eq(
                    runtimeAppWebhookInboundDeliveries.serviceId,
                    claims.serviceId
                ),
                eq(
                    runtimeAppWebhookInboundDeliveries.deploymentId,
                    claims.deploymentId
                ),
                eq(runtimeAppWebhookInboundDeliveries.workloadId, claims.sub),
            ]
            if (
                filter.endpointId !== undefined &&
                filter.endpointId !== null &&
                filter.endpointId !== ''
            ) {
                conditions.push(
                    eq(
                        runtimeAppWebhookInboundDeliveries.endpointId,
                        filter.endpointId
                    )
                )
            }
            if (filter.status !== undefined && filter.status !== null) {
                conditions.push(
                    eq(runtimeAppWebhookInboundDeliveries.status, filter.status)
                )
            }
            const cursor = filter.cursor ?? null
            if (cursor !== null) {
                const at = new Date(cursor.atMs)
                conditions.push(
                    or(
                        lt(runtimeAppWebhookInboundDeliveries.createdAt, at),
                        and(
                            eq(
                                runtimeAppWebhookInboundDeliveries.createdAt,
                                at
                            ),
                            lt(runtimeAppWebhookInboundDeliveries.id, cursor.id)
                        )
                    )!
                )
            }
            const rows = await this.db
                .select()
                .from(runtimeAppWebhookInboundDeliveries)
                .where(and(...conditions))
                .orderBy(
                    desc(runtimeAppWebhookInboundDeliveries.createdAt),
                    desc(runtimeAppWebhookInboundDeliveries.id)
                )
                .limit(filter.limit)
            return rows.map(mapInboundDeliveryRow)
        }

        async countReceivedSince(
            endpointId: string,
            since: Date
        ): Promise<number> {
            const rows = await this.db
                .select({ count: sql<number>`count(*)::int` })
                .from(runtimeAppWebhookInboundDeliveries)
                .where(
                    and(
                        eq(
                            runtimeAppWebhookInboundDeliveries.endpointId,
                            endpointId
                        ),
                        sql`${runtimeAppWebhookInboundDeliveries.receivedAt} >= ${since.toISOString()}`
                    )
                )
            return Number(rows[0]?.count ?? 0)
        }

        async listSubscriptions(
            claims: WorkloadAssertionClaims
        ): Promise<RuntimeAppWebhookSubscriptionView[]> {
            const rows = await this.db
                .select(SUBSCRIPTION_VIEW_COLUMNS)
                .from(runtimeAppWebhookSubscriptions)
                .where(
                    and(
                        eq(
                            runtimeAppWebhookSubscriptions.organizationId,
                            claims.organizationId
                        ),
                        eq(
                            runtimeAppWebhookSubscriptions.serviceId,
                            claims.serviceId
                        ),
                        eq(
                            runtimeAppWebhookSubscriptions.deploymentId,
                            claims.deploymentId
                        ),
                        eq(
                            runtimeAppWebhookSubscriptions.workloadId,
                            claims.sub
                        )
                    )
                )
                .orderBy(
                    desc(runtimeAppWebhookSubscriptions.createdAt),
                    desc(runtimeAppWebhookSubscriptions.id)
                )
            return rows.map((row) => mapSubscriptionBase(row))
        }

        async listActiveSubscriptions(
            limit = 100
        ): Promise<RuntimeAppWebhookSubscriptionView[]> {
            const rows = await this.db
                .select(SUBSCRIPTION_VIEW_COLUMNS)
                .from(runtimeAppWebhookSubscriptions)
                .where(eq(runtimeAppWebhookSubscriptions.enabled, true))
                .orderBy(
                    asc(runtimeAppWebhookSubscriptions.createdAt),
                    asc(runtimeAppWebhookSubscriptions.id)
                )
                .limit(Math.max(1, Math.min(1_000, Math.floor(limit))))
            return rows.map((row) => mapSubscriptionBase(row))
        }

        async findSubscription(
            claims: WorkloadAssertionClaims,
            subscriptionId: string
        ): Promise<RuntimeAppWebhookSubscriptionView | null> {
            const rows = await this.db
                .select(SUBSCRIPTION_VIEW_COLUMNS)
                .from(runtimeAppWebhookSubscriptions)
                .where(
                    and(
                        eq(runtimeAppWebhookSubscriptions.id, subscriptionId),
                        eq(
                            runtimeAppWebhookSubscriptions.organizationId,
                            claims.organizationId
                        ),
                        eq(
                            runtimeAppWebhookSubscriptions.serviceId,
                            claims.serviceId
                        ),
                        eq(
                            runtimeAppWebhookSubscriptions.deploymentId,
                            claims.deploymentId
                        ),
                        eq(
                            runtimeAppWebhookSubscriptions.workloadId,
                            claims.sub
                        )
                    )
                )
                .limit(1)
            return rows[0] === undefined ? null : mapSubscriptionBase(rows[0])
        }

        async findSubscriptionForDelivery(
            subscriptionId: string
        ): Promise<RuntimeAppWebhookSubscriptionRecord | null> {
            const rows = await this.db
                .select()
                .from(runtimeAppWebhookSubscriptions)
                .where(eq(runtimeAppWebhookSubscriptions.id, subscriptionId))
                .limit(1)
            return rows[0] === undefined ? null : mapSubscriptionRecord(rows[0])
        }

        async insertSubscription(
            row: RuntimeAppWebhookSubscriptionRecord
        ): Promise<RuntimeAppWebhookSubscriptionView> {
            const rows = await this.db
                .insert(runtimeAppWebhookSubscriptions)
                .values({
                    id: row.id,
                    organizationId: row.organizationId,
                    projectId: row.projectId,
                    environmentId: row.environmentId,
                    environment: row.environment,
                    serviceId: row.serviceId,
                    deploymentId: row.deploymentId,
                    workloadId: row.workloadId,
                    name: row.name,
                    url: row.url,
                    secretSealed: row.secret,
                    secretRotatedAt: row.secretRotatedAt,
                    eventFilters: row.eventFilters,
                    enabled: row.enabled,
                    timeoutMs: row.timeoutMs,
                    maxAttempts: row.maxAttempts,
                    backoffBaseMs: row.backoffBaseMs,
                    backoffMaxMs: row.backoffMaxMs,
                    lastEventSequence: row.lastEventSequence,
                    createdBy: row.createdBy,
                    createdAt: row.createdAt,
                    updatedAt: row.updatedAt,
                })
                .returning(SUBSCRIPTION_VIEW_COLUMNS)
            return mapSubscriptionBase(rows[0]!)
        }

        async deleteSubscription(
            claims: WorkloadAssertionClaims,
            subscriptionId: string
        ): Promise<RuntimeAppWebhookSubscriptionView | null> {
            const rows = await this.db
                .delete(runtimeAppWebhookSubscriptions)
                .where(
                    and(
                        eq(runtimeAppWebhookSubscriptions.id, subscriptionId),
                        eq(
                            runtimeAppWebhookSubscriptions.organizationId,
                            claims.organizationId
                        ),
                        eq(
                            runtimeAppWebhookSubscriptions.serviceId,
                            claims.serviceId
                        ),
                        eq(
                            runtimeAppWebhookSubscriptions.deploymentId,
                            claims.deploymentId
                        ),
                        eq(
                            runtimeAppWebhookSubscriptions.workloadId,
                            claims.sub
                        )
                    )
                )
                .returning(SUBSCRIPTION_VIEW_COLUMNS)
            return rows[0] === undefined ? null : mapSubscriptionBase(rows[0])
        }

        async countSubscriptions(
            claims: WorkloadAssertionClaims
        ): Promise<number> {
            const rows = await this.db
                .select({ count: sql<number>`count(*)::int` })
                .from(runtimeAppWebhookSubscriptions)
                .where(
                    and(
                        eq(
                            runtimeAppWebhookSubscriptions.organizationId,
                            claims.organizationId
                        ),
                        eq(
                            runtimeAppWebhookSubscriptions.serviceId,
                            claims.serviceId
                        ),
                        eq(
                            runtimeAppWebhookSubscriptions.deploymentId,
                            claims.deploymentId
                        ),
                        eq(
                            runtimeAppWebhookSubscriptions.workloadId,
                            claims.sub
                        )
                    )
                )
            return Number(rows[0]?.count ?? 0)
        }

        async countSubscriptionCreatesSince(
            claims: WorkloadAssertionClaims,
            since: Date
        ): Promise<number> {
            const rows = await this.db
                .select({ count: sql<number>`count(*)::int` })
                .from(runtimeAppWebhookSubscriptions)
                .where(
                    and(
                        eq(
                            runtimeAppWebhookSubscriptions.organizationId,
                            claims.organizationId
                        ),
                        eq(
                            runtimeAppWebhookSubscriptions.serviceId,
                            claims.serviceId
                        ),
                        eq(
                            runtimeAppWebhookSubscriptions.deploymentId,
                            claims.deploymentId
                        ),
                        eq(
                            runtimeAppWebhookSubscriptions.workloadId,
                            claims.sub
                        ),
                        sql`${runtimeAppWebhookSubscriptions.createdAt} >= ${since.toISOString()}`
                    )
                )
            return Number(rows[0]?.count ?? 0)
        }

        async listEventsAfterCursor(
            scope: RuntimeAppWebhookRepositoryScope,
            afterSequence: number,
            limit: number
        ): Promise<RuntimeAppWebhookEventCandidate[]> {
            const rows = await this.db
                .select()
                .from(runtimeAppEvents)
                .where(
                    and(
                        eq(
                            runtimeAppEvents.organizationId,
                            scope.organizationId
                        ),
                        eq(runtimeAppEvents.serviceId, scope.serviceId),
                        eq(runtimeAppEvents.deploymentId, scope.deploymentId),
                        eq(runtimeAppEvents.workloadId, scope.sub),
                        gt(runtimeAppEvents.sequence, afterSequence)
                    )
                )
                .orderBy(asc(runtimeAppEvents.sequence))
                .limit(limit)
            return rows.map(mapEventCandidate)
        }

        async updateSubscriptionCursor(
            subscriptionId: string,
            lastEventSequence: number
        ): Promise<void> {
            const bounded = Math.max(0, Math.floor(lastEventSequence))
            await this.db
                .update(runtimeAppWebhookSubscriptions)
                .set({ lastEventSequence: bounded, updatedAt: new Date() })
                .where(
                    and(
                        eq(runtimeAppWebhookSubscriptions.id, subscriptionId),
                        lt(
                            runtimeAppWebhookSubscriptions.lastEventSequence,
                            bounded
                        )
                    )
                )
        }

        async enqueueDeliveries(
            rows: readonly RuntimeAppWebhookDeliveryInsert[]
        ): Promise<RuntimeAppWebhookDeliveryRecord[]> {
            if (rows.length === 0) return []
            const inserted = await this.db
                .insert(runtimeAppWebhookDeliveries)
                .values(
                    rows.map((row) => ({
                        id: row.id,
                        subscriptionId: row.subscriptionId,
                        organizationId: row.organizationId,
                        projectId: row.projectId,
                        environmentId: row.environmentId,
                        environment: row.environment,
                        serviceId: row.serviceId,
                        deploymentId: row.deploymentId,
                        workloadId: row.workloadId,
                        eventId: row.eventId,
                        eventType: row.eventType,
                        payload: row.payload,
                        status: row.status,
                        attempts: row.attempts,
                        maxAttempts: row.maxAttempts,
                        nextAttemptAt: row.nextAttemptAt,
                        leaseOwner: row.leaseOwner,
                        leaseExpiresAt: row.leaseExpiresAt,
                        lastStatusCode: row.lastStatusCode,
                        lastError: row.lastError,
                        refusalCode: row.refusalCode,
                        dependency: row.dependency,
                        manualPath: row.manualPath,
                        deliveredAt: row.deliveredAt,
                        completedAt: row.completedAt,
                        createdAt: row.createdAt,
                        updatedAt: row.updatedAt,
                    }))
                )
                .onConflictDoNothing()
                .returning()
            return inserted.map(mapDeliveryRow)
        }

        async claimDueDeliveries(
            input: RuntimeAppWebhookClaimInput
        ): Promise<RuntimeAppWebhookDeliveryRecord[]> {
            return this.db.transaction(async (tx) => {
                const due = await tx
                    .select({ id: runtimeAppWebhookDeliveries.id })
                    .from(runtimeAppWebhookDeliveries)
                    .where(
                        and(
                            inArray(runtimeAppWebhookDeliveries.status, [
                                'pending',
                                'retrying',
                            ]),
                            lte(
                                runtimeAppWebhookDeliveries.nextAttemptAt,
                                input.now
                            ),
                            or(
                                isNull(runtimeAppWebhookDeliveries.leaseOwner),
                                lte(
                                    runtimeAppWebhookDeliveries.leaseExpiresAt,
                                    input.now
                                )
                            ),
                            sql`${runtimeAppWebhookDeliveries.attempts} < ${runtimeAppWebhookDeliveries.maxAttempts}`
                        )
                    )
                    .orderBy(
                        asc(runtimeAppWebhookDeliveries.nextAttemptAt),
                        asc(runtimeAppWebhookDeliveries.createdAt)
                    )
                    .limit(Math.max(1, Math.floor(input.limit)))
                    .for('update', { skipLocked: true })
                if (due.length === 0) return []
                const ids = due.map((row) => row.id)
                const rows = await tx
                    .update(runtimeAppWebhookDeliveries)
                    .set({
                        status: 'delivering',
                        leaseOwner: input.workerId,
                        leaseExpiresAt: new Date(
                            input.now.getTime() + Math.max(1, input.leaseMs)
                        ),
                        attempts: sql`${runtimeAppWebhookDeliveries.attempts} + 1`,
                        updatedAt: input.now,
                    })
                    .where(inArray(runtimeAppWebhookDeliveries.id, ids))
                    .returning()
                return rows.map(mapDeliveryRow)
            })
        }

        async recoverExpiredLeases(
            now: Date,
            limit = 100
        ): Promise<RuntimeAppWebhookDeliveryRecord[]> {
            return this.db.transaction(async (tx) => {
                const expired = await tx
                    .select()
                    .from(runtimeAppWebhookDeliveries)
                    .where(
                        and(
                            eq(
                                runtimeAppWebhookDeliveries.status,
                                'delivering'
                            ),
                            lte(runtimeAppWebhookDeliveries.leaseExpiresAt, now)
                        )
                    )
                    .orderBy(asc(runtimeAppWebhookDeliveries.leaseExpiresAt))
                    .limit(Math.max(1, Math.floor(limit)))
                    .for('update', { skipLocked: true })
                if (expired.length === 0) return []
                const retryIds: string[] = []
                const deadIds: string[] = []
                for (const row of expired) {
                    if (row.attempts >= row.maxAttempts) deadIds.push(row.id)
                    else retryIds.push(row.id)
                }
                const recovered: RuntimeAppWebhookDeliveryRecord[] = []
                if (retryIds.length > 0) {
                    const rows = await tx
                        .update(runtimeAppWebhookDeliveries)
                        .set({
                            status: 'retrying',
                            leaseOwner: null,
                            leaseExpiresAt: null,
                            nextAttemptAt: now,
                            lastError: 'lease_expired',
                            updatedAt: now,
                        })
                        .where(
                            inArray(runtimeAppWebhookDeliveries.id, retryIds)
                        )
                        .returning()
                    recovered.push(...rows.map(mapDeliveryRow))
                }
                if (deadIds.length > 0) {
                    const rows = await tx
                        .update(runtimeAppWebhookDeliveries)
                        .set({
                            status: 'dead_letter',
                            leaseOwner: null,
                            leaseExpiresAt: null,
                            completedAt: now,
                            lastError: 'lease_expired',
                            updatedAt: now,
                        })
                        .where(inArray(runtimeAppWebhookDeliveries.id, deadIds))
                        .returning()
                    recovered.push(...rows.map(mapDeliveryRow))
                }
                return recovered
            })
        }

        async completeDelivery(
            deliveryId: string,
            leaseOwner: string,
            patch: RuntimeAppWebhookDeliveryPatch
        ): Promise<RuntimeAppWebhookDeliveryRecord | null> {
            const values: Record<string, unknown> = {}
            for (const key of DELIVERY_PATCH_KEYS) {
                if (patch[key] !== undefined) values[key] = patch[key]
            }
            values.updatedAt = patch.updatedAt ?? new Date()
            const rows = await this.db
                .update(runtimeAppWebhookDeliveries)
                .set(values as never)
                .where(
                    and(
                        eq(runtimeAppWebhookDeliveries.id, deliveryId),
                        eq(runtimeAppWebhookDeliveries.leaseOwner, leaseOwner),
                        eq(runtimeAppWebhookDeliveries.status, 'delivering')
                    )
                )
                .returning()
            return rows[0] === undefined ? null : mapDeliveryRow(rows[0])
        }

        async listOutboundDeliveries(
            claims: WorkloadAssertionClaims,
            filter: RuntimeAppWebhookOutboundDeliveryFilter
        ): Promise<RuntimeAppWebhookDeliveryRecord[]> {
            const conditions = [
                eq(
                    runtimeAppWebhookDeliveries.organizationId,
                    claims.organizationId
                ),
                eq(runtimeAppWebhookDeliveries.serviceId, claims.serviceId),
                eq(
                    runtimeAppWebhookDeliveries.deploymentId,
                    claims.deploymentId
                ),
                eq(runtimeAppWebhookDeliveries.workloadId, claims.sub),
            ]
            if (
                filter.subscriptionId !== undefined &&
                filter.subscriptionId !== null &&
                filter.subscriptionId !== ''
            ) {
                conditions.push(
                    eq(
                        runtimeAppWebhookDeliveries.subscriptionId,
                        filter.subscriptionId
                    )
                )
            }
            if (filter.status !== undefined && filter.status !== null) {
                conditions.push(
                    eq(runtimeAppWebhookDeliveries.status, filter.status)
                )
            }
            const cursor = filter.cursor ?? null
            if (cursor !== null) {
                const at = new Date(cursor.atMs)
                conditions.push(
                    or(
                        lt(runtimeAppWebhookDeliveries.createdAt, at),
                        and(
                            eq(runtimeAppWebhookDeliveries.createdAt, at),
                            lt(runtimeAppWebhookDeliveries.id, cursor.id)
                        )
                    )!
                )
            }
            const rows = await this.db
                .select()
                .from(runtimeAppWebhookDeliveries)
                .where(and(...conditions))
                .orderBy(
                    desc(runtimeAppWebhookDeliveries.createdAt),
                    desc(runtimeAppWebhookDeliveries.id)
                )
                .limit(filter.limit)
            return rows.map(mapDeliveryRow)
        }

        async findOutboundDelivery(
            claims: WorkloadAssertionClaims,
            deliveryId: string
        ): Promise<RuntimeAppWebhookDeliveryRecord | null> {
            const rows = await this.db
                .select()
                .from(runtimeAppWebhookDeliveries)
                .where(
                    and(
                        eq(runtimeAppWebhookDeliveries.id, deliveryId),
                        eq(
                            runtimeAppWebhookDeliveries.organizationId,
                            claims.organizationId
                        ),
                        eq(
                            runtimeAppWebhookDeliveries.serviceId,
                            claims.serviceId
                        ),
                        eq(
                            runtimeAppWebhookDeliveries.deploymentId,
                            claims.deploymentId
                        ),
                        eq(runtimeAppWebhookDeliveries.workloadId, claims.sub)
                    )
                )
                .limit(1)
            return rows[0] === undefined ? null : mapDeliveryRow(rows[0])
        }

        async recordAudit(event: RuntimeAppWebhookAuditEvent): Promise<void> {
            const claims = event.claims
            await this.db.insert(runtimeAppAuditEvents).values({
                organizationId: claims.organizationId,
                projectId: claims.projectId,
                environmentId: claims.environmentId,
                environment: claims.environment,
                serviceId: claims.serviceId,
                deploymentId: claims.deploymentId,
                workloadId: claims.sub,
                action: event.action,
                resourceType: event.resourceType,
                resourceId: event.resourceId ?? null,
                outcome: event.outcome,
                reason: event.reason ?? null,
                requestId: claims.requestId,
                traceparent: claims.traceparent,
                leaseId: null,
                metadata: event.metadata ?? null,
                createdAt: event.createdAt ?? new Date(),
            })
        }
    }
}

/** Best-effort audit write: never masks the primary outcome. */
export async function recordWebhookAudit(
    repository: Pick<RuntimeAppWebhooksRepositoryShape, 'recordAudit'>,
    event: RuntimeAppWebhookAuditEvent
): Promise<void> {
    try {
        await repository.recordAudit(event)
    } catch {
        // Audit is best effort, same precedent as G03/G04.
    }
}

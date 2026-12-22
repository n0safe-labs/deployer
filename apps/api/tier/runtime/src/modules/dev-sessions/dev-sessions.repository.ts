import { and, asc, desc, eq, inArray } from 'drizzle-orm'
import { Effect } from 'effect'

import {
    DEV_ENVIRONMENT_KINDS,
    DEV_SESSION_EVENT_TYPES,
    devSessionEvents,
    devSessions,
    serviceEnvironmentCapabilities,
    type DevEnvironmentKind,
    type DevSessionEventRow,
    type DevSessionEventType,
    type DevSessionRow,
    type NewDevSessionRow,
    type ServiceEnvironmentCapabilityRow,
} from '@deployer/schema/global/runtime/dev-session'
import type { GlobalDatabaseServiceShape } from '@deployer/shared/core/modules/database/services/global-database.service'

import { DevSessionInvalid, DevSessionRefused } from './dev-sessions.errors'
import {
    DEV_SESSION_LIVE_STATES,
    type DevSessionLedgerEvent,
    type DevSessionRecord,
    type ServiceEnvironmentCapability,
} from './dev-sessions.types'

import type { DevSessionRepositoryShape } from './dev-sessions.ports'

/**
 * Postgres-backed dev-session repository over the three D04 tables
 * (`dev_sessions`, `service_environment_capabilities`, `dev_session_events`;
 * schema slots 0188–0190).
 *
 * Follows the `DeploymentRepository` precedent
 * (`modules/deployment/repositories/deployment.repository.ts`): the shared
 * `GlobalDatabaseServiceShape` is constructor-injected, every method is a
 * Drizzle query on that handle, and the Promise API is wrapped in abortable
 * `Effect.tryPromise` so a driver rejection surfaces in the `unknown` error
 * channel the port declares. No new DB client is created here.
 *
 * Two schema/domain mismatches are translated in this class, nowhere else:
 *
 * - Ledger event types. The service emits `provisioning_failed` and
 *   `stop_workload_failed`, which the `dev_session_events` check constraint
 *   does not allow. Those (and any other non-schema type) are stored as
 *   `failed` with the original type preserved in `metadata.originalEventType`,
 *   and reconstructed on read, so `listEvents` answers the type the service
 *   appended. The ledger stays append-only: this class never updates or
 *   deletes an event row.
 * - Capability `kind`. The table's check constraint admits only the schema
 *   kinds; anything else is refused with `DevSessionInvalid` before a query
 *   runs instead of surfacing as a driver check violation.
 *
 * Only the token hash is ever written: the insert values carry `tokenHash`
 * and the table has no plaintext-token column to write to.
 */

/** Deterministic primary key for a capability row, derived from its unique natural key. */
export function serviceEnvironmentCapabilityId(
    serviceId: string,
    environment: string
): string {
    return `svc-env:${serviceId}:${environment}`
}

const SCHEMA_EVENT_TYPES: ReadonlySet<string> = new Set(DEV_SESSION_EVENT_TYPES)
const SCHEMA_CAPABILITY_KINDS: ReadonlySet<string> = new Set(
    DEV_ENVIRONMENT_KINDS
)

function toStoredEventType(eventType: string): {
    readonly stored: DevSessionEventType
    readonly original: string | null
} {
    return SCHEMA_EVENT_TYPES.has(eventType)
        ? { stored: eventType as DevSessionEventType, original: null }
        : { stored: 'failed', original: eventType }
}

function toRecord(row: DevSessionRow): DevSessionRecord {
    return {
        id: row.id,
        serviceId: row.serviceId,
        projectId: row.projectId,
        environment: 'development',
        environmentSuffix: row.environmentSuffix,
        imageTag: row.imageTag,
        workloadRef: row.workloadRef,
        state: row.state,
        subjectUserId: row.subjectUserId,
        tokenId: row.tokenId,
        tokenHash: row.tokenHash,
        tokenExpiresAt: row.tokenExpiresAt,
        tokenRevokedAt: row.tokenRevokedAt,
        // The domain record carries non-null stamps; the columns are nullable
        // for rows written outside this repository. Fall back to the row's
        // own creation stamp rather than inventing a time.
        startedAt: row.startedAt ?? row.createdAt,
        lastHeartbeatAt: row.lastHeartbeatAt ?? row.createdAt,
        expiresAt: row.expiresAt,
        stoppedAt: row.stoppedAt,
        stopReason: row.stopReason,
        createdAt: row.createdAt,
        updatedAt: row.updatedAt,
    }
}

function toCapability(
    row: ServiceEnvironmentCapabilityRow
): ServiceEnvironmentCapability {
    return {
        serviceId: row.serviceId,
        environment: row.environment,
        kind: row.kind,
        enabled: row.enabled,
        allowDeployment: row.allowDeployment,
        allowPreview: row.allowPreview,
        allowDevSession: row.allowDevSession,
        enabledBy: row.enabledBy,
        enabledAt: row.enabledAt,
        // The column is nullable; this repository always writes `updatedBy`,
        // so the fallback only covers rows written outside it.
        updatedBy: row.updatedBy ?? '',
        updatedAt: row.updatedAt,
    }
}

function toEvent(row: DevSessionEventRow): DevSessionLedgerEvent {
    const metadata = row.metadata
    const original =
        metadata !== null &&
        typeof metadata === 'object' &&
        typeof metadata.originalEventType === 'string'
            ? metadata.originalEventType
            : null
    let publicMetadata: Record<string, unknown> | null = null
    if (metadata !== null && typeof metadata === 'object') {
        const copy = { ...metadata }
        delete copy.originalEventType
        publicMetadata = Object.keys(copy).length > 0 ? copy : null
    }
    return {
        id: row.id,
        sessionId: row.sessionId,
        eventType: original ?? row.eventType,
        actor: row.actorUserId ?? '',
        reason: row.reason,
        at: row.createdAt,
        metadata: publicMetadata,
    }
}

function sessionInsertValues(record: DevSessionRecord): NewDevSessionRow {
    return {
        id: record.id,
        serviceId: record.serviceId,
        projectId: record.projectId,
        environment: record.environment,
        environmentSuffix: record.environmentSuffix,
        imageTag: record.imageTag,
        workloadRef: record.workloadRef,
        state: record.state,
        subjectUserId: record.subjectUserId,
        tokenId: record.tokenId,
        // Hash only: the plaintext token has no column and is never written.
        tokenHash: record.tokenHash,
        tokenExpiresAt: record.tokenExpiresAt,
        tokenRevokedAt: record.tokenRevokedAt,
        startedAt: record.startedAt,
        lastHeartbeatAt: record.lastHeartbeatAt,
        expiresAt: record.expiresAt,
        stoppedAt: record.stoppedAt,
        stopReason: record.stopReason,
        createdAt: record.createdAt,
        updatedAt: record.updatedAt,
    }
}

export class DevSessionRepositoryImpl implements DevSessionRepositoryShape {
    constructor(private readonly databaseService: GlobalDatabaseServiceShape) {}

    private get db() {
        return this.databaseService.db
    }

    /**
     * One abortable query. Drizzle/pg has no per-query AbortSignal, so the
     * signal guards before and after the await (the `RequestsRepository`
     * precedent): an interrupted fiber never starts the query, and a result
     * that resolved after interruption is dropped.
     */
    private run<A>(
        query: (signal: AbortSignal) => Promise<A>
    ): Effect.Effect<A, unknown> {
        return Effect.tryPromise({
            try: async (signal) => {
                signal.throwIfAborted()
                const result = await query(signal)
                signal.throwIfAborted()
                return result
            },
            catch: (cause) => cause,
        })
    }

    findById(id: string): ReturnType<DevSessionRepositoryShape['findById']> {
        return this.run(async () => {
            const [row] = await this.db
                .select()
                .from(devSessions)
                .where(eq(devSessions.id, id))
                .limit(1)
            return row === undefined ? null : toRecord(row)
        })
    }

    findLiveByService(
        serviceId: string
    ): ReturnType<DevSessionRepositoryShape['findLiveByService']> {
        return this.run(async () => {
            const [row] = await this.db
                .select()
                .from(devSessions)
                .where(
                    and(
                        eq(devSessions.serviceId, serviceId),
                        inArray(devSessions.state, [...DEV_SESSION_LIVE_STATES])
                    )
                )
                .orderBy(desc(devSessions.createdAt), desc(devSessions.id))
                .limit(1)
            return row === undefined ? null : toRecord(row)
        })
    }

    findLatestByService(
        serviceId: string
    ): ReturnType<DevSessionRepositoryShape['findLatestByService']> {
        return this.run(async () => {
            const [row] = await this.db
                .select()
                .from(devSessions)
                .where(eq(devSessions.serviceId, serviceId))
                .orderBy(desc(devSessions.createdAt), desc(devSessions.id))
                .limit(1)
            return row === undefined ? null : toRecord(row)
        })
    }

    listByStates(
        states: readonly DevSessionRecord['state'][]
    ): ReturnType<DevSessionRepositoryShape['listByStates']> {
        if (states.length === 0) return Effect.succeed([])
        return this.run(async () => {
            const rows = await this.db
                .select()
                .from(devSessions)
                .where(inArray(devSessions.state, [...states]))
                .orderBy(asc(devSessions.createdAt), asc(devSessions.id))
            return rows.map(toRecord)
        })
    }

    create(
        record: DevSessionRecord
    ): ReturnType<DevSessionRepositoryShape['create']> {
        return this.run(async () => {
            const [row] = await this.db
                .insert(devSessions)
                .values(sessionInsertValues(record))
                .returning()
            if (row === undefined)
                throw new Error('dev session insert returned no row')
            return toRecord(row)
        })
    }

    update(
        id: string,
        patch: Partial<DevSessionRecord>
    ): ReturnType<DevSessionRepositoryShape['update']> {
        return this.run(async () => {
            const set: Partial<NewDevSessionRow> = {
                updatedAt: patch.updatedAt ?? new Date(),
            }
            if (patch.serviceId !== undefined) set.serviceId = patch.serviceId
            if (patch.projectId !== undefined) set.projectId = patch.projectId
            if (patch.environment !== undefined)
                set.environment = patch.environment
            if (patch.environmentSuffix !== undefined)
                set.environmentSuffix = patch.environmentSuffix
            if (patch.imageTag !== undefined) set.imageTag = patch.imageTag
            if (patch.workloadRef !== undefined)
                set.workloadRef = patch.workloadRef
            if (patch.state !== undefined) set.state = patch.state
            if (patch.subjectUserId !== undefined)
                set.subjectUserId = patch.subjectUserId
            if (patch.tokenId !== undefined) set.tokenId = patch.tokenId
            if (patch.tokenHash !== undefined) set.tokenHash = patch.tokenHash
            if (patch.tokenExpiresAt !== undefined)
                set.tokenExpiresAt = patch.tokenExpiresAt
            if (patch.tokenRevokedAt !== undefined)
                set.tokenRevokedAt = patch.tokenRevokedAt
            if (patch.startedAt !== undefined) set.startedAt = patch.startedAt
            if (patch.lastHeartbeatAt !== undefined)
                set.lastHeartbeatAt = patch.lastHeartbeatAt
            if (patch.expiresAt !== undefined) set.expiresAt = patch.expiresAt
            if (patch.stoppedAt !== undefined) set.stoppedAt = patch.stoppedAt
            if (patch.stopReason !== undefined)
                set.stopReason = patch.stopReason
            const [row] = await this.db
                .update(devSessions)
                .set(set)
                .where(eq(devSessions.id, id))
                .returning()
            return row === undefined ? null : toRecord(row)
        })
    }

    appendEvent(
        event: DevSessionLedgerEvent
    ): ReturnType<DevSessionRepositoryShape['appendEvent']> {
        return this.run(async () => {
            // `service_id` is NOT NULL on the ledger and the event shape does
            // not carry it, so it is read from the session row the event
            // belongs to. Sessions are never deleted through this port, so
            // the lookup cannot race a delete; a missing row means the caller
            // is ledgering a session that does not exist.
            const [session] = await this.db
                .select({ serviceId: devSessions.serviceId })
                .from(devSessions)
                .where(eq(devSessions.id, event.sessionId))
                .limit(1)
            if (session === undefined) {
                throw new DevSessionRefused({
                    code: 'dev_session_not_found',
                    reason: `Dev session '${event.sessionId}' was not found; its ledger event cannot be appended.`,
                })
            }
            const { stored, original } = toStoredEventType(event.eventType)
            const metadata: Record<string, unknown> = {
                ...(event.metadata ?? {}),
            }
            if (original !== null) metadata.originalEventType = original
            await this.db.insert(devSessionEvents).values({
                id: event.id,
                sessionId: event.sessionId,
                serviceId: session.serviceId,
                eventType: stored,
                actorUserId: event.actor,
                reason: event.reason,
                metadata: Object.keys(metadata).length > 0 ? metadata : null,
                createdAt: event.at,
            })
        })
    }

    listEvents(
        sessionId: string
    ): ReturnType<DevSessionRepositoryShape['listEvents']> {
        return this.run(async () => {
            const rows = await this.db
                .select()
                .from(devSessionEvents)
                .where(eq(devSessionEvents.sessionId, sessionId))
                .orderBy(
                    asc(devSessionEvents.createdAt),
                    asc(devSessionEvents.id)
                )
            return rows.map(toEvent)
        })
    }

    findCapability(
        serviceId: string,
        environment: string
    ): ReturnType<DevSessionRepositoryShape['findCapability']> {
        return this.run(async () => {
            const [row] = await this.db
                .select()
                .from(serviceEnvironmentCapabilities)
                .where(
                    and(
                        eq(serviceEnvironmentCapabilities.serviceId, serviceId),
                        eq(
                            serviceEnvironmentCapabilities.environment,
                            environment
                        )
                    )
                )
                .limit(1)
            return row === undefined ? null : toCapability(row)
        })
    }

    upsertCapability(
        row: ServiceEnvironmentCapability
    ): ReturnType<DevSessionRepositoryShape['upsertCapability']> {
        return this.run(async () => {
            if (!SCHEMA_CAPABILITY_KINDS.has(row.kind)) {
                throw new DevSessionInvalid({
                    reason: `Environment capability kind '${row.kind}' is not one of ${DEV_ENVIRONMENT_KINDS.join(', ')}; refusing to write a row the schema check would reject.`,
                })
            }
            const kind = row.kind as DevEnvironmentKind
            const [saved] = await this.db
                .insert(serviceEnvironmentCapabilities)
                .values({
                    id: serviceEnvironmentCapabilityId(
                        row.serviceId,
                        row.environment
                    ),
                    serviceId: row.serviceId,
                    environment: row.environment,
                    kind,
                    enabled: row.enabled,
                    allowDeployment: row.allowDeployment,
                    allowPreview: row.allowPreview,
                    allowDevSession: row.allowDevSession,
                    enabledBy: row.enabledBy,
                    enabledAt: row.enabledAt,
                    updatedBy: row.updatedBy,
                    createdAt: row.updatedAt,
                    updatedAt: row.updatedAt,
                })
                .onConflictDoUpdate({
                    target: [
                        serviceEnvironmentCapabilities.serviceId,
                        serviceEnvironmentCapabilities.environment,
                    ],
                    set: {
                        kind,
                        enabled: row.enabled,
                        allowDeployment: row.allowDeployment,
                        allowPreview: row.allowPreview,
                        allowDevSession: row.allowDevSession,
                        enabledBy: row.enabledBy,
                        enabledAt: row.enabledAt,
                        updatedBy: row.updatedBy,
                        updatedAt: row.updatedAt,
                    },
                })
                .returning()
            if (saved === undefined)
                throw new Error('environment capability upsert returned no row')
            return toCapability(saved)
        })
    }
}

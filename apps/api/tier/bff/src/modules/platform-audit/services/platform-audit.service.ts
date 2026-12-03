import { Context, Effect } from 'effect'

import type {
    PlatformAuditEvent,
    PlatformAuditListQuery,
    PlatformAuditPage,
    PlatformAuditVerification,
    PlatformAuditVerifyQuery,
} from '@deployer/bff-contracts'
import type { PlatformAuditMetadata } from '@deployer/nest-schema/global/platform/platform-audit'
import type { DatabasePort } from '@deployer/shared/core/modules/database/storage'

import {
    PlatformAuditRepository,
    type PlatformAuditRow,
} from '../repositories/platform-audit.repository'

import { hashPlatformAuditEvent } from './platform-audit.hash'
import { sanitizePlatformAuditMetadata } from './platform-audit.metadata'
import { verifyPlatformAuditChain } from './platform-audit.verify'

/**
 * What a recorder knows when it appends: who, what and the safe request facts. It deliberately
 * has no field for a request body or an arbitrary detail bag — the only free-form input is
 * `metadata`, and that is sanitized against the allowlist before it is stored or hashed.
 */
export type PlatformAuditEventInput = {
    readonly actorUserId?: string | null
    readonly actorLabel: string
    readonly action: string
    readonly resourceType: string
    readonly resourceId?: string | null
    readonly projectId?: string | null
    readonly serviceId?: string | null
    readonly summary: string
    readonly metadata?: PlatformAuditMetadata | undefined
    readonly ip?: string | null
    readonly userAgent?: string | null
    /** Tests can pin the instant; production appends use "now". */
    readonly occurredAt?: Date
}

export type PlatformAuditServiceShape = {
    /** Append one event and return the stored row. A failure is the caller's to handle. */
    readonly append: (
        input: PlatformAuditEventInput
    ) => Effect.Effect<
        PlatformAuditEvent,
        unknown,
        PlatformAuditRepository | DatabasePort
    >

    /** Append, but never fail the request the event describes: a log line is the fallback. */
    readonly recordQuietly: (
        input: PlatformAuditEventInput
    ) => Effect.Effect<void, never, PlatformAuditRepository | DatabasePort>

    /** One newest-first page with the keyset cursor the screen sends back. */
    readonly list: (
        query: PlatformAuditListQuery
    ) => Effect.Effect<
        PlatformAuditPage,
        unknown,
        PlatformAuditRepository | DatabasePort
    >

    /** Walk a window of the chain and name the first event that does not verify. */
    readonly verify: (
        query: PlatformAuditVerifyQuery
    ) => Effect.Effect<
        PlatformAuditVerification,
        unknown,
        PlatformAuditRepository | DatabasePort
    >
}

const iso = (value: Date | string): string =>
    value instanceof Date ? value.toISOString() : new Date(value).toISOString()

function text(value: string | null | undefined, max: number): string | null {
    if (value === null || value === undefined) return null
    const trimmed = value.trim()
    return trimmed === '' ? null : trimmed.slice(0, max)
}

function toEvent(row: PlatformAuditRow): PlatformAuditEvent {
    return {
        id: row.id,
        occurredAt: iso(row.occurredAt),
        actorUserId: row.actorUserId,
        actorLabel: row.actorLabel,
        action: row.action,
        resourceType: row.resourceType,
        resourceId: row.resourceId,
        projectId: row.projectId,
        serviceId: row.serviceId,
        summary: row.summary,
        metadata: {
            ...(row.metadata.method === undefined
                ? {}
                : { method: row.metadata.method }),
            ...(row.metadata.path === undefined
                ? {}
                : { path: row.metadata.path }),
            ...(row.metadata.status === undefined
                ? {}
                : { status: row.metadata.status }),
            ...(row.metadata.changedKeys === undefined
                ? {}
                : { changedKeys: [...row.metadata.changedKeys] }),
        },
        ip: row.ip,
        userAgent: row.userAgent,
        prevHash: row.prevHash,
        hash: row.hash,
    }
}

class PlatformAuditServiceImpl implements PlatformAuditServiceShape {
    append(
        input: PlatformAuditEventInput
    ): ReturnType<PlatformAuditServiceShape['append']> {
        return Effect.gen(function* () {
            const repository = yield* PlatformAuditRepository
            const occurredAt = input.occurredAt ?? new Date()
            const metadata = sanitizePlatformAuditMetadata(input.metadata)
            const actorLabel = text(input.actorLabel, 200) ?? 'System'
            const action = text(input.action, 200) ?? 'mutation'
            const resourceType = text(input.resourceType, 100) ?? 'platform'
            const summary = text(input.summary, 2000) ?? action
            const actorUserId = text(input.actorUserId, 300)
            const resourceId = text(input.resourceId, 300)
            const projectId = text(input.projectId, 300)
            const serviceId = text(input.serviceId, 300)
            const ip = text(input.ip, 100)
            const userAgent = text(input.userAgent, 1000)

            const row = yield* repository.append((prevHash) => {
                const event = {
                    occurredAt,
                    actorUserId,
                    actorLabel,
                    action,
                    resourceType,
                    resourceId,
                    projectId,
                    serviceId,
                    summary,
                    metadata,
                    ip,
                    userAgent,
                    prevHash,
                }
                return {
                    ...event,
                    hash: hashPlatformAuditEvent(event),
                }
            })
            return toEvent(row)
        })
    }

    recordQuietly(
        input: PlatformAuditEventInput
    ): ReturnType<PlatformAuditServiceShape['recordQuietly']> {
        return this.append(input).pipe(
            Effect.catchCause((cause) =>
                Effect.logWarning(
                    `platform audit append failed for ${input.action}: ${String(cause)}`
                )
            )
        )
    }

    list(
        query: PlatformAuditListQuery
    ): ReturnType<PlatformAuditServiceShape['list']> {
        return Effect.gen(function* () {
            const repository = yield* PlatformAuditRepository
            const page = yield* repository.list(query)
            const last = page.rows[page.rows.length - 1]
            return {
                items: page.rows.map(toEvent),
                nextCursor: page.hasMore && last !== undefined ? last.id : null,
                hasMore: page.hasMore,
            }
        })
    }

    verify(
        query: PlatformAuditVerifyQuery
    ): ReturnType<PlatformAuditServiceShape['verify']> {
        return Effect.gen(function* () {
            const repository = yield* PlatformAuditRepository
            const window = yield* repository.window({
                fromId: query.fromId,
                toId: query.toId,
                limit: query.limit,
            })
            return verifyPlatformAuditChain(window.rows, window.predecessorHash)
        })
    }
}

/**
 * The ONE writer of `platform_audit_events`.
 *
 * The hash is computed here (not in SQL) because the canonical field order is a product rule a
 * verifier must share; keeping both on the same function is what stops "the writer's canonical
 * form" and "the verifier's canonical form" from drifting. The repository's transaction supplies
 * the previous hash, so a concurrent append cannot fork the chain.
 */
export class PlatformAuditService extends Context.Service<
    PlatformAuditService,
    PlatformAuditServiceShape
>()('bff/PlatformAuditService') {
    static readonly live = PlatformAuditServiceImpl
}

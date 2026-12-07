import { Context, Effect, Option } from 'effect'

import {
    CurrentActor,
    HttpRequest,
    clientAddressOf,
    headerOf,
} from '@n0safe-labs/effect-core'
import { ForbiddenError } from '@n0safe-labs/errors'

import { roleHasPermission } from '@deployer/shared/core/authz/role-catalog'

import { DatabasePort } from '@identity/core/database/database.port'
import { actorFromCurrent } from '@identity/core/utils/actor.utils'

import {
    AuditRepository,
    type AuditPage,
    type AuditQuery,
    type AuditRow,
    type NewAuditEvent,
} from './audit.repository'

export type AuditExport = {
    readonly csv: string
    readonly rows: number
    readonly truncated: boolean
}

export type AuditServiceShape = {
    /**
     * Append one event from a use case.
     *
     * Not a capability: the producer is inside the service, not a caller. Failures are SWALLOWED — an audit write that
     * fails must not turn a successful role change into a 500, which would invite retrying the change (and write twice).
     */
    readonly record: (
        event: NewAuditEvent
    ) => Effect.Effect<void, never, DatabasePort | HttpRequest>
    readonly list: (
        query: AuditQuery
    ) => Effect.Effect<
        AuditPage,
        ForbiddenError,
        AuditRepository | CurrentActor | DatabasePort
    >
    /** The same rows as CSV, for the caller holding `audit:export`. */
    readonly export: (
        query: AuditQuery
    ) => Effect.Effect<
        AuditExport,
        ForbiddenError,
        AuditRepository | CurrentActor | DatabasePort
    >
}

const CSV_HEADER = [
    'id',
    'createdAt',
    'action',
    'actorId',
    'targetId',
    'result',
    'ip',
    'userAgent',
    'detail',
] as const

/** One CSV cell: quotes doubled, the field wrapped only when it carries a separator. */
function cell(value: unknown): string {
    const text =
        value === null || value === undefined
            ? ''
            : value instanceof Date
              ? value.toISOString()
              : typeof value === 'string' ||
                  typeof value === 'number' ||
                  typeof value === 'boolean'
                ? String(value)
                : JSON.stringify(value)
    return /[",\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text
}

/** Pure so the shape of an export is testable without a database. */
export function auditRowsToCsv(rows: readonly AuditRow[]): string {
    const lines = rows.map((row) =>
        [
            row.id,
            row.createdAt,
            row.action,
            row.actorId,
            row.targetId,
            row.result,
            row.ip,
            row.userAgent,
            JSON.stringify(row.detail),
        ]
            .map(cell)
            .join(',')
    )
    return [CSV_HEADER.join(','), ...lines].join('\n')
}

/**
 * Reading the audit log is a CAPABILITY, not a role: `audit:read` / `audit:export` are what the routes need, and the
 * checks name the permission so a custom role holding one works without a code change. Export is its own capability:
 * taking the whole trail away is a wider disclosure than browsing a page of it.
 */
/**
 * The audit trail's write and read paths.
 *
 * The repository is a constructor argument, not something the methods yield: the factory form this replaces settled it
 * and the shape's channel says so, so yielding the tag would widen every channel and ripple into every caller. The module
 * wires it with a factory that only does `new AuditService.live(repository)`.
 */
export class AuditService extends Context.Service<
    AuditService,
    AuditServiceShape
>()('identity/AuditService') {
    static readonly live = class AuditServiceImpl implements AuditServiceShape {
        private readonly repository: AuditRepository['Service']

        constructor(repository: AuditRepository['Service']) {
            this.repository = repository
        }

        record(event: NewAuditEvent): ReturnType<AuditServiceShape['record']> {
            const repository = this.repository
            return Effect.gen(function* () {
                // The client's address and agent, taken from the request this call runs for. A worker or
                // seed provides `systemRequest`, which simply carries no address. The lookup is optional
                // on purpose: a missing/odd request must not skip the write that follows it.
                const request = Option.getOrUndefined(
                    yield* Effect.serviceOption(HttpRequest)
                )
                const source = {
                    ip: event.ip ?? clientAddressOf(request),
                    userAgent:
                        event.userAgent ?? headerOf(request, 'user-agent'),
                }
                return yield* repository.append({ ...event, ...source }).pipe(
                    // Fire-and-forget: the row is best effort, the decision it describes is not. A write
                    // that throws is logged, never re-raised into the mutation that already committed.
                    Effect.catchCause((cause) =>
                        Effect.logWarning(
                            `audit write failed for "${event.action}"`,
                            cause
                        )
                    )
                )
            })
        }

        list(query: AuditQuery): ReturnType<AuditServiceShape['list']> {
            const repository = this.repository
            return Effect.gen(function* () {
                const actor = actorFromCurrent(yield* CurrentActor)
                if (!roleHasPermission(actor.role, 'audit:read')) {
                    return yield* Effect.fail(
                        new ForbiddenError('actor lacks audit:read')
                    )
                }
                return yield* repository.list(query)
            })
        }

        export(query: AuditQuery): ReturnType<AuditServiceShape['export']> {
            const repository = this.repository
            return Effect.gen(function* () {
                const actor = actorFromCurrent(yield* CurrentActor)
                if (!roleHasPermission(actor.role, 'audit:export')) {
                    return yield* Effect.fail(
                        new ForbiddenError('actor lacks audit:export')
                    )
                }
                // Drain every page: `query.limit` bounds one read, not the export. The CSV is one
                // string because the contract returns one; a trail larger than memory would need a
                // streamed endpoint, which nothing asks for yet.
                const rows = yield* repository.listAll(query)
                return {
                    csv: auditRowsToCsv(rows),
                    rows: rows.length,
                    truncated: false,
                }
            })
        }
    }
}

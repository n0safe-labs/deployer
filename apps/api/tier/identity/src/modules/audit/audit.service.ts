import { Context, Effect, Option } from 'effect'

import {
    CurrentActor,
    HttpRequest,
    clientAddressOf,
    headerOf,
    type HttpRequestShape,
} from '@n0safe-labs/effect-core'
import { ForbiddenError } from '@n0safe-labs/errors'

import { roleHasPermission } from '@deployer/shared/core/authz/role-catalog/role-catalog'
import { DatabasePort } from '@deployer/shared/core/modules/database/storage'
import { actorFromCurrent } from '@deployer/shared/core/utils/actor.utils'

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

/** Input to the org-scoped SIEM feed; `organizationId` is optional only when the active org header is present. */
export type AuditOrgFeedInput = {
    readonly organizationId?: string | undefined
    readonly afterId?: number | undefined
    readonly limit: number
    readonly actionPrefix?: string | undefined
    readonly outcome?: AuditQuery['outcome']
    readonly from?: AuditQuery['from']
    readonly to?: AuditQuery['to']
}

/** One ascending org-attributed page plus the cursor for the next page. */
export type AuditOrgFeedResult = {
    readonly data: AuditRow[]
    readonly nextCursor: number | null
    readonly hasMore: boolean
}

const MAX_CORRELATION_HEADER_LENGTH = 200
const TRACEPARENT_PATTERN =
    /^[0-9a-f]{2}-[0-9a-f]{32}-[0-9a-f]{16}-[0-9a-f]{2}$/
/** Same opaque-id shape the tenant context accepts (`x-organization-id`). */
const ORGANIZATION_ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/

/** Trim a tenant id and keep it only when it has the accepted opaque-id shape. */
export function normalizeOrganizationId(value: unknown): string | null {
    if (typeof value !== 'string') return null
    const trimmed = value.trim()
    return ORGANIZATION_ID_PATTERN.test(trimmed) ? trimmed : null
}

/** A non-empty string, trimmed; non-strings and blank text are absent. */
function nonEmptyText(value: unknown): string | null {
    if (typeof value !== 'string') return null
    const trimmed = value.trim()
    return trimmed === '' ? null : trimmed
}

function boundHeader(value: string | null | undefined): string | null {
    if (value === null || value === undefined) return null
    const trimmed = value.trim()
    if (trimmed === '') return null
    return trimmed.slice(0, MAX_CORRELATION_HEADER_LENGTH)
}

/** W3C traceparent, trimmed; uppercase hex, wrong shape or blank is absent. */
export function normalizeTraceparent(value: string | undefined): string | null {
    const trimmed = value?.trim()
    if (trimmed === undefined || !TRACEPARENT_PATTERN.test(trimmed)) {
        return null
    }
    return trimmed
}

function safeHeader(
    request: HttpRequestShape | undefined,
    name: string
): string | undefined {
    try {
        return headerOf(request, name)
    } catch {
        return undefined
    }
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
    /**
     * The org-scoped ascending audit feed (SIEM filter/backfill).
     *
     * The organization comes from the trusted active-organization header or an explicit id
     * the caller is a member of; membership is the authorization, not a platform capability.
     */
    readonly orgFeed: (
        input: AuditOrgFeedInput
    ) => Effect.Effect<
        AuditOrgFeedResult,
        ForbiddenError,
        AuditRepository | CurrentActor | DatabasePort | HttpRequest
    >
}

const CSV_HEADER = [
    'id',
    'createdAt',
    'action',
    'organizationId',
    'actorId',
    'targetId',
    'result',
    'ip',
    'userAgent',
    'detail',
] as const

/** The hard ceiling an export may write; the answer says `truncated` when it was reached. */
export const AUDIT_EXPORT_ROW_LIMIT = 10_000

/** A key that may hold a credential is never exported raw. Same policy as the BFF list read. */
const SENSITIVE =
    /(secret|password|passwd|token|api[-_]?key|private[-_]?key|credential|cookie|authorization|signature)/i
const MAX_VALUE_LENGTH = 200

function renderValue(value: unknown): string {
    if (value === null || value === undefined) return 'null'
    if (typeof value === 'string') {
        return value.length > MAX_VALUE_LENGTH
            ? `${value.slice(0, MAX_VALUE_LENGTH)}…`
            : value
    }
    if (
        typeof value === 'number' ||
        typeof value === 'boolean' ||
        typeof value === 'bigint'
    ) {
        return String(value)
    }
    if (Array.isArray(value)) {
        return (value as unknown[]).map(renderValue).join(', ')
    }
    return Object.keys(value).length === 0 ? '{}' : '{…}'
}

/**
 * The detail column, redacted by key BEFORE it reaches a CSV cell. The service is the last
 * boundary the raw row crosses, so a producer that wrote a secret must not leak it through export
 * just because the list path happens to redact too.
 */
export function redactAuditDetail(
    detail: Record<string, unknown>
): Record<string, string> {
    const redacted: Record<string, string> = {}
    for (const [key, value] of Object.entries(detail)) {
        redacted[key] = SENSITIVE.test(key) ? '[redacted]' : renderValue(value)
    }
    return redacted
}

/** One CSV cell: quotes doubled, formula-leading text neutralised, wrapped only when needed. */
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
    // Spreadsheet programs execute a cell that starts with =, +, - or @ (and tab/CR variants).
    // Prefixing an apostrophe keeps the value visible but inert.
    const safe = /^[=+\-@\t\r]/.test(text) ? `'${text}` : text
    return /[",\n]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe
}

/** Pure so the shape of an export is testable without a database. */
export function auditRowsToCsv(rows: readonly AuditRow[]): string {
    const lines = rows.map((row) =>
        [
            row.id,
            row.createdAt,
            row.action,
            row.organizationId,
            row.actorId,
            row.targetId,
            row.result,
            row.ip,
            row.userAgent,
            JSON.stringify(redactAuditDetail(row.detail)),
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
                const headerRequestId = boundHeader(
                    safeHeader(request, 'x-request-id')
                )
                const source = {
                    ip: event.ip ?? clientAddressOf(request),
                    userAgent:
                        event.userAgent ?? safeHeader(request, 'user-agent'),
                    correlationId:
                        boundHeader(event.correlationId) ??
                        boundHeader(safeHeader(request, 'x-correlation-id')) ??
                        headerRequestId,
                    requestId: boundHeader(event.requestId) ?? headerRequestId,
                    traceparent:
                        event.traceparent !== undefined
                            ? normalizeTraceparent(
                                  event.traceparent ?? undefined
                              )
                            : normalizeTraceparent(
                                  safeHeader(request, 'traceparent')
                              ),
                    organizationId:
                        nonEmptyText(event.organizationId) ??
                        nonEmptyText(event.detail?.organizationId) ??
                        normalizeOrganizationId(
                            safeHeader(request, 'x-organization-id')
                        ),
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
                // The contract's `limit` bounds one page, not the export. Read one row past the
                // cap so the answer can say honestly whether more remained.
                const rows = yield* repository.listAll(
                    query,
                    AUDIT_EXPORT_ROW_LIMIT + 1
                )
                const capped = rows.slice(0, AUDIT_EXPORT_ROW_LIMIT)
                return {
                    csv: auditRowsToCsv(capped),
                    rows: capped.length,
                    truncated: rows.length > AUDIT_EXPORT_ROW_LIMIT,
                }
            })
        }

        orgFeed(
            input: AuditOrgFeedInput
        ): ReturnType<AuditServiceShape['orgFeed']> {
            const repository = this.repository
            return Effect.gen(function* () {
                const actor = yield* CurrentActor
                if (actor.kind !== 'user') {
                    return yield* Effect.fail(
                        new ForbiddenError(
                            'organization audit feed requires a user actor'
                        )
                    )
                }
                const request = Option.getOrUndefined(
                    yield* Effect.serviceOption(HttpRequest)
                )
                const headerOrg = normalizeOrganizationId(
                    safeHeader(request, 'x-organization-id')
                )
                const organizationId =
                    input.organizationId === undefined
                        ? headerOrg
                        : normalizeOrganizationId(input.organizationId)
                if (organizationId === null) {
                    return yield* Effect.fail(
                        new ForbiddenError(
                            'organization context is required for the audit feed'
                        )
                    )
                }
                const membership = yield* repository.membershipOf(
                    organizationId,
                    actor.id
                )
                if (membership === null) {
                    return yield* Effect.fail(
                        new ForbiddenError(
                            'actor is not a member of the organization'
                        )
                    )
                }
                const rows = yield* repository.orgFeed({
                    organizationId,
                    ...(input.afterId === undefined
                        ? {}
                        : { afterId: input.afterId }),
                    limit: input.limit,
                    ...(input.actionPrefix === undefined
                        ? {}
                        : { actionPrefix: input.actionPrefix }),
                    ...(input.outcome === undefined
                        ? {}
                        : { outcome: input.outcome }),
                    ...(input.from === undefined ? {} : { from: input.from }),
                    ...(input.to === undefined ? {} : { to: input.to }),
                })
                // Defense in depth: even a misbehaving repository cannot leak NULL or another org's rows.
                const attributed = rows.filter(
                    (row) => row.organizationId === organizationId
                )
                const hasMore = attributed.length > input.limit
                const data = hasMore
                    ? attributed.slice(0, input.limit)
                    : attributed
                const last = data[data.length - 1]
                return {
                    data,
                    nextCursor: last === undefined ? null : last.id,
                    hasMore,
                }
            })
        }
    }
}

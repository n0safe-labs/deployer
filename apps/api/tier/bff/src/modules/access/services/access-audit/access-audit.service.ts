import { Context, Effect } from 'effect'

import type { AccessAuditPage } from '@deployer/bff-contracts'

import { IdentityReadsPort } from '@/clients/service-clients.clients.port'

import { toAuditEntry } from '../../access.mapper'

export type AuditGroup = 'sign-in' | 'created' | 'changed' | 'removed' | 'other'
export type AuditResource =
    'people' | 'roles' | 'invitations' | 'keys' | 'sessions' | 'other'

/** The log filters as the screen asks for them; a blank filter is simply absent. */
export interface AuditFilters {
    action?: string | undefined
    actorId?: string | undefined
    targetId?: string | undefined
    group?: AuditGroup | undefined
    resource?: AuditResource | undefined
    outcome?: 'success' | 'refused' | undefined
    from?: string | undefined
    to?: string | undefined
    correlationId?: string | undefined
    requestId?: string | undefined
    traceparent?: string | undefined
}

export interface AuditPageQuery extends AuditFilters {
    beforeId?: number | undefined
    limit: number
}

function nonEmpty<T extends string>(value: T | undefined): value is T {
    return value !== undefined && value !== ''
}

/** Only the filters that are set: the service treats a present value as an exact match. */
function present(filters: AuditFilters) {
    return {
        ...(nonEmpty(filters.action) ? { action: filters.action } : {}),
        ...(nonEmpty(filters.actorId) ? { actorId: filters.actorId } : {}),
        ...(nonEmpty(filters.targetId) ? { targetId: filters.targetId } : {}),
        ...(nonEmpty(filters.group) ? { group: filters.group } : {}),
        ...(nonEmpty(filters.resource) ? { resource: filters.resource } : {}),
        ...(nonEmpty(filters.outcome) ? { outcome: filters.outcome } : {}),
        ...(nonEmpty(filters.from) ? { from: filters.from } : {}),
        ...(nonEmpty(filters.to) ? { to: filters.to } : {}),
        ...(nonEmpty(filters.correlationId)
            ? { correlationId: filters.correlationId }
            : {}),
        ...(nonEmpty(filters.requestId)
            ? { requestId: filters.requestId }
            : {}),
        ...(nonEmpty(filters.traceparent)
            ? { traceparent: filters.traceparent }
            : {}),
    }
}

/**
 * The audit log, newest first.
 *
 * ── WHY A CURSOR AND NOT AN OFFSET ──────────────────────────────────────────
 * New events arrive at the head while someone reads. Paging by "older than this id" keeps the
 * pages stable; an offset would repeat rows as the log grows.
 *
 * ── WHY SENTENCES AND REDACTION ARE DECIDED HERE ────────────────────────────
 * `audit:read` is a wider audience than any single action's capability, so a secret that leaked
 * into a detail field must not reach the browser because a producer forgot. Redacting by key on
 * the server means no client can skip it.
 */
class AccessAuditServiceImpl {
    list(query: AuditPageQuery) {
        return Effect.gen(function* () {
            const identity = yield* IdentityReadsPort
            const page = yield* identity.effect.audit.list({
                query: {
                    ...present(query),
                    ...(query.beforeId === undefined
                        ? {}
                        : { beforeId: query.beforeId }),
                    limit: query.limit,
                },
            })
            const last = page.data[page.data.length - 1]
            const answer: AccessAuditPage = {
                items: page.data.map(toAuditEntry),
                hasMore: page.meta.hasMore,
                nextBeforeId: page.meta.hasMore ? (last?.id ?? null) : null,
            }
            return answer
        })
    }

    export(filters: AuditFilters) {
        return Effect.gen(function* () {
            const identity = yield* IdentityReadsPort
            const exported = yield* identity.effect.audit.export({
                query: present(filters),
            })
            return {
                csv: exported.csv,
                rows: exported.rows,
                truncated: exported.truncated,
            }
        })
    }
}

export type AccessAuditServiceShape = AccessAuditServiceImpl

/** A `Context.Service`, so a procedure `yield*`s it instead of taking it in a constructor. */
export class AccessAuditService extends Context.Service<
    AccessAuditService,
    AccessAuditServiceShape
>()('bff/AccessAuditService') {
    static readonly live = AccessAuditServiceImpl
}

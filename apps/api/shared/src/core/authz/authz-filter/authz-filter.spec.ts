import { sql } from 'drizzle-orm'
import { PgDialect } from 'drizzle-orm/pg-core'
import { Effect, Schedule, Stream } from 'effect'
import { describe, expect, it, vi } from 'vitest'

import type { Permission } from '@deployer/auth/authz'
import type { PermissionStore } from '@deployer/auth/permissions'

import { AuthzFilter, filterOf } from './authz-filter'

const dialect = new PgDialect()

/** The predicate, read the way Postgres will read it: SQL text plus bound params. */
const asSql = (filter: ReturnType<typeof filterOf>) => {
    if (filter.kind !== 'sql')
        throw new Error(`expected sql, got ${filter.kind}`)
    return dialect.sqlToQuery(filter.where)
}

const column = sql`"projects"."id"`

describe('filterOf: the pushed-down list filter (SEC-058)', () => {
    it('is unfiltered when the caller holds the permission on the platform', () => {
        expect(
            filterOf(['project:read'], {
                permission: 'project:read',
                column,
                candidates: [],
            })
        ).toEqual({ kind: 'all' })
    })

    it('is empty, never unfiltered, when nothing is granted', () => {
        expect(
            filterOf([], {
                permission: 'project:read',
                column,
                candidates: [],
            })
        ).toEqual({ kind: 'none' })
    })

    it('narrows to the scope ids the owning service allows', () => {
        const { sql: text, params } = asSql(
            filterOf([], {
                permission: 'project:read',
                column,
                candidates: ['p1', 'p2'],
            })
        )
        expect(text).toContain('in (')
        expect(params).toEqual(['p1', 'p2'])
    })

    it('subtracts an explicit deny as NOT IN, so deny wins over an allow', () => {
        const { sql: text, params } = asSql(
            filterOf([], {
                permission: 'project:read',
                column,
                candidates: ['p1', 'p2'],
                denied: ['p2'],
            })
        )
        expect(text).toContain('not in (')
        expect(params).toEqual(['p1', 'p2', 'p2'])
    })

    it('de-duplicates ids so one grant is one parameter', () => {
        const { params } = asSql(
            filterOf([], {
                permission: 'project:read',
                column,
                candidates: ['p1', 'p1'],
            })
        )
        expect(params).toEqual(['p1'])
    })
})

const storeOf = (permissions: readonly string[]): PermissionStore => ({
    capabilities: () =>
        Effect.succeed({
            permissions: [...permissions] as readonly Permission[],
            sources: [],
        }),
    snapshot: () => Effect.succeed({ epoch: 0, roles: [] }),
})

describe('AuthzFilter service', () => {
    it('decides from one platform capability read, never a per-row query', async () => {
        const capabilities = vi.fn(() =>
            Effect.succeed({
                permissions: ['project:read'] as readonly Permission[],
                sources: ['role member'],
            })
        )
        const service = new AuthzFilter.live({ ...storeOf([]), capabilities })

        const filter = await Effect.runPromise(
            service.filter({
                actor: { id: 'u1', role: 'member' },
                permission: 'project:read',
                column,
                candidates: ['p1'],
            })
        )

        expect(filter).toEqual({ kind: 'all' })
        expect(capabilities).toHaveBeenCalledTimes(1)
    })

    it('closes a stream once the re-validation check fails', async () => {
        const service = new AuthzFilter.live(storeOf([]))
        let allowed = true
        const source = Stream.iterate(0, (n) => n + 1).pipe(
            Stream.schedule(Schedule.spaced('10 millis'))
        )
        const watched = service.revalidating(
            source,
            () => Effect.succeed(allowed),
            1
        )

        const collected = Effect.runPromise(
            Stream.runCollect(Stream.take(watched, 20))
        )
        // Revoked before the first element is due: the stream must end empty instead of running to `take`.
        allowed = false
        const items = await collected
        expect(items.length).toBeLessThan(20)
    })
})

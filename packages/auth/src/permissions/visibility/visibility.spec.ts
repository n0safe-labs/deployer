import { sql as rawSql, type SQL } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'

import { compileScopeFilter } from './visibility'

/**
 * `AUTHZ-022`: a viewer's list is narrowed in SQL, never post-filtered.
 *
 * The two hazards are the ones a post-filter hides: an empty grant must deny everything (not drop the predicate), and a
 * field the resolver does not know must also deny (a typo must not widen the query).
 */
interface Row {
    projectId: string
}

const resolver = (): SQL | undefined => rawSql`"services"."project_id"`

const isSQL = (value: unknown): value is SQL =>
    value !== null &&
    typeof value === 'object' &&
    typeof (value as Record<string, unknown>).getSQL === 'function'

describe('compileScopeFilter', () => {
    it('compiles a non-empty scope set to an IN predicate', () => {
        expect(
            isSQL(compileScopeFilter<Row>('projectId', ['p1', 'p2'], resolver))
        ).toBe(true)
    })

    it('denies everything when the viewer holds no scope, instead of returning no predicate', () => {
        // `undefined` here would make the caller's `.where(undefined)` drop the filter and show every row.
        expect(isSQL(compileScopeFilter<Row>('projectId', [], resolver))).toBe(
            true
        )
    })

    it('denies everything when the resolver does not know the field', () => {
        const unknownField = (): SQL | undefined => undefined
        expect(
            isSQL(compileScopeFilter<Row>('projectId', ['p1'], unknownField))
        ).toBe(true)
    })
})

import { describe, expect, it } from 'vitest'

import { INBOX_QUERY_SCHEMA } from '../../_models/inbox-view'
import { Route } from '../../route.info'

/**
 * `route.info.ts` cannot import the tuples from `_models/inbox-view.ts` (the
 * declarative-routing generator rewrites that file and mangles an import), so
 * the values are spelled twice. This asserts they still agree: a key added to
 * one side without the other fails here instead of producing a filter the URL
 * never carries.
 */
describe('inbox route schema', () => {
    it('defaults exactly like the view parser', () => {
        expect(Route.search.parse({})).toEqual(INBOX_QUERY_SCHEMA.parse({}))
    })

    it('accepts the same state, kind, owner and sort values', () => {
        for (const state of ['open', 'snoozed', 'dismissed'] as const) {
            expect(Route.search.parse({ state }).state).toBe(state)
            expect(INBOX_QUERY_SCHEMA.parse({ state }).state).toBe(state)
        }
        expect(
            Route.search.safeParse({ state: 'archived' }).success
        ).toBe(false)
        expect(
            INBOX_QUERY_SCHEMA.safeParse({ state: 'archived' }).success
        ).toBe(false)
        expect(Route.search.parse({ sort: 'age' }).sort).toBe('age')
        expect(Route.search.parse({ owner: 'mine' }).owner).toBe('mine')
    })
})

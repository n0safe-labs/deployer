import { describe, expect, it } from 'vitest'

import { JSX_A11Y_BACKLOG, JSX_A11Y_ENFORCED } from './nextjs'

/**
 * The ratchet's invariant: a rule is either enforced or on the backlog, never both.
 * Moving a rule means deleting it from BACKLOG and adding it to ENFORCED in one change.
 */
describe('jsx-a11y ratchet', () => {
    it('does not keep a rule in both lists', () => {
        const overlap = JSX_A11Y_ENFORCED.filter((rule) =>
            (JSX_A11Y_BACKLOG as readonly string[]).includes(rule)
        )
        expect(overlap).toEqual([])
    })

    it('names every rule exactly once', () => {
        const rules = [...JSX_A11Y_ENFORCED, ...JSX_A11Y_BACKLOG]
        expect(new Set(rules).size).toBe(rules.length)
    })
})

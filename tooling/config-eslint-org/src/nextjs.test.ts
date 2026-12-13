import { describe, expect, it } from 'vitest'

import {
    JSX_A11Y_BACKLOG,
    JSX_A11Y_BACKLOG_FROZEN,
    JSX_A11Y_ENFORCED,
} from './nextjs'

const RULE_NAME = /^[a-z0-9]+(?:-[a-z0-9]+)*$/

/**
 * The ratchet's invariants: a rule is either enforced or on the backlog, never both, and
 * the backlog is exactly its frozen ceiling. Moving a rule means deleting it from the
 * backlog (and its ceiling) and adding it to ENFORCED in one change.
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

    it('keeps the backlog exactly at its frozen ceiling', () => {
        // Set equality, not array order: the ceiling is a review record, and reordering
        // a rule is not a ratchet change.
        expect([...JSX_A11Y_BACKLOG].sort()).toEqual(
            [...JSX_A11Y_BACKLOG_FROZEN].sort()
        )
    })

    it('keeps the frozen ceiling itself unique and non-empty', () => {
        expect(new Set(JSX_A11Y_BACKLOG_FROZEN).size).toBe(
            JSX_A11Y_BACKLOG_FROZEN.length
        )
        for (const rule of JSX_A11Y_BACKLOG_FROZEN) {
            expect(rule).toMatch(RULE_NAME)
            expect(rule.trim()).not.toBe('')
        }
    })

    it('keeps every enforced and backlog rule non-empty', () => {
        for (const rule of [...JSX_A11Y_ENFORCED, ...JSX_A11Y_BACKLOG]) {
            expect(rule.trim()).not.toBe('')
        }
    })
})

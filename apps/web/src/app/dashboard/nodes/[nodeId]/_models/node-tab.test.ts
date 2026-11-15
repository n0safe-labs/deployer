import { describe, expect, it } from 'vitest'

import {
    DEFAULT_NODE_TAB,
    isNodeTab,
    NODE_TABS,
    nodeTabSchema,
} from './node-tab'

describe('node tab URL param', () => {
    it('defaults to overview when `tab` is absent', () => {
        expect(nodeTabSchema.parse({})).toEqual({ tab: 'overview' })
        expect(DEFAULT_NODE_TAB).toBe('overview')
    })

    it('keeps every valid tab', () => {
        for (const tab of NODE_TABS) {
            expect(nodeTabSchema.parse({ tab })).toEqual({ tab })
        }
    })

    it('rejects unknown tabs so the URL cannot select a missing panel', () => {
        expect(nodeTabSchema.safeParse({ tab: 'not-a-tab' }).success).toBe(
            false
        )
        expect(isNodeTab('not-a-tab')).toBe(false)
        expect(isNodeTab(undefined)).toBe(false)
        expect(isNodeTab('fleet')).toBe(true)
    })
})

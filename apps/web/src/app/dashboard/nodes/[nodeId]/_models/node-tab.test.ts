import { describe, expect, it } from 'vitest'

import {
    DEFAULT_NODE_TAB,
    isNodeTab,
    NODE_TABS,
    nodeTabFrom,
} from './node-tab'

describe('node tab URL param', () => {
    it('defaults to workloads when `tab` is absent', () => {
        expect(nodeTabFrom(null)).toBe('workloads')
        expect(nodeTabFrom(undefined)).toBe('workloads')
        expect(DEFAULT_NODE_TAB).toBe('workloads')
    })

    it('keeps every valid tab', () => {
        for (const tab of NODE_TABS) {
            expect(nodeTabFrom(tab)).toBe(tab)
            expect(isNodeTab(tab)).toBe(true)
        }
    })

    it('maps the four removed tabs onto their replacement', () => {
        expect(nodeTabFrom('overview')).toBe('workloads')
        expect(nodeTabFrom('deployments')).toBe('workloads')
        expect(nodeTabFrom('fleet')).toBe('workloads')
        expect(nodeTabFrom('configuration')).toBe('settings')
    })

    it('falls back instead of rendering a missing panel', () => {
        expect(isNodeTab('not-a-tab')).toBe(false)
        expect(isNodeTab(undefined)).toBe(false)
        expect(nodeTabFrom('not-a-tab')).toBe(DEFAULT_NODE_TAB)
    })
})

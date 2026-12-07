import { describe, expect, it } from 'vitest'

import {
    normalizePath,
    pickCurrentTab,
    type TabItem,
} from './section-tabs-model'

describe('normalizePath', () => {
    it('drops query, hash and trailing slash', () => {
        expect(normalizePath('/releases/?status=live#top')).toBe('/releases')
        expect(normalizePath('/')).toBe('/')
        expect(normalizePath('')).toBe('/')
    })
})

describe('pickCurrentTab', () => {
    const tabs: TabItem[] = [
        { href: '/projects/api', label: 'Overview', exact: true },
        { href: '/projects/api/releases', label: 'Releases' },
        { href: '/projects/api/logs', label: 'Logs' },
    ]

    it('matches an exact path', () => {
        expect(pickCurrentTab(tabs, '/projects/api/logs')).toBe(
            '/projects/api/logs'
        )
    })
    it('matches a child path to its tab', () => {
        expect(pickCurrentTab(tabs, '/projects/api/releases/abc123')).toBe(
            '/projects/api/releases'
        )
    })
    it('does not let an exact tab swallow its children', () => {
        expect(pickCurrentTab(tabs, '/projects/api')).toBe('/projects/api')
        expect(pickCurrentTab(tabs, '/projects/api/settings')).toBeUndefined()
    })
    it('prefers the most specific tab', () => {
        const nested: TabItem[] = [
            { href: '/fleet', label: 'Fleet' },
            { href: '/fleet/nodes', label: 'Nodes' },
        ]
        expect(pickCurrentTab(nested, '/fleet/nodes/n1')).toBe('/fleet/nodes')
    })
    it('does not match a sibling that merely shares a prefix', () => {
        expect(
            pickCurrentTab([{ href: '/rel', label: 'Rel' }], '/releases')
        ).toBeUndefined()
    })
    it('ignores the query of the current path', () => {
        expect(pickCurrentTab(tabs, '/projects/api/logs?q=err')).toBe(
            '/projects/api/logs'
        )
    })
})

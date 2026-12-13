import { describe, expect, it } from 'vitest'

import { emptySource } from '../../source/model'

import { newDraft, proposeLinks, type ComponentDraft } from './create-draft'
import { renderManifest } from './manifest'

function web(): ComponentDraft {
    return {
        ...newDraft('webapp', 'web', true),
        source: {
            ...emptySource('github'),
            connectionId: 'gh',
            location: 'acme/shop',
        },
    }
}

const base = {
    name: 'shop',
    scope: 'project' as const,
    environments: ['Production'],
    tier: 'critical' as const,
    owner: 'payments',
    dependencies: [],
}

describe('the service manifest', () => {
    const drafts = [web(), newDraft('database', 'db', true)]
    const text = renderManifest({
        ...base,
        drafts,
        links: proposeLinks(drafts),
    })

    it('names the service, its tier and its owner', () => {
        expect(text).toContain('service: shop')
        expect(text).toContain('tier: critical')
        expect(text).toContain('owner: payments')
        expect(text).toContain('environments: [Production]')
    })

    it('lists each component with its provider, builder and runner', () => {
        expect(text).toContain('  web:')
        expect(text).toContain('    provider: acme/shop @ main on GitHub')
        expect(text).toMatch(/builder: Detect on the shared builder/)
        expect(text).toContain('  db:')
        expect(text).toMatch(/builder: "?none, pulls postgres:16-alpine/)
        expect(text).toMatch(
            /runner: Long-running service, restarts after a crash, checks GET \//
        )
    })

    it('shows the wire from the web app to the database', () => {
        expect(text).toContain('reaches:')
        expect(text).toMatch(/db as db \(DATABASE_URL\)/)
    })

    it('exposes only what leaves the service: the web port, not the database', () => {
        const exposes = text.slice(text.indexOf('exposes:'))
        expect(exposes).toMatch(/web\.http 3000 to the internet/)
        expect(exposes).not.toMatch(/5432/)
    })

    it('says so when nothing leaves the service, and lists dependencies', () => {
        const none = renderManifest({
            ...base,
            drafts: [newDraft('worker', 'worker', false)],
            links: [],
            dependencies: [{ name: 'billing', envVar: 'BILLING_URL' }],
        })
        expect(none).toContain('nothing outside the service')
        expect(none).toContain('depends on:')
        expect(none).toContain('billing (BILLING_URL)')
    })
})

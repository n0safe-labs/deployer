import { describe, expect, it } from 'vitest'

import {
    clientManifestPath,
    evaluateBudgets,
    parseClientManifest,
    routeChunks,
    type RouteSize,
} from './bundle-budget'

const MANIFEST = `globalThis.__RSC_MANIFEST = globalThis.__RSC_MANIFEST || {};
globalThis.__RSC_MANIFEST["/(app)/services/page"] = {"moduleLoading":{"prefix":""},"entryJSFiles":{"[project]/layout":["static/chunks/a.js","static/chunks/b.js"],"[project]/page":["static/chunks/b.js","static/chunks/c.js"]}};`

describe('bundle budget', () => {
    it('parses the client-reference manifest and dedupes shared chunks', () => {
        const manifest = parseClientManifest(MANIFEST)
        expect(routeChunks(manifest)).toEqual([
            'static/chunks/a.js',
            'static/chunks/b.js',
            'static/chunks/c.js',
        ])
    })

    it('maps an app-path key to the manifest Next writes', () => {
        expect(clientManifestPath('/app/.next', '/(app)/services/page')).toBe(
            '/app/.next/server/app/(app)/services/page_client-reference-manifest.js'
        )
        expect(clientManifestPath('/app/.next', '/(app)/page')).toBe(
            '/app/.next/server/app/(app)/page_client-reference-manifest.js'
        )
    })

    it('passes under budget and flags a route over it', () => {
        const sizes: RouteSize[] = [
            { route: '/services', gzippedBytes: 800 * 1024, chunks: 10 },
            { route: '/signin', gzippedBytes: 400 * 1024, chunks: 5 },
        ]
        const rows = evaluateBudgets(sizes, {
            '/services': 820,
            '/signin': 320,
        })
        expect(rows.find((row) => row.route === '/services')?.overBudget).toBe(
            false
        )
        const signin = rows.find((row) => row.route === '/signin')
        expect(signin?.overBudget).toBe(true)
        expect(signin?.headroomBytes).toBeLessThan(0)
    })

    it('refuses to evaluate a budget with no measurement', () => {
        expect(() => evaluateBudgets([], { '/': 700 })).toThrow(
            'no measurement for budgeted route /'
        )
    })
})

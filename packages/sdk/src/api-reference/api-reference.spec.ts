import { describe, expect, it } from 'vitest'

import { bffContract } from '@deployer/bff-contracts'

import {
    collectOperations,
    renderApiManifest,
    renderApiReference,
} from './api-reference'

const fixture = {
    projects: {
        list: {
            '~orpc': {
                meta: {
                    '~openapi': {
                        method: 'GET',
                        path: '/projects',
                        summary: 'List projects',
                        tags: ['Projects'],
                    },
                },
            },
        },
        get: {
            '~orpc': {
                meta: {
                    '~openapi': {
                        method: 'GET',
                        path: '/projects/{projectId}',
                        summary: 'Read one project',
                        description: 'The project detail screen.',
                        tags: ['Projects'],
                    },
                },
            },
        },
    },
    releases: {
        trigger: {
            '~orpc': {
                meta: {
                    '~openapi': {
                        method: 'POST',
                        path: '/releases',
                        summary: 'Trigger | start',
                        tags: ['Releases'],
                    },
                },
            },
        },
    },
    empty: {},
    weird: { notAProcedure: true },
}

describe('API reference generator', () => {
    it('collects nested procedures in a stable namespace order', () => {
        const operations = collectOperations(fixture)

        expect(operations.map((operation) => operation.name)).toEqual([
            'projects.get',
            'projects.list',
            'releases.trigger',
        ])
        expect(operations[0]).toEqual({
            name: 'projects.get',
            method: 'GET',
            path: '/projects/{projectId}',
            summary: 'Read one project',
            description: 'The project detail screen.',
            tags: ['Projects'],
        })
        expect(operations[2]?.method).toBe('POST')
    })

    it('renders MDX escaped for a table and without a timestamp', () => {
        const first = renderApiReference(collectOperations(fixture), {
            serverUrl: 'https://deployer.example.com',
            openApiUrl: 'https://deployer.example.com/openapi.json',
        })
        const second = renderApiReference(collectOperations(fixture), {
            serverUrl: 'https://deployer.example.com',
            openApiUrl: 'https://deployer.example.com/openapi.json',
        })

        expect(first).toBe(second)
        expect(first).toContain('title: API reference')
        expect(first).toContain('**3 operations across 2 namespaces.**')
        expect(first).toContain('`projects.list`')
        expect(first).toContain('Trigger \\| start')
        expect(first).toContain('https://deployer.example.com/openapi.json')
        expect(first).not.toContain('Generated at')

        // The namespace-pages block (single-sourced from renderApiReference;
        // the docs generator's marker replace must stay idempotent on it).
        expect(first).toContain(
            '{/* BEGIN generated namespace links (apps/doc/scripts/generate-reference.ts) — do not edit by hand */}'
        )
        expect(first).toContain('## Namespace pages')
        expect(first).toContain(
            '- [`projects`](/docs/reference/api/projects) — 2 operations'
        )
        expect(first).toContain(
            '- [`releases`](/docs/reference/api/releases) — 1 operations'
        )
        expect(first.indexOf('`projects`')).toBeLessThan(
            first.indexOf('`releases`')
        )
        expect(first).toContain(
            '{/* END generated namespace links */}\n## Conventions'
        )
    })

    it('covers the real BFF contract with unique procedure names and paths', () => {
        const operations = collectOperations(bffContract)

        expect(operations.length).toBeGreaterThan(400)
        expect(
            new Set(operations.map((operation) => operation.name)).size
        ).toBe(operations.length)
        for (const operation of operations) {
            expect(operation.path.startsWith('/')).toBe(true)
            expect(operation.method).toMatch(
                /^(GET|POST|PUT|PATCH|DELETE|HEAD|OPTIONS)$/u
            )
        }
    })

    it('emits a manifest with one entry per procedure', () => {
        const manifest = JSON.parse(
            renderApiManifest(collectOperations(fixture))
        ) as {
            operationCount: number
            namespaces: { namespace: string; operations: unknown[] }[]
        }

        expect(manifest.operationCount).toBe(3)
        expect(manifest.namespaces.map((group) => group.namespace)).toEqual([
            'projects',
            'releases',
        ])
        expect(manifest.namespaces[0]?.operations).toHaveLength(2)
    })
})

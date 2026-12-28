import { describe, expect, it } from 'vitest'

import { runtimeFlagsContract } from './index'

type OpenApiMeta = {
    readonly prefix?: string
    readonly path?: string
    readonly method?: string
}

function routes(node: unknown, prefix = ''): string[] {
    if (node === null || typeof node !== 'object') return []
    const meta = (
        node as { '~orpc'?: { meta?: { '~openapi'?: OpenApiMeta } } }
    )['~orpc']?.meta?.['~openapi']
    const effectivePrefix = meta?.prefix ?? prefix
    if (meta?.method !== undefined) {
        const path = `${effectivePrefix}${meta.path ?? ''}`
            .replace(/\{[^}]+\}/g, '{}')
            .replace(/\/$/, '')
        return [`${meta.method} ${path}`]
    }
    return Object.entries(node as Record<string, unknown>).flatMap(
        ([key, child]) =>
            key === '~orpc' ? [] : routes(child, effectivePrefix)
    )
}

describe('runtime flags contract mapping', () => {
    it('pins the screen procedures to the same paths the BFF serves', () => {
        expect(routes(runtimeFlagsContract).sort()).toEqual([
            'DELETE /flags/{}',
            'GET /flags',
            'GET /flags/{}',
            'GET /flags/{}/events',
            'PATCH /flags/{}',
            'POST /flags',
            'POST /flags/evaluate',
        ])
    })
})

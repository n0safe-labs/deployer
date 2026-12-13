import { describe, expect, it } from 'vitest'

import { scheduleContract } from './index'

/**
 * The schedule surface is the runtime's own; the BFF mirrors it. A path segment typo
 * would otherwise only show up as a 404 from the console, so the new procedures are
 * pinned here.
 *
 * The walk mirrors `collectContractRoutes` from the API's e2e harness: this package
 * must not depend on the app tree, so the tiny OpenAPI-metadata reader lives here.
 */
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

const keys = routes(scheduleContract).sort()

describe('schedule contract mapping', () => {
    it('serves validation under /schedules/validate', () => {
        expect(keys).toContain('POST /schedules/validate')
    })

    it('serves pause and resume under /schedules/{}/', () => {
        expect(keys).toContain('POST /schedules/{}/pause')
        expect(keys).toContain('POST /schedules/{}/resume')
    })

    it('serves one run and its log under /schedules/{}/runs/{}', () => {
        expect(keys).toContain('GET /schedules/{}/runs/{}')
        expect(keys).toContain('GET /schedules/{}/runs/{}/logs')
    })

    it('keeps the existing clock and history routes', () => {
        expect(keys).toEqual(
            expect.arrayContaining([
                'GET /schedules',
                'POST /schedules',
                'PATCH /schedules/{}',
                'DELETE /schedules/{}',
                'GET /schedules/{}/runs',
                'POST /schedules/{}/run',
                'POST /schedules/{}/trigger',
            ])
        )
    })
})

import { ORPCError } from '@orpc/client'
import { describe, expect, it } from 'vitest'

import {
    countDependencyModes,
    describeDependencyEdges,
    isConfigSourceProcedureMissing,
    summarizePlan,
} from './config-source'

describe('isConfigSourceProcedureMissing', () => {
    it('treats a served domain 404 as a real state, not a gap', () => {
        const served = new ORPCError('NOT_FOUND', {
            data: {
                statusCode: 404,
                code: 'NOT_FOUND',
                message: 'No configuration repository connected',
                orpcCode: 'NOT_FOUND',
            },
        })
        expect(isConfigSourceProcedureMissing(served)).toBe(false)
    })

    it('treats a bare route 404 as a missing procedure', () => {
        expect(isConfigSourceProcedureMissing(new ORPCError('NOT_FOUND'))).toBe(
            true
        )
    })

    it('recognises not-implemented and plain network failures', () => {
        expect(
            isConfigSourceProcedureMissing(new ORPCError('NOT_IMPLEMENTED'))
        ).toBe(true)
        expect(
            isConfigSourceProcedureMissing(
                new Error('configSource.status is not implemented')
            )
        ).toBe(true)
    })
})

describe('dependency graph helpers', () => {
    it('counts every node mode, including repeated modes', () => {
        const counts = countDependencyModes([
            {
                id: 'a',
                service: 'api',
                mode: 'isolated',
                environment: null,
                target: null,
            },
            {
                id: 'b',
                service: 'worker',
                mode: 'isolated',
                environment: null,
                target: null,
            },
            {
                id: 'c',
                service: 'db',
                mode: 'staging',
                environment: 'staging',
                target: null,
            },
        ])
        expect(counts).toEqual([
            { mode: 'isolated', count: 2 },
            { mode: 'staging', count: 1 },
        ])
    })

    it('labels edges and falls back to the raw id when a node is absent', () => {
        const edges = describeDependencyEdges({
            nodes: [
                {
                    id: 'a',
                    service: 'api',
                    mode: 'isolated',
                    environment: null,
                    target: null,
                },
            ],
            edges: [
                { from: 'a', to: 'db-1', link: 'DATABASE_URL', secret: true },
            ],
        })
        expect(edges[0]).toMatchObject({
            fromLabel: 'api',
            toLabel: 'db-1',
            link: 'DATABASE_URL',
        })
    })
})

describe('summarizePlan', () => {
    it('keeps zero counts visible', () => {
        expect(
            summarizePlan({
                summary: { create: 1, update: 0, delete: 0, noChange: 3 },
            })
        ).toBe('1 create · 0 update · 0 delete · 3 no change')
    })
})

import { oc } from '@orpc/contract'
import { OpenAPIGenerator } from '@orpc/openapi'
import { ZodToJsonSchemaConverter } from '@orpc/zod'
import { describe, expect, it } from 'vitest'

import {
    FLAGS_H05_PROCEDURE_REGISTRY_ADDITIONS,
    RUNTIME_FLAG_EVALUATE_BATCH_MAX_ITEMS,
    domainAppFlagsEvaluateBatchContract,
    domainAppFlagsHistoryContract,
    domainAppFlagsWatchPollContract,
    runtimeFlagEvaluateBatchInputSchema,
    runtimeFlagEvaluateBatchOutputSchema,
    runtimeFlagHistoryPageSchema,
    runtimeFlagHistoryQuerySchema,
    runtimeFlagWatchPollQuerySchema,
    runtimeFlagWatchPollResponseSchema,
    runtimeFlagsContract,
} from '../../index'

const NOW = '2026-01-01T00:00:00.000Z'
const FLAG = {
    id: 'flag_1',
    key: 'checkout.new',
    name: 'Checkout new',
    description: '',
    kind: 'boolean' as const,
    value: true,
    enabled: true,
    scopeKind: 'platform' as const,
    scopeRef: 'platform',
    projectId: null,
    environmentId: null,
    serviceId: null,
    priority: 0,
    rolloutPercentage: 100,
    rowVersion: 1,
    updatedAt: NOW,
}
const EVENT = {
    version: 'v1',
    etag: 'v1',
    generatedAt: NOW,
    subjectId: null,
    changedKeys: ['checkout.new'],
    flags: [FLAG],
}

describe('H05 flags batch evaluation schemas', () => {
    it('bounds batch size and validates item shapes', () => {
        expect(RUNTIME_FLAG_EVALUATE_BATCH_MAX_ITEMS).toBe(100)
        expect(
            runtimeFlagEvaluateBatchInputSchema.safeParse({ items: [] }).success
        ).toBe(false)
        expect(
            runtimeFlagEvaluateBatchInputSchema.safeParse({
                items: Array.from({ length: 101 }, () => ({
                    key: 'checkout.new',
                    fallback: false,
                })),
            }).success
        ).toBe(false)
        expect(
            runtimeFlagEvaluateBatchInputSchema.safeParse({
                items: [{ key: 'INVALID KEY', fallback: false }],
            }).success
        ).toBe(true)
        expect(
            runtimeFlagEvaluateBatchInputSchema.safeParse({
                items: [{ key: 'k'.repeat(121), fallback: false }],
            }).success
        ).toBe(false)
        expect(
            runtimeFlagEvaluateBatchInputSchema.safeParse({
                items: [{ key: 'checkout.new', fallback: { nested: true } }],
                subjectId: '  subject-1  ',
            })
        ).toMatchObject({
            success: true,
            data: {
                subjectId: 'subject-1',
                items: [{ key: 'checkout.new', fallback: { nested: true } }],
            },
        })
    })

    it('accepts deterministic ordered results with partial per-item errors', () => {
        const output = runtimeFlagEvaluateBatchOutputSchema.parse({
            etag: 'v1',
            version: 'v1',
            generatedAt: NOW,
            subjectId: 'subject-1',
            results: [
                {
                    index: 0,
                    key: 'checkout.new',
                    ok: true,
                    evaluation: {
                        key: 'checkout.new',
                        value: true,
                        kind: 'boolean',
                        source: 'flag',
                        reason: 'matched',
                        flagId: 'flag_1',
                        scopeKind: 'platform',
                    },
                },
                {
                    index: 1,
                    key: 'Bad Key',
                    ok: false,
                    error: {
                        code: 'INVALID_ARGUMENT',
                        reason: 'invalid_flag_key',
                        message: 'bad key',
                    },
                },
            ],
        })
        expect(output.results).toHaveLength(2)
        expect(output.results[1]).toMatchObject({
            ok: false,
            error: { reason: 'invalid_flag_key' },
        })
        expect(
            runtimeFlagEvaluateBatchOutputSchema.safeParse({
                etag: 'v1',
                version: 'v1',
                generatedAt: NOW,
                subjectId: null,
                results: [
                    {
                        index: 0,
                        key: 'x',
                        ok: false,
                        error: {
                            code: 'UNKNOWN',
                            reason: 'invalid_flag_key',
                            message: 'x',
                        },
                    },
                ],
            }).success
        ).toBe(false)
    })
})

describe('H05 flags history and watchPoll schemas', () => {
    it('bounds history queries and pages', () => {
        expect(runtimeFlagHistoryQuerySchema.parse({})).toEqual({
            limit: 50,
        })
        expect(
            runtimeFlagHistoryQuerySchema.safeParse({ limit: 101 }).success
        ).toBe(false)
        expect(
            runtimeFlagHistoryQuerySchema.safeParse({
                subjectId: 'x'.repeat(201),
            }).success
        ).toBe(false)
        expect(
            runtimeFlagHistoryPageSchema.parse({
                events: [
                    {
                        ...EVENT,
                        sequence: 1,
                        cursor: 'wcur_abcdefgh1234',
                        lastModified: NOW,
                    },
                ],
                nextCursor: 'wcur_abcdefgh1234',
                hasMore: false,
                retentionFrom: '2025-12-25T00:00:00.000Z',
                generatedAt: NOW,
            })
        ).toMatchObject({ events: [{ sequence: 1, version: 'v1' }] })
    })

    it('bounds watchPoll query and typed 304/200 responses', () => {
        expect(runtimeFlagWatchPollQuerySchema.parse({})).toEqual({
            waitMs: 0,
        })
        expect(
            runtimeFlagWatchPollQuerySchema.safeParse({ waitMs: 30_001 })
                .success
        ).toBe(false)
        expect(
            runtimeFlagWatchPollResponseSchema.parse({
                httpStatus: 304,
                notModified: true,
                timedOut: true,
                cursor: 'wcur_abcdefgh1234',
                version: 'v1',
                etag: 'v1',
                lastModified: NOW,
            })
        ).toMatchObject({ httpStatus: 304, timedOut: true })
        expect(
            runtimeFlagWatchPollResponseSchema.parse({
                httpStatus: 200,
                notModified: false,
                timedOut: false,
                cursor: 'wcur_abcdefgh1234',
                version: 'v1',
                etag: 'v1',
                lastModified: NOW,
                event: {
                    ...EVENT,
                    sequence: 1,
                    cursor: 'wcur_abcdefgh1234',
                    lastModified: NOW,
                },
                snapshot: {
                    version: 'v1',
                    etag: 'v1',
                    generatedAt: NOW,
                    subjectId: null,
                    flags: [FLAG],
                },
                changedKeys: ['checkout.new'],
            })
        ).toMatchObject({ httpStatus: 200, version: 'v1' })
    })
})

describe('H05 flags registry and routes', () => {
    it('registers flags procedures with exact metadata', () => {
        expect(FLAGS_H05_PROCEDURE_REGISTRY_ADDITIONS).toEqual([
            {
                id: 'flags.history',
                method: 'GET',
                path: '/v1/flags/history',
                action: 'flags.history',
                feature: 'flags',
                scope: 'flags.read',
                servedBy: 'runtime',
            },
            {
                id: 'flags.watchPoll',
                method: 'GET',
                path: '/v1/flags/watch/poll',
                action: 'flags.watchPoll',
                feature: 'flags',
                scope: 'flags.read',
                servedBy: 'runtime',
            },
            {
                id: 'flags.evaluateBatch',
                method: 'POST',
                path: '/v1/flags/evaluate-batch',
                action: 'flags.evaluateBatch',
                feature: 'flags',
                scope: 'flags.read',
                servedBy: 'runtime',
                mutation: true,
            },
        ])
        expect(Object.keys(runtimeFlagsContract)).toEqual(
            expect.arrayContaining([
                'snapshot',
                'evaluate',
                'watch',
                'history',
                'watchPoll',
                'evaluateBatch',
            ])
        )
    })

    it('exposes the flags domain routes and runtime OpenAPI paths', async () => {
        const generator = new OpenAPIGenerator({
            converters: [new ZodToJsonSchemaConverter()],
        })
        const domainDoc = (await generator.generate(
            oc.router({
                flagsHistory: domainAppFlagsHistoryContract,
                flagsWatchPoll: domainAppFlagsWatchPollContract,
                flagsEvaluateBatch: domainAppFlagsEvaluateBatchContract,
            }),
            { base: { info: { title: 'test', version: '1' } } }
        )) as unknown as Record<string, any>
        expect(
            domainDoc.paths['/app/v1/runtime/flags/history']?.get
        ).toBeDefined()
        expect(
            domainDoc.paths['/app/v1/runtime/flags/watch/poll']?.get
        ).toBeDefined()
        expect(
            domainDoc.paths['/app/v1/runtime/flags/evaluate-batch']?.post
        ).toBeDefined()
        const runtimeDoc = (await generator.generate(
            oc.router({ flags: runtimeFlagsContract }),
            { base: { info: { title: 'test', version: '1' } } }
        )) as unknown as Record<string, any>
        expect(runtimeDoc.paths['/v1/flags/history']?.get).toBeDefined()
        expect(runtimeDoc.paths['/v1/flags/watch/poll']?.get).toBeDefined()
        expect(runtimeDoc.paths['/v1/flags/evaluate-batch']?.post).toBeDefined()
    })
})

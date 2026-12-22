import { oc } from '@orpc/contract'
import { OpenAPIGenerator } from '@orpc/openapi'
import { ZodToJsonSchemaConverter } from '@orpc/zod'
import { describe, expect, it } from 'vitest'

import {
    CONFIG_H05_PROCEDURE_REGISTRY_ADDITIONS,
    RUNTIME_IF_MODIFIED_SINCE_HEADER,
    RUNTIME_IF_NONE_MATCH_HEADER,
    RUNTIME_WATCH_CURSOR_PREFIX,
    RUNTIME_WATCH_HISTORY_LIMIT_DEFAULT,
    RUNTIME_WATCH_HISTORY_LIMIT_MAX,
    RUNTIME_WATCH_POLL_WAIT_MAX_MS,
    domainAppConfigHistoryContract,
    domainAppConfigWatchPollContract,
    etagMatchesIfNoneMatch,
    evaluateConditionalNotModified,
    ifModifiedSinceMatches,
    isOpaqueWatchCursorId,
    normalizeEntityTag,
    parseHttpDate,
    parseIfNoneMatchHeader,
    runtimeConfigContract,
    runtimeConfigHistoryPageSchema,
    runtimeConfigHistoryQuerySchema,
    runtimeConfigWatchPollQuerySchema,
    runtimeConfigWatchPollResponseSchema,
} from '../../index'

const NOW = '2026-01-01T00:00:00.000Z'
const EVENT = {
    revision: 'rev_1',
    etag: '"rev_1"',
    updatedAt: NOW,
    changedKeys: ['LOG_LEVEL'],
    env: { LOG_LEVEL: 'info' },
    settings: { logLevel: 'info' },
    redactedKeys: [],
}

describe('H05 config conditional helpers', () => {
    it('freezes header, cursor and wait vocabulary', () => {
        expect(RUNTIME_IF_NONE_MATCH_HEADER).toBe('if-none-match')
        expect(RUNTIME_IF_MODIFIED_SINCE_HEADER).toBe('if-modified-since')
        expect(RUNTIME_WATCH_CURSOR_PREFIX).toBe('wcur_')
        expect(RUNTIME_WATCH_HISTORY_LIMIT_DEFAULT).toBe(50)
        expect(RUNTIME_WATCH_HISTORY_LIMIT_MAX).toBe(100)
        expect(RUNTIME_WATCH_POLL_WAIT_MAX_MS).toBe(30_000)
        expect(isOpaqueWatchCursorId('wcur_abcdefgh1234')).toBe(true)
        expect(isOpaqueWatchCursorId('config_deadbeef_1')).toBe(false)
        expect(isOpaqueWatchCursorId('wcur_short')).toBe(false)
    })

    it('parses and matches strong, weak, list and wildcard ETags', () => {
        expect(normalizeEntityTag('W/"abc"')).toBe('abc')
        expect(normalizeEntityTag('"abc"')).toBe('abc')
        expect(normalizeEntityTag('abc')).toBe('abc')
        expect(parseIfNoneMatchHeader('"a", W/"b", *')).toEqual([
            '"a"',
            'W/"b"',
            '*',
        ])
        expect(parseIfNoneMatchHeader('"a,b", "c"')).toEqual(['"a,b"', '"c"'])
        expect(etagMatchesIfNoneMatch('"rev_1"', '"rev_1"')).toBe(true)
        expect(etagMatchesIfNoneMatch('"rev_1"', 'W/"rev_1"')).toBe(true)
        expect(etagMatchesIfNoneMatch('"rev_1"', '"other", W/"rev_1"')).toBe(
            true
        )
        expect(etagMatchesIfNoneMatch('"rev_1"', '*')).toBe(true)
        expect(etagMatchesIfNoneMatch('rev_1', 'rev_1')).toBe(true)
        expect(etagMatchesIfNoneMatch('"rev_1"', '"rev_2"')).toBe(false)
        expect(etagMatchesIfNoneMatch('"rev_1"', '')).toBe(false)
        expect(etagMatchesIfNoneMatch('', '*')).toBe(true)
    })

    it('parses HTTP dates and ignores malformed If-Modified-Since values', () => {
        expect(
            parseHttpDate('Thu, 01 Jan 2026 00:00:00 GMT')?.toISOString()
        ).toBe(NOW)
        expect(parseHttpDate(NOW)?.toISOString()).toBe(NOW)
        expect(parseHttpDate('not-a-date')).toBeNull()
        expect(
            ifModifiedSinceMatches(
                '2026-01-01T00:00:00.900Z',
                'Thu, 01 Jan 2026 00:00:00 GMT'
            )
        ).toBe(true)
        expect(
            ifModifiedSinceMatches(
                '2026-01-01T00:00:01.000Z',
                'Thu, 01 Jan 2026 00:00:00 GMT'
            )
        ).toBe(false)
        expect(
            ifModifiedSinceMatches(NOW, 'Thu, 01 Jan 2026 00:00:00 GMT')
        ).toBe(true)
        expect(
            ifModifiedSinceMatches(NOW, 'Wed, 31 Dec 2025 23:59:59 GMT')
        ).toBe(false)
        expect(ifModifiedSinceMatches(NOW, 'garbage')).toBe(false)
    })

    it('gives If-None-Match precedence over If-Modified-Since', () => {
        expect(
            evaluateConditionalNotModified({
                etag: '"rev_1"',
                lastModified: NOW,
                ifNoneMatch: '"rev_2"',
                ifModifiedSince: 'Thu, 01 Jan 2026 00:00:00 GMT',
            })
        ).toBe(false)
        expect(
            evaluateConditionalNotModified({
                etag: '"rev_1"',
                lastModified: NOW,
                ifNoneMatch: '"rev_1"',
                ifModifiedSince: 'Wed, 31 Dec 2025 23:59:59 GMT',
            })
        ).toBe(true)
        expect(
            evaluateConditionalNotModified({
                etag: '"rev_1"',
                lastModified: NOW,
                ifModifiedSince: 'Thu, 01 Jan 2026 00:00:00 GMT',
            })
        ).toBe(true)
        expect(
            evaluateConditionalNotModified({
                etag: '"rev_1"',
                lastModified: NOW,
                ifModifiedSince: 'garbage',
            })
        ).toBe(false)
        expect(
            evaluateConditionalNotModified({
                etag: '"rev_1"',
                lastModified: NOW,
                ifNoneMatch: '   ',
                ifModifiedSince: 'Thu, 01 Jan 2026 00:00:00 GMT',
            })
        ).toBe(true)
    })
})

describe('H05 config schemas and routes', () => {
    it('bounds history queries and events', () => {
        expect(runtimeConfigHistoryQuerySchema.parse({})).toEqual({
            limit: 50,
        })
        expect(
            runtimeConfigHistoryQuerySchema.safeParse({ limit: 0 }).success
        ).toBe(false)
        expect(
            runtimeConfigHistoryQuerySchema.safeParse({ limit: 101 }).success
        ).toBe(false)
        expect(
            runtimeConfigHistoryQuerySchema.safeParse({
                after: 'x'.repeat(513),
            }).success
        ).toBe(false)
        const page = runtimeConfigHistoryPageSchema.parse({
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
        expect(page.events[0]).toMatchObject({ sequence: 1, revision: 'rev_1' })
    })

    it('bounds conditional long-poll query and response shapes', () => {
        expect(runtimeConfigWatchPollQuerySchema.parse({})).toEqual({
            waitMs: 0,
        })
        expect(
            runtimeConfigWatchPollQuerySchema.safeParse({ waitMs: 30_001 })
                .success
        ).toBe(false)
        expect(
            runtimeConfigWatchPollQuerySchema.safeParse({
                ifNoneMatch: 'x'.repeat(513),
            }).success
        ).toBe(false)
        expect(
            runtimeConfigWatchPollQuerySchema.safeParse({
                ifModifiedSince: 'x'.repeat(65),
            }).success
        ).toBe(false)
        expect(
            runtimeConfigWatchPollResponseSchema.parse({
                httpStatus: 304,
                notModified: true,
                timedOut: false,
                cursor: 'wcur_abcdefgh1234',
                revision: 'rev_1',
                etag: '"rev_1"',
                lastModified: NOW,
            })
        ).toMatchObject({ httpStatus: 304, notModified: true })
        expect(
            runtimeConfigWatchPollResponseSchema.parse({
                httpStatus: 200,
                notModified: false,
                timedOut: false,
                cursor: 'wcur_abcdefgh1234',
                revision: 'rev_1',
                etag: '"rev_1"',
                lastModified: NOW,
                event: {
                    ...EVENT,
                    sequence: 1,
                    cursor: 'wcur_abcdefgh1234',
                    lastModified: NOW,
                },
                snapshot: {
                    revision: 'rev_1',
                    etag: '"rev_1"',
                    updatedAt: NOW,
                    env: {},
                    settings: {},
                    redactedKeys: [],
                },
                changedKeys: ['LOG_LEVEL'],
            })
        ).toMatchObject({ httpStatus: 200, changedKeys: ['LOG_LEVEL'] })
        expect(
            runtimeConfigWatchPollResponseSchema.safeParse({
                httpStatus: 201,
                notModified: false,
                timedOut: false,
                cursor: 'c',
                revision: 'r',
                etag: 'e',
                lastModified: NOW,
            }).success
        ).toBe(false)
    })

    it('registers H05 config procedures with exact metadata', () => {
        expect(CONFIG_H05_PROCEDURE_REGISTRY_ADDITIONS).toEqual([
            {
                id: 'config.history',
                method: 'GET',
                path: '/v1/config/history',
                action: 'config.history',
                feature: 'config',
                scope: 'config.read',
                servedBy: 'runtime',
            },
            {
                id: 'config.watchPoll',
                method: 'GET',
                path: '/v1/config/watch/poll',
                action: 'config.watchPoll',
                feature: 'config',
                scope: 'config.read',
                servedBy: 'runtime',
            },
        ])
        expect(Object.keys(runtimeConfigContract)).toEqual(
            expect.arrayContaining(['get', 'watch', 'history', 'watchPoll'])
        )
    })

    it('exposes the config domain routes with runtime error contracts', async () => {
        const generator = new OpenAPIGenerator({
            converters: [new ZodToJsonSchemaConverter()],
        })
        const domainDoc = (await generator.generate(
            oc.router({
                configHistory: domainAppConfigHistoryContract,
                configWatchPoll: domainAppConfigWatchPollContract,
            }),
            { base: { info: { title: 'test', version: '1' } } }
        )) as unknown as Record<string, any>
        expect(
            domainDoc.paths['/app/v1/runtime/config/history']?.get
        ).toBeDefined()
        expect(
            domainDoc.paths['/app/v1/runtime/config/watch/poll']?.get
        ).toBeDefined()
        const runtimeDoc = (await generator.generate(
            oc.router({ config: runtimeConfigContract }),
            { base: { info: { title: 'test', version: '1' } } }
        )) as unknown as Record<string, any>
        expect(runtimeDoc.paths['/v1/config/history']?.get).toBeDefined()
        expect(runtimeDoc.paths['/v1/config/watch/poll']?.get).toBeDefined()
    })
})

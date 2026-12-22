import { oc } from '@orpc/contract'
import { OpenAPIGenerator } from '@orpc/openapi'
import { ZodToJsonSchemaConverter } from '@orpc/zod'
import { describe, expect, it } from 'vitest'

import {
    RUNTIME_LOG_TAIL_DEFAULT_BUFFER,
    RUNTIME_LOG_TAIL_DEFAULT_TAIL,
    RUNTIME_LOG_TAIL_FIELD_SELECTOR_MAX_COUNT,
    RUNTIME_LOG_TAIL_MAX_BUFFER,
    RUNTIME_LOG_TAIL_MAX_TAIL,
    parseRuntimeLogTailFieldSelectors,
    runtimeLogLevelSchema,
    runtimeLogLineSchema,
    runtimeLogQueryContract,
    runtimeLogStreamContract,
    runtimeLogStreamQuerySchema,
    runtimeLogTailEndEventSchema,
    runtimeLogTailErrorEventSchema,
    runtimeLogTailEventSchema,
    runtimeLogTailLineEventSchema,
    runtimeLogTailLineSchema,
    runtimeLogTailQuerySchema,
    runtimeLogsContract,
    runtimeLogsTailContract,
    runtimeLogsHistoryContract,
    runtimeLogsHistoryStreamContract,
    runtimeLogsEmitContract,
} from './index'
import { LOGS_H05_PROCEDURE_REGISTRY_ADDITIONS } from './registry'

const generator = new OpenAPIGenerator({
    converters: [new ZodToJsonSchemaConverter()],
})

const NOW = '2026-01-01T00:00:00.000Z'

describe('logs.tail contract', () => {
    it('adds tail to the logs router without disturbing existing procedures', () => {
        expect(runtimeLogsContract.query).toEqual(runtimeLogQueryContract)
        expect(runtimeLogsContract.stream).toEqual(runtimeLogStreamContract)
        expect(runtimeLogsContract.emit).toEqual(runtimeLogsEmitContract)
        expect(runtimeLogsContract.history).toEqual(runtimeLogsHistoryContract)
        expect(runtimeLogsContract.historyStream).toEqual(
            runtimeLogsHistoryStreamContract
        )
        expect(runtimeLogsContract.tail).toEqual(runtimeLogsTailContract)
        expect(runtimeLogStreamQuerySchema.parse({})).toEqual({
            tail: 200,
            follow: true,
        })
        expect(
            runtimeLogLineSchema.safeParse({
                id: '1',
                containerId: 'c1',
                containerName: 'api',
                at: NOW,
                stream: 'stdout',
                level: 'info',
                text: 'hello',
            }).success
        ).toBe(true)
        expect(runtimeLogLevelSchema.options).toEqual(['info', 'warn', 'error'])
    })

    it('exposes GET /v1/logs/tail with the registry addition', async () => {
        expect(LOGS_H05_PROCEDURE_REGISTRY_ADDITIONS).toEqual([
            {
                id: 'logs.tail',
                method: 'GET',
                path: '/v1/logs/tail',
                action: 'logs.tail',
                feature: 'logs',
                scope: 'logs.read',
                servedBy: 'agent',
                stream: true,
            },
        ])
        const document = (await generator.generate(
            oc.router({ logs: runtimeLogsContract }),
            {
                base: { info: { title: 'Deployer runtime', version: '1' } },
            }
        )) as unknown as { readonly paths: Record<string, unknown> }
        expect(Object.keys(document.paths)).toContain('/v1/logs/tail')
    })

    it('defaults tail queries and accepts every mode, level, stream and filter', () => {
        expect(runtimeLogTailQuerySchema.parse({})).toEqual({
            mode: 'structured',
            tail: RUNTIME_LOG_TAIL_DEFAULT_TAIL,
            follow: true,
        })
        expect(
            runtimeLogTailQuerySchema.parse({ follow: 'false' }).follow
        ).toBe(false)
        expect(runtimeLogTailQuerySchema.parse({ follow: 'true' }).follow).toBe(
            true
        )
        for (const mode of ['text', 'structured', 'json', 'fields']) {
            expect(runtimeLogTailQuerySchema.parse({ mode }).mode).toBe(mode)
        }
        for (const level of [
            'trace',
            'debug',
            'info',
            'warn',
            'error',
            'fatal',
        ]) {
            expect(runtimeLogTailQuerySchema.parse({ level }).level).toBe(level)
        }
        const parsed = runtimeLogTailQuerySchema.parse({
            mode: 'fields',
            level: 'debug',
            stream: 'stderr',
            text: '  boom  ',
            fields: 'user.id, request.method, items[0].name',
            after: 'tail_cursor',
            since: NOW,
            until: '2026-01-01T01:00:00.000Z',
            tail: 50,
            follow: false,
            maxBuffer: 25,
        })
        expect(parsed).toMatchObject({
            mode: 'fields',
            level: 'debug',
            stream: 'stderr',
            text: 'boom',
            fields: 'user.id, request.method, items[0].name',
            after: 'tail_cursor',
            since: new Date(NOW),
            until: new Date('2026-01-01T01:00:00.000Z'),
            tail: 50,
            follow: false,
            maxBuffer: 25,
        })
    })

    it('bounds every query field and validates field selectors', () => {
        expect(
            runtimeLogTailQuerySchema.safeParse({ mode: 'yaml' }).success
        ).toBe(false)
        expect(
            runtimeLogTailQuerySchema.safeParse({ level: 'notice' }).success
        ).toBe(false)
        expect(
            runtimeLogTailQuerySchema.safeParse({ stream: 'stdin' }).success
        ).toBe(false)
        expect(
            runtimeLogTailQuerySchema.safeParse({ text: 'x'.repeat(513) })
                .success
        ).toBe(false)
        expect(
            runtimeLogTailQuerySchema.safeParse({ text: '   ' }).success
        ).toBe(false)
        expect(runtimeLogTailQuerySchema.safeParse({ after: '' }).success).toBe(
            false
        )
        expect(
            runtimeLogTailQuerySchema.safeParse({ after: 'x'.repeat(513) })
                .success
        ).toBe(false)
        expect(runtimeLogTailQuerySchema.safeParse({ tail: -1 }).success).toBe(
            false
        )
        expect(
            runtimeLogTailQuerySchema.safeParse({
                tail: RUNTIME_LOG_TAIL_MAX_TAIL + 1,
            }).success
        ).toBe(false)
        expect(
            runtimeLogTailQuerySchema.safeParse({ maxBuffer: 0 }).success
        ).toBe(false)
        expect(
            runtimeLogTailQuerySchema.safeParse({
                maxBuffer: RUNTIME_LOG_TAIL_MAX_BUFFER + 1,
            }).success
        ).toBe(false)
        expect(
            runtimeLogTailQuerySchema.safeParse({ fields: 'user..id' }).success
        ).toBe(false)
        expect(
            runtimeLogTailQuerySchema.safeParse({ fields: 'bad path' }).success
        ).toBe(false)
        const tooMany = Array.from(
            { length: RUNTIME_LOG_TAIL_FIELD_SELECTOR_MAX_COUNT + 1 },
            (_, index) => `field${String(index)}`
        ).join(',')
        expect(
            runtimeLogTailQuerySchema.safeParse({ fields: tooMany }).success
        ).toBe(false)
        expect(parseRuntimeLogTailFieldSelectors('a.b[0], c')).toEqual([
            'a.b[0]',
            'c',
        ])
        expect(parseRuntimeLogTailFieldSelectors('')).toBeNull()
        expect(RUNTIME_LOG_TAIL_DEFAULT_BUFFER).toBe(1000)
    })

    it('accepts line, error and end events in the discriminated union', () => {
        const line = {
            id: 'c1:2026-01-01T00:00:00.000Z:0',
            cursor: 'tail_cursor',
            at: NOW,
            containerId: 'c1',
            containerName: 'api-1',
            source: 'docker',
            stream: 'stdout',
            level: 'debug',
            format: 'structured',
            message: 'hello',
            fields: { user: { id: 'u1' } },
        }
        expect(runtimeLogTailLineSchema.parse(line)).toMatchObject(line)
        expect(
            runtimeLogTailLineEventSchema.parse({ type: 'line', line })
        ).toMatchObject({ type: 'line' })
        expect(
            runtimeLogTailErrorEventSchema.parse({
                type: 'error',
                code: 'log_stream_failed',
                message: 'upstream failed',
                reason: 'source_stream_failed',
                retryable: true,
                details: { dependency: 'docker-engine' },
            })
        ).toMatchObject({ type: 'error', code: 'log_stream_failed' })
        expect(
            runtimeLogTailEndEventSchema.parse({
                type: 'end',
                cursor: null,
                reason: 'until_reached',
                at: NOW,
            })
        ).toMatchObject({ type: 'end', reason: 'until_reached' })
        expect(
            runtimeLogTailEventSchema.safeParse({ type: 'other' }).success
        ).toBe(false)
        expect(
            runtimeLogTailErrorEventSchema.safeParse({
                type: 'error',
                code: 'unknown',
                message: 'x',
                retryable: false,
            }).success
        ).toBe(false)
    })
})

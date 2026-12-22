import { Effect } from 'effect'
import { describe, expect, it, vi } from 'vitest'

import type {
    RuntimeConfigSnapshot,
    RuntimeConfigWatchEvent,
} from '@deployer/runtime-app-contracts'

import { NodeState } from '../../node/services/node-state/node-state.service'

import {
    RuntimeConfigPreconditionError,
    RuntimeConfigService,
    checkConfigIfMatch,
    configConditionalNotModified,
    etagMatchesIfNoneMatch,
    sanitizeConfigSnapshot,
    sanitizeConfigWatchEvent,
} from './runtime-config.service'
import {
    RuntimeDomainGateway,
    RuntimeDomainNotFoundError,
    RuntimeDomainUnavailableError,
    type RuntimeDomainCall,
    type RuntimeDomainGatewayShape,
    type RuntimeDomainWatchChunk,
} from './runtime-domain-gateway.service'

const ORG_ID = '11111111-1111-4111-8111-111111111111'
const ENV_ID = '22222222-2222-4222-8222-222222222222'

const call = (
    overrides: Partial<RuntimeDomainCall> = {}
): RuntimeDomainCall => ({
    workload: {
        workloadId: 'wl_1',
        serviceId: 'svc_1',
        deploymentId: 'dep_1',
        projectId: 'prj_1',
        environment: 'production',
        organizationId: ORG_ID,
        environmentId: ENV_ID,
        node: 'node_a',
        scopes: ['config.read'],
        expiresAt: 4_102_444_800_000,
    },
    requestId: 'req_1',
    ...overrides,
})

const snapshot: RuntimeConfigSnapshot = {
    revision: 'rev_1',
    etag: 'etag-1',
    updatedAt: '2026-01-01T00:00:00.000Z',
    env: {
        NODE_ENV: 'production',
        API_TOKEN: 'env-token-secret',
        DATABASE_URL: 'postgres://user:pass@db/app',
        PUBLIC_FLAG: 'visible',
    },
    settings: {
        logLevel: 'info',
        nested: {
            apiKey: 'settings-api-key-secret',
            keep: 1,
            deeper: {
                password: 'settings-password-secret',
                dsn: 'postgres://secret-dsn',
                host: 'db.internal',
            },
        },
        webhookUrl: 'https://hooks.example/secret',
        authorization: 'Bearer secret-auth',
        list: [{ credential: 'list-credential-secret', safe: 'yes' }],
        enabled: true,
    },
    redactedKeys: ['EXISTING_KEY', 'API_TOKEN'],
}

const watchEvent: RuntimeConfigWatchEvent = {
    revision: 'rev_2',
    etag: 'etag-2',
    updatedAt: '2026-01-01T00:00:01.000Z',
    changedKeys: ['API_TOKEN', 'LOG_LEVEL'],
    env: {
        API_TOKEN: 'event-token-secret',
        LOG_LEVEL: 'debug',
    },
    settings: {
        logLevel: 'debug',
        nested: {
            privateKey: 'event-private-key',
            visible: true,
        },
    },
    redactedKeys: ['PRIOR'],
}

const fakeNodeState = {
    state: () => Effect.succeed({ config: null }),
} as never

async function runWithGateway<A, E>(
    effect: Effect.Effect<A, E, RuntimeDomainGateway | NodeState>,
    gateway: Partial<RuntimeDomainGatewayShape>
): Promise<A> {
    return Effect.runPromise(
        effect.pipe(
            Effect.provideService(RuntimeDomainGateway, gateway as never),
            Effect.provideService(NodeState, fakeNodeState)
        )
    )
}

async function failWithGateway<A, E>(
    effect: Effect.Effect<A, E, RuntimeDomainGateway | NodeState>,
    gateway: Partial<RuntimeDomainGatewayShape>
): Promise<E> {
    return Effect.runPromise(
        Effect.flip(effect).pipe(
            Effect.provideService(RuntimeDomainGateway, gateway as never),
            Effect.provideService(NodeState, fakeNodeState)
        ) as Effect.Effect<E>
    )
}

async function collect<T>(iterable: AsyncIterable<T>): Promise<T[]> {
    const values: T[] = []
    for await (const value of iterable) values.push(value)
    return values
}

describe('config sanitization helpers', () => {
    it('sanitizes snapshots recursively, adds sorted redacted keys and never mutates input', () => {
        const before = JSON.stringify(snapshot)
        const sanitized = sanitizeConfigSnapshot(snapshot)

        expect(JSON.stringify(snapshot)).toBe(before)
        expect(sanitized).not.toBe(snapshot)
        expect(sanitized.revision).toBe(snapshot.revision)
        expect(sanitized.etag).toBe(snapshot.etag)
        expect(sanitized.updatedAt).toBe(snapshot.updatedAt)
        expect(sanitized.env).toEqual({
            NODE_ENV: 'production',
            PUBLIC_FLAG: 'visible',
        })
        expect(sanitized.settings).toEqual({
            logLevel: 'info',
            nested: {
                keep: 1,
                deeper: {
                    host: 'db.internal',
                },
            },
            list: [{ safe: 'yes' }],
            enabled: true,
        })
        expect(sanitized.redactedKeys).toEqual(
            [
                'API_TOKEN',
                'DATABASE_URL',
                'EXISTING_KEY',
                'authorization',
                'list.0.credential',
                'nested.apiKey',
                'nested.deeper.dsn',
                'nested.deeper.password',
                'webhookUrl',
            ].sort()
        )
        expect(snapshot.env.API_TOKEN).toBe('env-token-secret')
        expect(
            (snapshot.settings.nested as Record<string, unknown>).apiKey
        ).toBe('settings-api-key-secret')
    })

    it('sanitizes watch events while preserving revision metadata and changed keys', () => {
        const before = JSON.stringify(watchEvent)
        const sanitized = sanitizeConfigWatchEvent(watchEvent)

        expect(JSON.stringify(watchEvent)).toBe(before)
        expect(sanitized.revision).toBe(watchEvent.revision)
        expect(sanitized.etag).toBe(watchEvent.etag)
        expect(sanitized.updatedAt).toBe(watchEvent.updatedAt)
        expect(sanitized.changedKeys).toEqual(watchEvent.changedKeys)
        expect(sanitized.env).toEqual({ LOG_LEVEL: 'debug' })
        expect(sanitized.settings).toEqual({
            logLevel: 'debug',
            nested: { visible: true },
        })
        expect(sanitized.redactedKeys).toEqual(
            ['API_TOKEN', 'PRIOR', 'nested.privateKey'].sort()
        )
        expect(sanitized.changedKeys).not.toBe(watchEvent.changedKeys)
        expect(sanitized.env).not.toBe(watchEvent.env)
    })

    it('checks If-Match values exactly after trimming', () => {
        expect(() => {
            checkConfigIfMatch(snapshot, undefined)
        }).not.toThrow()
        expect(() => {
            checkConfigIfMatch(snapshot, null)
        }).not.toThrow()
        expect(() => {
            checkConfigIfMatch(snapshot, '')
        }).not.toThrow()
        expect(() => {
            checkConfigIfMatch(snapshot, '   ')
        }).not.toThrow()
        expect(() => {
            checkConfigIfMatch(snapshot, ' etag-1 ')
        }).not.toThrow()
        expect(() => {
            checkConfigIfMatch(snapshot, 'etag-2')
        }).toThrow(RuntimeConfigPreconditionError)
        try {
            checkConfigIfMatch(snapshot, 'W/"etag-1"')
            throw new Error('expected mismatch')
        } catch (error) {
            expect(error).toBeInstanceOf(RuntimeConfigPreconditionError)
            expect(error).toMatchObject({
                code: 'ETAG_MISMATCH',
                reason: 'etag_mismatch',
            })
        }
    })

    it('evaluates config conditional headers with ETag precedence and HTTP-date matching', () => {
        const lastModified = '2026-01-01T00:00:00.500Z'
        expect(etagMatchesIfNoneMatch('"rev_1"', 'W/"rev_1"')).toBe(true)
        expect(etagMatchesIfNoneMatch('"rev_1"', '"x", *')).toBe(true)
        expect(
            configConditionalNotModified({
                etag: '"rev_1"',
                lastModified,
                ifNoneMatch: '"rev_1"',
            })
        ).toBe(true)
        expect(
            configConditionalNotModified({
                etag: '"rev_1"',
                lastModified,
                ifNoneMatch: '"rev_2"',
                ifModifiedSince: 'Thu, 01 Jan 2026 00:00:00 GMT',
            })
        ).toBe(false)
        expect(
            configConditionalNotModified({
                etag: '"rev_1"',
                lastModified,
                ifModifiedSince: 'Thu, 01 Jan 2026 00:00:00 GMT',
            })
        ).toBe(true)
        expect(
            configConditionalNotModified({
                etag: '"rev_1"',
                lastModified,
                ifModifiedSince: 'garbage',
            })
        ).toBe(false)
    })
})

describe('RuntimeConfigService', () => {
    it('gets a config snapshot and defensively strips injected secrets', async () => {
        const getConfig = vi.fn(() => Effect.succeed(snapshot))
        const service = new RuntimeConfigService.live()
        const domainCall = call()

        const result = await runWithGateway(service.get(domainCall), {
            getConfig,
        })

        expect(getConfig).toHaveBeenCalledWith(domainCall)
        expect(result.env).toEqual({
            NODE_ENV: 'production',
            PUBLIC_FLAG: 'visible',
        })
        expect(JSON.stringify(result)).not.toContain('env-token-secret')
        expect(JSON.stringify(result)).not.toContain('settings-password-secret')
        expect(JSON.stringify(result)).not.toContain('postgres://')
        expect(result.redactedKeys).toContain('DATABASE_URL')
        expect(result.redactedKeys).toContain('nested.deeper.password')
    })

    it('propagates gateway errors from get', async () => {
        const failure = new RuntimeDomainUnavailableError(
            'runtime',
            'domain_unavailable',
            503
        )
        const service = new RuntimeConfigService.live()
        const error = await failWithGateway(service.get(call()), {
            getConfig: () => Effect.fail(failure),
        })
        expect(error).toBe(failure)
        expect(error).toMatchObject({
            code: 'DOMAIN_UNAVAILABLE',
            reason: 'domain_unavailable',
            status: 503,
        })
    })

    it('sanitizes watch events, preserves cursors and order, and passes the cursor to the gateway', async () => {
        const watchConfig = vi.fn(
            (
                _call: RuntimeDomainCall,
                _after?: string
            ): Effect.Effect<
                AsyncIterable<RuntimeDomainWatchChunk<RuntimeConfigWatchEvent>>
            > =>
                Effect.succeed(
                    (async function* () {
                        await Promise.resolve()
                        yield { cursor: 'cursor_1', event: watchEvent }
                        yield {
                            cursor: 'cursor_2',
                            event: {
                                ...watchEvent,
                                revision: 'rev_3',
                                env: { LOG_LEVEL: 'warn' },
                                settings: {},
                                redactedKeys: [],
                            },
                        }
                    })()
                )
        )
        const service = new RuntimeConfigService.live()
        const domainCall = call()
        const iterable = await runWithGateway(
            service.watch(domainCall, 'after_1'),
            { watchConfig }
        )
        const chunks = await collect(iterable)

        expect(watchConfig).toHaveBeenCalledWith(domainCall, 'after_1')
        expect(chunks.map((chunk) => chunk.cursor)).toEqual([
            'cursor_1',
            'cursor_2',
        ])
        expect(chunks[0]?.event.revision).toBe('rev_2')
        expect(chunks[0]?.event.env).toEqual({ LOG_LEVEL: 'debug' })
        expect(chunks[0]?.event.settings).toEqual({
            logLevel: 'debug',
            nested: { visible: true },
        })
        expect(chunks[0]?.event.redactedKeys).toContain('nested.privateKey')
        expect(JSON.stringify(chunks)).not.toContain('event-token-secret')
        expect(JSON.stringify(chunks)).not.toContain('event-private-key')
        expect(chunks[1]?.event.revision).toBe('rev_3')
    })

    it('propagates gateway errors from watch', async () => {
        const failure = new RuntimeDomainNotFoundError('runtime')
        const service = new RuntimeConfigService.live()
        const error = await failWithGateway(service.watch(call()), {
            watchConfig: () => Effect.fail(failure),
        })
        expect(error).toBe(failure)
    })
})

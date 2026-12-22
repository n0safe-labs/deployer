import '@orpc/effect/extensions/effect'

import { Context, Effect } from 'effect'
import { describe, expect, it, vi } from 'vitest'

import type { WorkloadPrincipal } from '@deployer/effect-unix'
import { callProcedure } from '@deployer/orpc-utils/testing'
import {
    CONFIG_H05_PROCEDURE_REGISTRY_ADDITIONS,
    FLAGS_H05_PROCEDURE_REGISTRY_ADDITIONS,
    runtimeProcedureRegistry,
} from '@deployer/runtime-app-contracts'

import { NodeState } from '../../node/services/node-state/node-state.service'
import {
    RuntimeDomainCursorExpiredError,
    RuntimeDomainInvalidCursorError,
    RuntimeDomainUnavailableError,
    type RuntimeDomainError,
} from '../services/runtime-domain-gateway.service'
import {
    RuntimeH05ConfigDomainPort,
    type RuntimeH05ConfigDomainPortShape,
} from '../services/runtime-h05-config.domain-port'
import { RuntimeH05ConfigService } from '../services/runtime-h05-config.service'
import {
    RuntimeIdempotencyService,
    type RuntimeIdempotencyInput,
    type RuntimeIdempotencyServiceShape,
} from '../services/runtime-idempotency.service'
import {
    RuntimeService,
    type RuntimeServiceShape,
} from '../services/runtime.service'

import { RuntimeH05ConfigController } from './runtime-h05-config.controller'

const registry = runtimeProcedureRegistry as unknown as {
    readonly id: string
}[]
for (const addition of [
    ...CONFIG_H05_PROCEDURE_REGISTRY_ADDITIONS,
    ...FLAGS_H05_PROCEDURE_REGISTRY_ADDITIONS,
]) {
    if (!registry.some((entry) => entry.id === addition.id)) {
        registry.push(addition)
    }
}

const NOW = '2026-01-01T00:00:00.000Z'
const ALL_SCOPES = ['config.read', 'flags.read'] as const
const ALL_FEATURES = ['config', 'flags']
const PRINCIPAL: WorkloadPrincipal = {
    workloadId: 'api:production',
    serviceId: 'api',
    deploymentId: 'dep-1',
    projectId: 'proj-1',
    environment: 'production',
    organizationId: '00000000-0000-4000-8000-000000000001',
    environmentId: '00000000-0000-4000-8000-000000000002',
    node: 'node-a',
    scopes: [...ALL_SCOPES],
    expiresAt: 4_102_444_800_000,
}

const CONFIG_PAGE = {
    events: [
        {
            revision: 'rev_1',
            etag: '"rev_1"',
            updatedAt: NOW,
            changedKeys: ['logLevel'],
            env: {},
            settings: {},
            redactedKeys: [],
            sequence: 1,
            cursor: 'wcur_abcdefgh1234',
            lastModified: NOW,
        },
    ],
    nextCursor: 'wcur_abcdefgh1234',
    hasMore: false,
    retentionFrom: '2025-12-25T00:00:00.000Z',
    generatedAt: NOW,
}

const CONFIG_POLL_200 = {
    httpStatus: 200,
    notModified: false,
    timedOut: false,
    cursor: 'wcur_abcdefgh1234',
    revision: 'rev_1',
    etag: '"rev_1"',
    lastModified: NOW,
    snapshot: {
        revision: 'rev_1',
        etag: '"rev_1"',
        updatedAt: NOW,
        env: {},
        settings: {},
        redactedKeys: [],
    },
}

const CONFIG_POLL_304 = {
    httpStatus: 304,
    notModified: true,
    timedOut: true,
    cursor: 'wcur_abcdefgh1234',
    revision: 'rev_1',
    etag: '"rev_1"',
    lastModified: NOW,
}

const FLAG_POLL_304 = {
    httpStatus: 304,
    notModified: true,
    timedOut: false,
    cursor: 'wcur_abcdefgh1234',
    version: 'v1',
    etag: 'v1',
    lastModified: NOW,
}

const FLAG_HISTORY = {
    events: [],
    nextCursor: null,
    hasMore: false,
    retentionFrom: '2025-12-25T00:00:00.000Z',
    generatedAt: NOW,
}

const BATCH_OUTPUT = {
    etag: 'v1',
    version: 'v1',
    generatedAt: NOW,
    subjectId: 'subject-1',
    results: [
        {
            index: 0,
            key: 'checkout.new',
            ok: true as const,
            evaluation: {
                key: 'checkout.new',
                value: true,
                kind: 'boolean' as const,
                source: 'flag' as const,
                reason: 'matched' as const,
                flagId: 'flag_1',
                scopeKind: 'platform' as const,
            },
        },
    ],
}

function fakeRuntime(features: readonly string[]): RuntimeServiceShape {
    return {
        info: () =>
            Effect.succeed({
                protocolVersion: 1,
                minProtocolVersion: 1,
                maxProtocolVersion: 1,
                features: features as never,
            }),
    } as unknown as RuntimeServiceShape
}

function fakePort(
    overrides: Partial<
        Record<keyof RuntimeH05ConfigDomainPortShape, unknown>
    > = {}
) {
    const port = {
        configHistory: vi.fn(() => Effect.succeed(CONFIG_PAGE)),
        configWatchPoll: vi.fn(() => Effect.succeed(CONFIG_POLL_200)),
        flagsHistory: vi.fn(() => Effect.succeed(FLAG_HISTORY)),
        flagsWatchPoll: vi.fn(() => Effect.succeed(FLAG_POLL_304)),
        flagsEvaluateBatch: vi.fn(() => Effect.succeed(BATCH_OUTPUT)),
        ...overrides,
    }
    return port as unknown as RuntimeH05ConfigDomainPortShape & typeof port
}

type IdempotencyFake = {
    readonly service: RuntimeIdempotencyServiceShape
    readonly calls: RuntimeIdempotencyInput[]
}

function fakeIdempotency(): IdempotencyFake {
    const calls: RuntimeIdempotencyInput[] = []
    const run = vi.fn(
        (
            input: RuntimeIdempotencyInput,
            execute: () => Effect.Effect<unknown, unknown, unknown>
        ) => {
            calls.push(input)
            return execute().pipe(
                Effect.map((value) => ({
                    value,
                    status: 200,
                    replayed: false,
                    originalRequestId: input.requestId,
                }))
            )
        }
    )
    return {
        calls,
        service: {
            run,
            prune: () => Effect.succeed(0),
        } as unknown as RuntimeIdempotencyServiceShape,
    }
}

function contextFor(options: {
    readonly port?: ReturnType<typeof fakePort>
    readonly features?: readonly string[]
    readonly scopes?: readonly string[]
    readonly headers?: Record<string, string>
    readonly idempotency?: IdempotencyFake
}) {
    const port = options.port ?? fakePort()
    const idempotency = options.idempotency ?? fakeIdempotency()
    const context = Context.make(
        RuntimeService,
        fakeRuntime(options.features ?? ALL_FEATURES)
    )
        .pipe(
            Context.add(
                RuntimeH05ConfigService,
                new RuntimeH05ConfigService.live()
            )
        )
        .pipe(Context.add(RuntimeH05ConfigDomainPort, port))
        .pipe(Context.add(RuntimeIdempotencyService, idempotency.service))
        .pipe(Context.add(NodeState, {} as never))
    return {
        'effect/context': context,
        workload: {
            ...PRINCIPAL,
            scopes: options.scopes ?? [...ALL_SCOPES],
        },
        request: { headers: options.headers ?? {} },
        requestId: 'req-1',
    }
}

describe('RuntimeH05ConfigController', () => {
    const controller = new RuntimeH05ConfigController()

    it('gates new procedures on scope first and then advertised features', async () => {
        const port = fakePort()
        const featureDenied = await callProcedure(
            controller.configHistory(),
            { query: {} },
            contextFor({
                port,
                features: ['identity'],
                scopes: ['config.read'],
            })
        ).catch((error: unknown) => error)
        expect(featureDenied).toMatchObject({
            code: 'FAILED_PRECONDITION',
            data: { statusCode: 412, details: { feature: 'config' } },
        })
        expect(port.configHistory).not.toHaveBeenCalled()

        const scopeDenied = await callProcedure(
            controller.flagsEvaluateBatch(),
            { items: [{ key: 'checkout.new', fallback: false }] },
            contextFor({
                port,
                features: ['flags'],
                scopes: ['config.read'],
            })
        ).catch((error: unknown) => error)
        expect(scopeDenied).toMatchObject({
            code: 'PERMISSION_DENIED',
            data: { statusCode: 403 },
        })
        expect(port.flagsEvaluateBatch).not.toHaveBeenCalled()
    })

    it('reads conditional headers and passes query fields to the domain port with 200/304 mapping', async () => {
        const port = fakePort()
        const history = await callProcedure(
            controller.configHistory(),
            { query: { limit: 10 } },
            contextFor({ port })
        )
        expect(history).toEqual(CONFIG_PAGE)
        expect(port.configHistory).toHaveBeenCalledWith(
            expect.objectContaining({
                workload: expect.objectContaining({
                    workloadId: 'api:production',
                }),
            }),
            { limit: 10 }
        )

        const poll304 = await callProcedure(
            controller.configWatchPoll(),
            { query: { after: 'wcur_abcdefgh1234', waitMs: 250 } },
            contextFor({
                port: fakePort({
                    configWatchPoll: vi.fn(() =>
                        Effect.succeed(CONFIG_POLL_304)
                    ),
                }),
                headers: {
                    'if-none-match': 'W/"rev_1"',
                    'if-modified-since': NOW,
                },
            })
        )
        expect(poll304).toEqual(CONFIG_POLL_304)

        const poll200Port = fakePort({
            configWatchPoll: vi.fn(() => Effect.succeed(CONFIG_POLL_200)),
        })
        const poll200 = await callProcedure(
            controller.configWatchPoll(),
            {
                query: {
                    after: 'wcur_abcdefgh1234',
                    ifNoneMatch: '"query"',
                },
            },
            contextFor({ port: poll200Port })
        )
        expect(poll200).toEqual(CONFIG_POLL_200)
        expect(poll200Port.configWatchPoll).toHaveBeenCalledWith(
            expect.anything(),
            expect.objectContaining({
                after: 'wcur_abcdefgh1234',
                ifNoneMatch: '"query"',
            })
        )

        const flagsPollPort = fakePort()
        await callProcedure(
            controller.flagsWatchPoll(),
            { query: { subjectId: 'query-subject', waitMs: 5 } },
            contextFor({
                port: flagsPollPort,
                headers: {
                    'x-deployer-subject-id': 'header-subject',
                    'if-none-match': '*',
                },
            })
        )
        expect(flagsPollPort.flagsWatchPoll).toHaveBeenCalledWith(
            expect.objectContaining({ subjectId: 'query-subject' }),
            expect.objectContaining({
                subjectId: 'query-subject',
                waitMs: 5,
                ifNoneMatch: '*',
            })
        )

        const flagsHistoryPort = fakePort()
        await callProcedure(
            controller.flagsHistory(),
            { query: {} },
            contextFor({
                port: flagsHistoryPort,
                headers: { 'x-deployer-subject-id': 'subject-1' },
            })
        )
        expect(flagsHistoryPort.flagsHistory).toHaveBeenCalledWith(
            expect.objectContaining({ subjectId: 'subject-1' }),
            expect.objectContaining({ subjectId: 'subject-1' })
        )
    })

    it('maps domain errors including invalid/expired cursors and unavailable', async () => {
        const invalid = await callProcedure(
            controller.configWatchPoll(),
            { query: {} },
            contextFor({
                port: fakePort({
                    configWatchPoll: vi.fn(() =>
                        Effect.fail(
                            new RuntimeDomainInvalidCursorError(
                                'runtime'
                            ) as RuntimeDomainError
                        )
                    ),
                }),
            })
        ).catch((error: unknown) => error)
        expect(invalid).toMatchObject({
            code: 'INVALID_ARGUMENT',
            data: { statusCode: 400, details: { reason: 'invalid_cursor' } },
        })

        const expired = await callProcedure(
            controller.flagsHistory(),
            { query: {} },
            contextFor({
                port: fakePort({
                    flagsHistory: vi.fn(() =>
                        Effect.fail(
                            new RuntimeDomainCursorExpiredError(
                                'runtime'
                            ) as RuntimeDomainError
                        )
                    ),
                }),
            })
        ).catch((error: unknown) => error)
        expect(expired).toMatchObject({
            code: 'FAILED_PRECONDITION',
            data: { statusCode: 412, details: { reason: 'cursor_expired' } },
        })

        const unavailable = await callProcedure(
            controller.configHistory(),
            { query: {} },
            contextFor({
                port: fakePort({
                    configHistory: vi.fn(() =>
                        Effect.fail(
                            new RuntimeDomainUnavailableError(
                                'runtime',
                                'domain_unavailable',
                                503
                            )
                        )
                    ),
                }),
            })
        ).catch((error: unknown) => error)
        expect(unavailable).toMatchObject({
            code: 'UNAVAILABLE',
            data: { statusCode: 503 },
        })
    })

    it('wraps evaluateBatch in idempotency and forwards the subject header', async () => {
        const port = fakePort()
        const idempotency = fakeIdempotency()
        const body = {
            items: [{ key: 'checkout.new', fallback: false }],
            subjectId: 'subject-1',
        }
        const result = await callProcedure(
            controller.flagsEvaluateBatch(),
            body,
            contextFor({
                port,
                idempotency,
                headers: {
                    'idempotency-key': 'batch-idem-1',
                    'x-deployer-subject-id': 'header-subject',
                },
            })
        )
        expect(result).toEqual(BATCH_OUTPUT)
        expect(idempotency.calls).toHaveLength(1)
        expect(idempotency.calls[0]).toMatchObject({
            procedure: 'flags.evaluateBatch',
            key: 'batch-idem-1',
            body,
            requestId: 'req-1',
            workload: {
                workloadId: 'api:production',
                deploymentId: 'dep-1',
            },
        })
        expect(port.flagsEvaluateBatch).toHaveBeenCalledWith(
            expect.objectContaining({ subjectId: 'subject-1' }),
            expect.objectContaining({
                subjectId: 'subject-1',
                items: body.items,
            })
        )
    })
})

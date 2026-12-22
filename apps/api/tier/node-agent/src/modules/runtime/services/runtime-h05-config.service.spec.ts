import { Effect } from 'effect'
import { describe, expect, it, vi } from 'vitest'

import type {
    RuntimeConfigHistoryPage,
    RuntimeConfigWatchPollResponse,
    RuntimeFlagEvaluateBatchOutput,
    RuntimeFlagHistoryPage,
    RuntimeFlagWatchPollResponse,
} from '@deployer/runtime-app-contracts'

import { NodeState } from '../../node/services/node-state/node-state.service'

import {
    RuntimeDomainUnavailableError,
    type RuntimeDomainCall,
    type RuntimeDomainError,
} from './runtime-domain-gateway.service'
import { RuntimeFlagsInvalidSubjectError } from './runtime-flags.service'
import {
    RuntimeH05ConfigDomainPort,
    type RuntimeH05ConfigDomainPortShape,
} from './runtime-h05-config.domain-port'
import { RuntimeH05ConfigService } from './runtime-h05-config.service'

const ORG_ID = '11111111-1111-4111-8111-111111111111'
const ENV_ID = '22222222-2222-4222-8222-222222222222'
const NOW = '2026-01-01T00:00:00.000Z'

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
        scopes: ['config.read', 'flags.read'],
        expiresAt: 4_102_444_800_000,
    },
    requestId: 'req_1',
    ...overrides,
})

const configSnapshot = {
    revision: 'rev_1',
    etag: '"rev_1"',
    updatedAt: NOW,
    env: { PUBLIC_FLAG: 'visible', API_TOKEN: 'config-secret' },
    settings: { logLevel: 'info', nested: { password: 'secret-pass' } },
    redactedKeys: ['API_TOKEN'],
}

const configHistory: RuntimeConfigHistoryPage = {
    events: [
        {
            revision: 'rev_1',
            etag: '"rev_1"',
            updatedAt: NOW,
            changedKeys: ['logLevel'],
            env: { PUBLIC_FLAG: 'visible', API_TOKEN: 'config-secret' },
            settings: {
                logLevel: 'info',
                nested: { password: 'secret-pass' },
            },
            redactedKeys: ['API_TOKEN'],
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

const configPoll: RuntimeConfigWatchPollResponse = {
    httpStatus: 200,
    notModified: false,
    timedOut: false,
    cursor: 'wcur_abcdefgh1234',
    revision: 'rev_1',
    etag: '"rev_1"',
    lastModified: NOW,
    event: configHistory.events[0],
    snapshot: configSnapshot,
    changedKeys: ['logLevel'],
}

const flagEntry = {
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

const flagsHistory: RuntimeFlagHistoryPage = {
    events: [
        {
            version: 'v1',
            etag: 'v1',
            generatedAt: NOW,
            subjectId: 'subject-1',
            changedKeys: ['checkout.new'],
            flags: [flagEntry],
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

const flagsPoll: RuntimeFlagWatchPollResponse = {
    httpStatus: 304,
    notModified: true,
    timedOut: true,
    cursor: 'wcur_abcdefgh1234',
    version: 'v1',
    etag: 'v1',
    lastModified: NOW,
}

const batchOutput: RuntimeFlagEvaluateBatchOutput = {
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
    ],
}

function fakePort(
    overrides: Partial<
        Record<keyof RuntimeH05ConfigDomainPortShape, unknown>
    > = {}
) {
    const port = {
        configHistory: vi.fn(() => Effect.succeed(configHistory)),
        configWatchPoll: vi.fn(() => Effect.succeed(configPoll)),
        flagsHistory: vi.fn(() => Effect.succeed(flagsHistory)),
        flagsWatchPoll: vi.fn(() => Effect.succeed(flagsPoll)),
        flagsEvaluateBatch: vi.fn(() => Effect.succeed(batchOutput)),
        ...overrides,
    }
    return port as unknown as RuntimeH05ConfigDomainPortShape & typeof port
}

async function run<A, E>(
    effect: Effect.Effect<A, E, RuntimeH05ConfigDomainPort | NodeState>,
    port: RuntimeH05ConfigDomainPortShape
): Promise<A> {
    return Effect.runPromise(
        effect.pipe(
            Effect.provideService(RuntimeH05ConfigDomainPort, port),
            Effect.provideService(NodeState, {
                state: () => Effect.succeed({ config: null }),
            } as never)
        )
    )
}

async function fail<A, E>(
    effect: Effect.Effect<A, E, RuntimeH05ConfigDomainPort | NodeState>,
    port: RuntimeH05ConfigDomainPortShape
): Promise<E> {
    return Effect.runPromise(
        Effect.flip(effect).pipe(
            Effect.provideService(RuntimeH05ConfigDomainPort, port),
            Effect.provideService(NodeState, {
                state: () => Effect.succeed({ config: null }),
            } as never)
        ) as Effect.Effect<E>
    )
}

describe('RuntimeH05ConfigService', () => {
    const service = new RuntimeH05ConfigService.live()

    it('sanitizes config history and conditional poll snapshots/events', async () => {
        const port = fakePort()
        const history = await run(service.configHistory(call(), {}), port)
        expect(port.configHistory).toHaveBeenCalledWith(call(), {})
        expect(history.events[0]?.env).toEqual({ PUBLIC_FLAG: 'visible' })
        expect(history.events[0]?.settings).toEqual({
            logLevel: 'info',
            nested: {},
        })
        expect(JSON.stringify(history)).not.toContain('config-secret')
        expect(JSON.stringify(history)).not.toContain('secret-pass')

        const poll = await run(
            service.configWatchPoll(call(), {
                after: 'wcur_abcdefgh1234',
                ifNoneMatch: 'W/"rev_1"',
                ifModifiedSince: NOW,
            }),
            port
        )
        expect(port.configWatchPoll).toHaveBeenCalledWith(call(), {
            after: 'wcur_abcdefgh1234',
            ifNoneMatch: 'W/"rev_1"',
            ifModifiedSince: NOW,
        })
        expect(poll.snapshot?.env).toEqual({ PUBLIC_FLAG: 'visible' })
        expect(poll.event?.settings).toEqual({
            logLevel: 'info',
            nested: {},
        })
        expect(JSON.stringify(poll)).not.toContain('config-secret')
    })

    it('normalizes flag subjects and passes conditional fields to the domain port', async () => {
        const port = fakePort()
        const history = await run(
            service.flagsHistory(call({ subjectId: 'header-subject' }), {
                subjectId: '  query-subject  ',
                limit: 10,
            }),
            port
        )
        expect(port.flagsHistory).toHaveBeenCalledWith(
            expect.objectContaining({ subjectId: 'query-subject' }),
            { limit: 10, subjectId: 'query-subject' }
        )
        expect(history.events[0]?.subjectId).toBe('subject-1')

        const poll = await run(
            service.flagsWatchPoll(call({ subjectId: 'header-subject' }), {
                after: 'wcur_abcdefgh1234',
                waitMs: 10,
                ifNoneMatch: '*',
                ifModifiedSince: NOW,
            }),
            port
        )
        expect(port.flagsWatchPoll).toHaveBeenCalledWith(
            expect.objectContaining({ subjectId: 'header-subject' }),
            {
                after: 'wcur_abcdefgh1234',
                waitMs: 10,
                subjectId: 'header-subject',
                ifNoneMatch: '*',
                ifModifiedSince: NOW,
            }
        )
        expect(poll).toEqual(flagsPoll)

        const error = await fail(
            service.flagsHistory(call(), { subjectId: 'bad\nsubject' }),
            port
        )
        expect(error).toBeInstanceOf(RuntimeFlagsInvalidSubjectError)
    })

    it('passes batch input with normalized subject and validates responses', async () => {
        const port = fakePort()
        const input = {
            subjectId: '  subject-1  ',
            items: [{ key: 'checkout.new', fallback: false }],
        }
        const result = await run(
            service.flagsEvaluateBatch(call({ subjectId: 'header' }), input),
            port
        )
        expect(port.flagsEvaluateBatch).toHaveBeenCalledWith(
            expect.objectContaining({ subjectId: 'subject-1' }),
            { subjectId: 'subject-1', items: input.items }
        )
        expect(result).toEqual(batchOutput)

        const invalid = await fail(
            service.flagsEvaluateBatch(call(), input),
            fakePort({
                flagsEvaluateBatch: vi.fn(() =>
                    Effect.succeed({ nonsense: true })
                ),
            })
        )
        expect(invalid).toBeInstanceOf(RuntimeDomainUnavailableError)
        expect((invalid as RuntimeDomainUnavailableError).reason).toBe(
            'invalid_response'
        )
    })

    it('propagates typed domain errors', async () => {
        const failure = new RuntimeDomainUnavailableError(
            'runtime',
            'domain_unavailable',
            503
        )
        const port = fakePort({
            configHistory: vi.fn(() =>
                Effect.fail(failure as RuntimeDomainError)
            ),
        })
        const error = await fail(service.configHistory(call(), {}), port)
        expect(error).toBe(failure)
    })
})

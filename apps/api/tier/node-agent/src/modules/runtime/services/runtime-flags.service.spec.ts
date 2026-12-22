import { Effect } from 'effect'
import { describe, expect, it, vi } from 'vitest'

import type {
    RuntimeFlagEvaluateInput,
    RuntimeFlagEvaluation,
    RuntimeFlagSnapshot,
    RuntimeFlagWatchEvent,
} from '@deployer/runtime-app-contracts'

import { NodeState } from '../../node/services/node-state/node-state.service'

import {
    RuntimeDomainGateway,
    RuntimeDomainInvalidCursorError,
    RuntimeDomainUnavailableError,
    type RuntimeDomainCall,
    type RuntimeDomainGatewayShape,
    type RuntimeDomainWatchChunk,
} from './runtime-domain-gateway.service'
import {
    RuntimeFlagsInvalidSubjectError,
    RuntimeFlagsService,
    flagsConditionalNotModified,
    normalizeFlagSubject,
} from './runtime-flags.service'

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
        scopes: ['flags.read'],
        expiresAt: 4_102_444_800_000,
    },
    requestId: 'req_1',
    ...overrides,
})

const flagEntry = {
    id: 'flag_1',
    key: 'checkout.new',
    name: 'Checkout new',
    description: 'New checkout flow',
    kind: 'boolean' as const,
    value: true,
    enabled: true,
    scopeKind: 'platform' as const,
    scopeRef: 'platform',
    projectId: null,
    environmentId: null,
    serviceId: null,
    priority: 1,
    rolloutPercentage: 100,
    rowVersion: 1,
    updatedAt: '2026-01-01T00:00:00.000Z',
}

const snapshot: RuntimeFlagSnapshot = {
    version: 'flags_1',
    etag: 'flags_etag_1',
    generatedAt: '2026-01-01T00:00:00.000Z',
    subjectId: 'subject-1',
    flags: [flagEntry],
}

const evaluation: RuntimeFlagEvaluation = {
    key: 'checkout.new',
    value: false,
    kind: 'boolean',
    source: 'fallback',
    reason: 'unknown',
    flagId: null,
    scopeKind: null,
}

const watchEvent: RuntimeFlagWatchEvent = {
    version: 'flags_2',
    etag: 'flags_etag_2',
    generatedAt: '2026-01-01T00:00:01.000Z',
    subjectId: 'subject-1',
    changedKeys: ['checkout.new'],
    flags: [flagEntry],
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

describe('normalizeFlagSubject', () => {
    it('trims, treats empty values as absent and accepts up to 200 chars', () => {
        expect(normalizeFlagSubject(undefined)).toBeNull()
        expect(normalizeFlagSubject(null)).toBeNull()
        expect(normalizeFlagSubject('')).toBeNull()
        expect(normalizeFlagSubject('   ')).toBeNull()
        expect(normalizeFlagSubject('  subject-1  ')).toBe('subject-1')
        expect(normalizeFlagSubject('a'.repeat(200))).toBe('a'.repeat(200))
    })

    it('rejects overlong subjects and control characters', () => {
        expect(() => normalizeFlagSubject('a'.repeat(201))).toThrow(
            RuntimeFlagsInvalidSubjectError
        )
        for (const raw of [
            'bad\nsubject',
            'bad\u0000subject',
            'bad\u0007subject',
            'bad\u007fsubject',
        ]) {
            expect(() => normalizeFlagSubject(raw)).toThrow(
                RuntimeFlagsInvalidSubjectError
            )
        }
        try {
            normalizeFlagSubject('bad\nsubject')
        } catch (error) {
            expect(error).toMatchObject({
                code: 'INVALID_FLAG_SUBJECT',
                reason: 'invalid_subject',
            })
        }
    })

    it('evaluates flags conditional headers with weak/list/* ETags and HTTP dates', () => {
        expect(
            flagsConditionalNotModified({
                etag: 'flags_v1',
                lastModified: '2026-01-01T00:00:00.000Z',
                ifNoneMatch: 'W/"flags_v1"',
            })
        ).toBe(true)
        expect(
            flagsConditionalNotModified({
                etag: 'flags_v1',
                lastModified: '2026-01-01T00:00:00.000Z',
                ifNoneMatch: '"other", flags_v1',
            })
        ).toBe(true)
        expect(
            flagsConditionalNotModified({
                etag: 'flags_v1',
                lastModified: '2026-01-01T00:00:00.000Z',
                ifModifiedSince: 'Thu, 01 Jan 2026 00:00:00 GMT',
            })
        ).toBe(true)
        expect(
            flagsConditionalNotModified({
                etag: 'flags_v1',
                lastModified: '2026-01-01T00:00:01.000Z',
                ifModifiedSince: 'Thu, 01 Jan 2026 00:00:00 GMT',
            })
        ).toBe(false)
    })
})

describe('RuntimeFlagsService', () => {
    it('normalizes the subject and strips injected actor fields from snapshots', async () => {
        const injected = {
            ...snapshot,
            createdBy: 'actor-should-be-stripped',
            flags: [
                {
                    ...flagEntry,
                    actorId: 'actor-should-be-stripped',
                },
            ],
        } as unknown as RuntimeFlagSnapshot
        const getFlags = vi.fn(() => Effect.succeed(injected))
        const service = new RuntimeFlagsService.live()

        const result = await runWithGateway(
            service.snapshot(call({ subjectId: '  subject-1  ' })),
            { getFlags }
        )

        expect(getFlags).toHaveBeenCalledWith(
            expect.objectContaining({ subjectId: 'subject-1' })
        )
        expect(result).toEqual(snapshot)
        expect(result).not.toHaveProperty('createdBy')
        expect(result.flags[0]).not.toHaveProperty('actorId')

        getFlags.mockClear()
        await runWithGateway(service.snapshot(call({ subjectId: undefined })), {
            getFlags,
        })
        expect(getFlags).toHaveBeenCalledWith(
            expect.objectContaining({ subjectId: null })
        )
    })

    it('rejects invalid subjects before calling the gateway', async () => {
        const getFlags = vi.fn(() => Effect.succeed(snapshot))
        const service = new RuntimeFlagsService.live()
        const error = await failWithGateway(
            service.snapshot(call({ subjectId: 'bad\nsubject' })),
            { getFlags }
        )
        expect(error).toBeInstanceOf(RuntimeFlagsInvalidSubjectError)
        expect(getFlags).not.toHaveBeenCalled()

        const evaluateFlag = vi.fn(() => Effect.succeed(evaluation))
        const evaluateError = await failWithGateway(
            service.evaluate(call(), {
                key: 'checkout.new',
                fallback: false,
                subjectId: 'bad\u0000subject',
            }),
            { evaluateFlag }
        )
        expect(evaluateError).toBeInstanceOf(RuntimeFlagsInvalidSubjectError)
        expect(evaluateFlag).not.toHaveBeenCalled()
    })

    it('lets input.subjectId win over call.subjectId for evaluate and passes fallback semantics through', async () => {
        const evaluateFlag = vi.fn(() =>
            Effect.succeed({
                ...evaluation,
                value: { fallback: 'object' },
                kind: 'json' as const,
            })
        )
        const service = new RuntimeFlagsService.live()
        const input: RuntimeFlagEvaluateInput = {
            key: 'checkout.new',
            fallback: { fallback: 'object' },
            subjectId: '  input-subject  ',
        }

        const result = await runWithGateway(
            service.evaluate(call({ subjectId: 'call-subject' }), input),
            { evaluateFlag }
        )

        expect(result).toEqual({
            ...evaluation,
            value: { fallback: 'object' },
            kind: 'json',
        })
        expect(evaluateFlag).toHaveBeenCalledTimes(1)
        const [receivedCall, receivedInput] = evaluateFlag.mock
            .calls[0] as unknown as [
            RuntimeDomainCall,
            RuntimeFlagEvaluateInput,
        ]
        expect(receivedCall.subjectId).toBe('input-subject')
        expect(receivedInput).toEqual({
            key: 'checkout.new',
            fallback: { fallback: 'object' },
            subjectId: 'input-subject',
        })
    })

    it('falls back to call.subjectId when input has none and omits unknown subject fields', async () => {
        const evaluateFlag = vi.fn(() => Effect.succeed(evaluation))
        const service = new RuntimeFlagsService.live()

        await runWithGateway(
            service.evaluate(call({ subjectId: '  call-subject  ' }), {
                key: 'checkout.new',
                fallback: false,
            }),
            { evaluateFlag }
        )
        const [receivedCall, receivedInput] = evaluateFlag.mock
            .calls[0] as unknown as [
            RuntimeDomainCall,
            RuntimeFlagEvaluateInput,
        ]
        expect(receivedCall.subjectId).toBe('call-subject')
        expect(receivedInput).toEqual({
            key: 'checkout.new',
            fallback: false,
            subjectId: 'call-subject',
        })

        evaluateFlag.mockClear()
        await runWithGateway(
            service.evaluate(call({ subjectId: undefined }), {
                key: 'checkout.new',
                fallback: false,
            }),
            { evaluateFlag }
        )
        const [noSubjectCall, noSubjectInput] = evaluateFlag.mock
            .calls[0] as unknown as [
            RuntimeDomainCall,
            RuntimeFlagEvaluateInput,
        ]
        expect(noSubjectCall.subjectId).toBeNull()
        expect(noSubjectInput).toEqual({
            key: 'checkout.new',
            fallback: false,
        })
        expect('subjectId' in noSubjectInput).toBe(false)
    })

    it('sanitizes watch events while preserving cursors and normalizing the subject', async () => {
        const watchFlags = vi.fn(
            (
                _call: RuntimeDomainCall,
                _after?: string
            ): Effect.Effect<
                AsyncIterable<RuntimeDomainWatchChunk<RuntimeFlagWatchEvent>>
            > =>
                Effect.succeed(
                    (async function* () {
                        await Promise.resolve()
                        yield {
                            cursor: 'flags_cur_1',
                            event: {
                                ...watchEvent,
                                actorId: 'strip-me',
                                flags: [
                                    {
                                        ...flagEntry,
                                        actorId: 'strip-me-too',
                                    },
                                ],
                            } as unknown as RuntimeFlagWatchEvent,
                        }
                        yield {
                            cursor: 'flags_cur_2',
                            event: {
                                ...watchEvent,
                                version: 'flags_3',
                            },
                        }
                    })()
                )
        )
        const service = new RuntimeFlagsService.live()
        const iterable = await runWithGateway(
            service.watch(call({ subjectId: '  subject-1  ' }), 'flags_cur_0'),
            { watchFlags }
        )
        const chunks = await collect(iterable)

        expect(watchFlags).toHaveBeenCalledWith(
            expect.objectContaining({ subjectId: 'subject-1' }),
            'flags_cur_0'
        )
        expect(chunks.map((chunk) => chunk.cursor)).toEqual([
            'flags_cur_1',
            'flags_cur_2',
        ])
        expect(chunks[0]?.event).toEqual(watchEvent)
        expect(chunks[0]?.event).not.toHaveProperty('actorId')
        expect(chunks[0]?.event.flags[0]).not.toHaveProperty('actorId')
        expect(chunks[1]?.event.version).toBe('flags_3')
    })

    it('propagates gateway errors from snapshot, evaluate and watch', async () => {
        const service = new RuntimeFlagsService.live()
        const unavailable = new RuntimeDomainUnavailableError(
            'runtime',
            'domain_unavailable',
            503
        )
        const snapshotError = await failWithGateway(service.snapshot(call()), {
            getFlags: () => Effect.fail(unavailable),
        })
        expect(snapshotError).toBe(unavailable)

        const invalidCursor = new RuntimeDomainInvalidCursorError('runtime')
        const evaluateError = await failWithGateway(
            service.evaluate(call(), {
                key: 'checkout.new',
                fallback: false,
            }),
            { evaluateFlag: () => Effect.fail(invalidCursor) }
        )
        expect(evaluateError).toBe(invalidCursor)

        const watchError = await failWithGateway(service.watch(call()), {
            watchFlags: () => Effect.fail(unavailable),
        })
        expect(watchError).toBe(unavailable)
    })
})

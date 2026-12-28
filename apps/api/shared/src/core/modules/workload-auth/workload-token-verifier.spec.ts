import { createHmac } from 'node:crypto'

import { Cause, Clock, Effect, Exit, Option } from 'effect'
import { describe, expect, it } from 'vitest'

import { Unauthenticated } from '@deployer/nest-effect'

import {
    PurposeSecrets,
    type PurposeSecretsShape,
} from '../node-state/purpose-secrets'

import { WorkloadSecretUnavailable } from './workload-secret-unavailable'
import {
    mergeAcceptedWorkloadSecrets,
    verifyWorkloadToken,
    WorkloadTokenVerifier,
    type WorkloadAuthError,
} from './workload-token-verifier'

import type { PurposeName } from '../node-state/purpose-keys'

const WORKLOAD_KEY = 'derived-workload-purpose-key'
const CLAIM_KEY = 'derived-claim-purpose-key'
const SESSION_KEY = 'derived-session-purpose-key'
const COLUMN_KEY = 'derived-column-purpose-key'
const INGRESS_KEY = 'derived-ingress-purpose-key'
const UNKNOWN_KEY = 'unknown-secret'

const NOW = 1_700_000_000
const NOW_MS = NOW * 1000
const TTL_SECONDS = 3600

const HEADER = { alg: 'HS256', typ: 'DEPLOYER-WORKLOAD' } as const

type Claims = {
    readonly aud: string
    readonly sub: string
    readonly deployment: string
    readonly project: string | null
    readonly environment: string
    readonly scopes: readonly string[]
    readonly iat: number
    readonly exp: number
}

const encode = (value: unknown): string =>
    Buffer.from(JSON.stringify(value), 'utf8').toString('base64url')

const sign = (signingInput: string, secret: string): string =>
    createHmac('sha256', Buffer.from(secret, 'utf8'))
        .update(signingInput)
        .digest('base64url')

const claims = (patch: Partial<Claims> = {}, now = NOW): Claims => ({
    aud: 'deployer-runtime',
    sub: 'service-1',
    deployment: 'deployment-1',
    project: 'project-1',
    environment: 'production',
    scopes: ['identity', 'config.read'],
    iat: now,
    exp: now + TTL_SECONDS,
    ...patch,
})

const mint = (
    patch: Partial<Claims> = {},
    options: {
        readonly secret?: string
        readonly now?: number
        readonly header?: Record<string, unknown>
    } = {}
): string => {
    const signingInput = `${encode(options.header ?? HEADER)}.${encode(
        claims(patch, options.now ?? NOW)
    )}`
    return `${signingInput}.${sign(signingInput, options.secret ?? WORKLOAD_KEY)}`
}

const tamper = (token: string, patch: Record<string, unknown>): string => {
    const [header, payload, signature] = token.split('.')
    if (
        header === undefined ||
        payload === undefined ||
        signature === undefined
    ) {
        throw new Error(`Not a three-part token: ${token}`)
    }
    const body = JSON.parse(
        Buffer.from(payload, 'base64url').toString('utf8')
    ) as Record<string, unknown>
    return `${header}.${encode({ ...body, ...patch })}.${signature}`
}

type SecretOptions = {
    readonly workload?: readonly string[]
    readonly claim?: readonly string[]
    readonly fail?: boolean
    readonly defect?: boolean
    readonly consulted?: PurposeName[]
}

const fakeSecrets = (options: SecretOptions = {}): PurposeSecretsShape => ({
    get: () => Effect.succeed(null),
    accepted: (purpose) => {
        options.consulted?.push(purpose)
        if (options.defect === true) {
            throw new Error('synchronous secret read failure')
        }
        if (options.fail === true) {
            return Effect.fail(new Error('unreadable secrets') as never)
        }
        if (purpose === 'workload') {
            return Effect.succeed([...(options.workload ?? [])])
        }
        if (purpose === 'claim') {
            return Effect.succeed([...(options.claim ?? [])])
        }
        // Any purpose other than workload/claim must never be consulted.
        return Effect.succeed([SESSION_KEY, COLUMN_KEY, INGRESS_KEY])
    },
    ring: () => Effect.succeed(null),
})

const fixedNanos = BigInt(NOW_MS) * 1_000_000n
const fixedClock: Clock.Clock = {
    currentTimeMillisUnsafe: () => NOW_MS,
    currentTimeMillis: Effect.succeed(NOW_MS),
    monotonicTimeNanosUnsafe: () => fixedNanos,
    monotonicTimeNanos: Effect.succeed(fixedNanos),
    currentTimeNanosUnsafe: () => fixedNanos,
    currentTimeNanos: Effect.succeed(fixedNanos),
    sleep: () => Effect.void,
}

const verify = (
    token: string,
    secrets: PurposeSecretsShape = fakeSecrets({
        workload: [WORKLOAD_KEY],
    })
) =>
    new WorkloadTokenVerifier.live()
        .verify(token)
        .pipe(
            Effect.provideService(PurposeSecrets, secrets),
            Effect.provideService(Clock.Clock, fixedClock)
        )

const failureOf = async (
    effect: Effect.Effect<unknown, unknown>
): Promise<unknown> => {
    const exit = await Effect.runPromiseExit(effect)
    expect(Exit.isFailure(exit)).toBe(true)
    if (!Exit.isFailure(exit)) {
        throw new Error('expected the effect to fail')
    }
    const failure = Cause.findErrorOption(exit.cause)
    expect(Option.isSome(failure)).toBe(true)
    if (Option.isNone(failure)) {
        throw new Error('expected a typed failure, not a defect')
    }
    return failure.value
}

const expectUnauthenticated = async (
    effect: Effect.Effect<unknown, WorkloadAuthError>
): Promise<Unauthenticated> => {
    const failure = await failureOf(effect)
    expect(failure).toBeInstanceOf(Unauthenticated)
    return failure as Unauthenticated
}

const expectSecretUnavailable = async (
    effect: Effect.Effect<unknown, WorkloadAuthError>
): Promise<WorkloadSecretUnavailable> => {
    const failure = await failureOf(effect)
    expect(failure).toBeInstanceOf(WorkloadSecretUnavailable)
    return failure as WorkloadSecretUnavailable
}

describe('verifyWorkloadToken (pure)', () => {
    it('verifies a token signed with the workload purpose key', () => {
        expect(
            verifyWorkloadToken(
                mint({}, { secret: WORKLOAD_KEY }),
                [WORKLOAD_KEY],
                NOW_MS
            )
        ).toEqual({
            workloadId: 'service-1:deployment-1',
            serviceId: 'service-1',
            deploymentId: 'deployment-1',
            projectId: 'project-1',
            environment: 'production',
            scopes: ['identity', 'config.read'],
            expiresAt: (NOW + TTL_SECONDS) * 1000,
        })
    })

    it('verifies a token signed with the claim purpose key', () => {
        expect(
            verifyWorkloadToken(
                mint({}, { secret: CLAIM_KEY }),
                [WORKLOAD_KEY, CLAIM_KEY],
                NOW_MS
            )
        ).toMatchObject({ deploymentId: 'deployment-1' })
    })

    it('combines workload and claim secrets, deduplicating in order and skipping blanks', () => {
        expect(
            mergeAcceptedWorkloadSecrets(
                [WORKLOAD_KEY, '   ', WORKLOAD_KEY, ''],
                [CLAIM_KEY, WORKLOAD_KEY, CLAIM_KEY]
            )
        ).toEqual([WORKLOAD_KEY, CLAIM_KEY])
    })

    it('rejects a token signed with session, column or ingress keys', () => {
        for (const secret of [SESSION_KEY, COLUMN_KEY, INGRESS_KEY]) {
            expect(
                verifyWorkloadToken(
                    mint({}, { secret }),
                    [WORKLOAD_KEY, CLAIM_KEY],
                    NOW_MS
                )
            ).toBeNull()
        }
    })

    it('enforces the expiry boundary at exp * 1000 <= nowMs', () => {
        const token = mint({ exp: NOW })
        expect(
            verifyWorkloadToken(token, [WORKLOAD_KEY], NOW_MS - 1)
        ).not.toBeNull()
        expect(verifyWorkloadToken(token, [WORKLOAD_KEY], NOW_MS)).toBeNull()
        expect(
            verifyWorkloadToken(mint({ exp: NOW - 60 }), [WORKLOAD_KEY], NOW_MS)
        ).toBeNull()
    })

    it('rejects the wrong audience', () => {
        expect(
            verifyWorkloadToken(
                mint({ aud: 'deployer-mesh' }),
                [WORKLOAD_KEY],
                NOW_MS
            )
        ).toBeNull()
    })

    it.each([
        ['a foreign typ', { alg: 'HS256', typ: 'JWT' }],
        ['an unsigned alg', { alg: 'none', typ: 'DEPLOYER-WORKLOAD' }],
        ['another hmac alg', { alg: 'HS512', typ: 'DEPLOYER-WORKLOAD' }],
    ] as const)('rejects a header carrying %s', (_name, header) => {
        expect(
            verifyWorkloadToken(mint({}, { header }), [WORKLOAD_KEY], NOW_MS)
        ).toBeNull()
    })

    it('rejects a tampered payload and a tampered signature', () => {
        const token = mint()
        expect(
            verifyWorkloadToken(
                tamper(token, { sub: 'admin' }),
                [WORKLOAD_KEY],
                NOW_MS
            )
        ).toBeNull()
        const parts = token.split('.')
        const signature = parts[2] ?? ''
        const replacement = signature.startsWith('A') ? 'B' : 'A'
        expect(
            verifyWorkloadToken(
                `${parts[0] ?? ''}.${parts[1] ?? ''}.${replacement}${signature.slice(1)}`,
                [WORKLOAD_KEY],
                NOW_MS
            )
        ).toBeNull()
    })

    it('rejects a token signed by an unknown secret', () => {
        expect(
            verifyWorkloadToken(
                mint({}, { secret: UNKNOWN_KEY }),
                [WORKLOAD_KEY],
                NOW_MS
            )
        ).toBeNull()
    })

    it.each([
        ['empty token', ''],
        ['two parts', 'header.payload'],
        ['empty signature', 'header.payload.'],
        ['non-base64 parts', '@@@.@@@.@@@'],
        [
            'non-JSON payload',
            `${encode(HEADER)}.${Buffer.from('not json').toString('base64url')}.signature`,
        ],
        [
            'non-object header',
            `${encode('not-an-object')}.${encode(claims())}.signature`,
        ],
    ] as const)('rejects malformed token: %s', (_name, token) => {
        expect(verifyWorkloadToken(token, [WORKLOAD_KEY], NOW_MS)).toBeNull()
    })

    it.each([
        ['empty sub', { sub: '' }],
        ['missing sub', { sub: undefined }],
        ['missing deployment', { deployment: undefined }],
        ['missing environment', { environment: undefined }],
        ['non-string project', { project: 42 }],
        ['non-finite iat', { iat: Number.NaN }],
        ['non-finite exp', { exp: Number.POSITIVE_INFINITY }],
        ['non-array scopes', { scopes: 'config.read' }],
        ['non-string scope', { scopes: ['config.read', 1] }],
    ] as const)('rejects malformed claims: %s', (_name, patch) => {
        const token = mint(patch as Partial<Claims>)
        expect(verifyWorkloadToken(token, [WORKLOAD_KEY], NOW_MS)).toBeNull()
    })

    it('maps an absent or null project to an empty projectId', () => {
        expect(
            verifyWorkloadToken(mint({ project: null }), [WORKLOAD_KEY], NOW_MS)
        ).toMatchObject({ projectId: '' })
        expect(
            verifyWorkloadToken(
                mint({ project: undefined }),
                [WORKLOAD_KEY],
                NOW_MS
            )
        ).toMatchObject({ projectId: '' })
    })
})

describe('WorkloadTokenVerifier', () => {
    it('verifies with workload then claim rings only', async () => {
        const consulted: PurposeName[] = []
        const secrets = fakeSecrets({
            workload: [WORKLOAD_KEY],
            claim: [CLAIM_KEY],
            consulted,
        })

        await expect(
            Effect.runPromise(verify(mint(), secrets))
        ).resolves.toMatchObject({
            workloadId: 'service-1:deployment-1',
        })
        expect(consulted).toEqual(['workload', 'claim'])

        await expect(
            Effect.runPromise(verify(mint({}, { secret: CLAIM_KEY }), secrets))
        ).resolves.toMatchObject({ deploymentId: 'deployment-1' })
    })

    it('accepts every accepted generation from the combined rings', async () => {
        const secrets = fakeSecrets({
            workload: [WORKLOAD_KEY, 'older-workload-key'],
            claim: [CLAIM_KEY, 'older-claim-key'],
        })

        for (const secret of [
            WORKLOAD_KEY,
            'older-workload-key',
            CLAIM_KEY,
            'older-claim-key',
        ]) {
            await expect(
                Effect.runPromise(verify(mint({}, { secret }), secrets))
            ).resolves.toMatchObject({ deploymentId: 'deployment-1' })
        }
    })

    it('rejects tokens signed with session, column or ingress keys as Unauthenticated', async () => {
        const secrets = fakeSecrets({
            workload: [WORKLOAD_KEY],
            claim: [CLAIM_KEY],
        })

        for (const secret of [SESSION_KEY, COLUMN_KEY, INGRESS_KEY]) {
            const error = await expectUnauthenticated(
                verify(mint({}, { secret }), secrets)
            )
            expect(error.reason).toBe('A valid workload token is required.')
        }
    })

    it('maps a null project to an empty projectId', async () => {
        await expect(
            Effect.runPromise(verify(mint({ project: null })))
        ).resolves.toMatchObject({ projectId: '' })
    })

    it('fails Unauthenticated for missing, malformed, expired or wrongly signed tokens', async () => {
        const expired = mint({ exp: NOW - 60 })
        for (const token of [
            '',
            'not-a-token',
            tamper(mint(), { sub: 'admin' }),
            expired,
            mint({ aud: 'wrong' }),
            mint({}, { secret: UNKNOWN_KEY }),
        ]) {
            const failure = await failureOf(verify(token))
            expect(failure).toBeInstanceOf(Unauthenticated)
        }
    })

    it.each([
        ['no workload or claim secrets', fakeSecrets()],
        ['unreadable accepted secrets', fakeSecrets({ fail: true })],
        ['synchronously throwing secrets', fakeSecrets({ defect: true })],
    ] as const)(
        'fails WorkloadSecretUnavailable when %s',
        async (_name, secrets) => {
            const error = await expectSecretUnavailable(verify(mint(), secrets))
            expect(error.publicMessage()).toBe(
                'Workload token verification is unavailable.'
            )
        }
    )

    it('rejects an invalid token before reporting missing secrets', async () => {
        const error = await expectUnauthenticated(
            verify('not-a-token', fakeSecrets())
        )
        expect(error).toBeInstanceOf(Unauthenticated)
    })

    it('never leaks accepted or derived secret values in errors', async () => {
        const secrets = fakeSecrets({
            workload: [WORKLOAD_KEY, 'older-workload-key'],
            claim: [CLAIM_KEY, 'older-claim-key'],
        })
        const unauthenticated = await failureOf(
            verify(mint({}, { secret: UNKNOWN_KEY }), secrets)
        )
        const unavailable = await failureOf(verify(mint(), fakeSecrets()))

        for (const failure of [unauthenticated, unavailable]) {
            const serialized = JSON.stringify(failure)
            for (const secret of [
                WORKLOAD_KEY,
                CLAIM_KEY,
                'older-workload-key',
                'older-claim-key',
                UNKNOWN_KEY,
                SESSION_KEY,
                COLUMN_KEY,
                INGRESS_KEY,
            ]) {
                expect(String(failure)).not.toContain(secret)
                expect(serialized).not.toContain(secret)
            }
        }
    })
})

import { createHmac } from 'node:crypto'

import { Cause, Effect, Exit, Option } from 'effect'
import { describe, expect, it } from 'vitest'

import { UnixAuthError } from '@deployer/effect-unix'
import { derivePurposeKeyRing } from '@deployer/shared/core/modules/node-state/purpose-keys'

import { AgentStore } from '../../../local/agent-store/agent-store'
import { NodeIdentity } from '../../mesh/services/node-identity.service'
import { NodeState } from '../../node/services/node-state/node-state.service'

import { WorkloadTokenVerifier } from './workload-token-verifier.service'

/** The key the fake `NodeState` holds; production signs with its raw UTF-8 bytes. */
const SECRET = 'test-secret'

/** Earlier generations still accepted after a rotation (newest first in the ring). */
const PREVIOUS_SECRET = 'previous-secret-gen-1'
const OLDER_SECRET = 'previous-secret-gen-0'
const RETIRED_SECRET = 'retired-secret'
const RING_GENERATION = 3

const ringConfig = {
    platformSecret: SECRET,
    platformSecretGeneration: RING_GENERATION,
    platformSecretPrevious: [
        { generation: 2, value: PREVIOUS_SECRET },
        { generation: 1, value: OLDER_SECRET },
    ],
} as const

const purposeRing = (purpose: 'workload' | 'claim' | 'session' | 'column') =>
    derivePurposeKeyRing(
        {
            generation: RING_GENERATION,
            value: SECRET,
            previous: [
                { generation: 2, value: PREVIOUS_SECRET },
                { generation: 1, value: OLDER_SECRET },
            ],
        },
        purpose
    )

/**
 * The second the tokens are minted against, and the clock the verifier reads:
 * `exp` is epoch SECONDS, so the expired cases derive from the real clock.
 */
const NOW = Math.floor(Date.now() / 1000)
const TTL_SECONDS = 7 * 24 * 60 * 60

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

/** `mintWorkloadToken`'s payload: this key order is the format. */
const claims = (patch: Partial<Claims> = {}, now = NOW): Claims => ({
    aud: 'deployer-runtime',
    sub: 'api',
    deployment: 'dep-1',
    project: 'proj-1',
    environment: 'production',
    scopes: ['identity', 'discovery'],
    iat: now,
    exp: now + TTL_SECONDS,
    ...patch,
})

/** The production token format: HS256 over the two encoded parts, keyed by the secret. */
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
    return `${signingInput}.${sign(signingInput, options.secret ?? SECRET)}`
}

/** Re-encodes the payload with a changed claim, keeping the original signature. */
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

const nodeStateWith = (config: unknown): NodeState['Service'] =>
    ({
        state: () =>
            Effect.succeed({
                agentId: 'node-a',
                configured: config !== null,
                config,
            }),
    }) as never

const unreadableNodeState = (): NodeState['Service'] =>
    ({ state: () => Effect.fail(new Error('unreadable') as never) }) as never

type RunOptions = {
    readonly nodeState?: NodeState['Service']
}

const runEffect = (token: string | undefined, options: RunOptions = {}) =>
    new WorkloadTokenVerifier()
        .verify({
            token,
            headers: {},
            signal: new AbortController().signal,
        })
        .pipe(
            Effect.provideService(
                NodeState,
                options.nodeState ?? nodeStateWith({ platformSecret: SECRET })
            ),
            Effect.provideService(NodeIdentity, { nodeId: 'node-a' } as never),
            // `verify`'s declared requirement channel names `AgentStore`: it is
            // `NodeState.state()`'s requirement, and the fake state needs nothing.
            Effect.provideService(AgentStore, {} as never)
        )

const run = (token: string | undefined, options: RunOptions = {}) =>
    Effect.runPromise(runEffect(token, options))

/** Asserts a typed failure, never a defect: a defect has no `UnixAuthError` in the cause. */
const verifyFailure = async (
    token: string | undefined,
    options: RunOptions = {}
): Promise<UnixAuthError> => {
    const exit = await Effect.runPromiseExit(runEffect(token, options))

    expect(Exit.isFailure(exit)).toBe(true)
    if (!Exit.isFailure(exit)) {
        throw new Error('expected the verifier to reject the token')
    }
    const failure = Cause.findErrorOption(exit.cause)
    expect(Option.isSome(failure)).toBe(true)
    if (Option.isNone(failure)) {
        throw new Error('expected a typed UnixAuthError, not a defect')
    }
    expect(failure.value).toBeInstanceOf(UnixAuthError)
    return failure.value
}

const expectUnauthenticated = async (
    token: string | undefined,
    options: RunOptions = {}
): Promise<void> => {
    const error = await verifyFailure(token, options)

    expect(error.status).toBe(401)
    expect(error.code).toBe('UNAUTHENTICATED')
}

describe('WorkloadTokenVerifier', () => {
    it('returns the principal a valid token claims', async () => {
        await expect(run(mint())).resolves.toEqual({
            workloadId: 'api:dep-1',
            serviceId: 'api',
            deploymentId: 'dep-1',
            projectId: 'proj-1',
            environment: 'production',
            node: 'node-a',
            scopes: ['identity', 'discovery'],
            expiresAt: (NOW + TTL_SECONDS) * 1000,
        })
    })

    it('accepts a token signed with a previous generation still in the ring', async () => {
        const nodeState = nodeStateWith({
            platformSecret: SECRET,
            platformSecretPrevious: [
                { generation: 2, value: PREVIOUS_SECRET },
                { generation: 1, value: OLDER_SECRET },
            ],
        })

        await expect(
            run(mint({}, { secret: PREVIOUS_SECRET }), { nodeState })
        ).resolves.toMatchObject({ deploymentId: 'dep-1' })
    })

    it('accepts a token signed with an older previous generation in the ring', async () => {
        const nodeState = nodeStateWith({
            platformSecret: SECRET,
            platformSecretPrevious: [
                { generation: 2, value: PREVIOUS_SECRET },
                { generation: 1, value: OLDER_SECRET },
            ],
        })

        await expect(
            run(mint({}, { secret: OLDER_SECRET }), { nodeState })
        ).resolves.toMatchObject({ deploymentId: 'dep-1' })
    })

    it('still accepts a token signed with the current secret when previous generations exist', async () => {
        const nodeState = nodeStateWith({
            platformSecret: SECRET,
            platformSecretPrevious: [
                { generation: 2, value: PREVIOUS_SECRET },
                { generation: 1, value: OLDER_SECRET },
            ],
        })

        await expect(run(mint(), { nodeState })).resolves.toMatchObject({
            deploymentId: 'dep-1',
        })
    })

    it('skips whitespace-only previous values instead of accepting them as raw keys', async () => {
        const nodeState = nodeStateWith({
            platformSecret: SECRET,
            platformSecretGeneration: 3,
            platformSecretPrevious: [
                { generation: 2, value: '   ' },
                { generation: 1, value: '\t\n' },
            ],
        })

        await expect(run(mint(), { nodeState })).resolves.toMatchObject({
            deploymentId: 'dep-1',
        })
        await expectUnauthenticated(mint({}, { secret: '   ' }), { nodeState })
        await expectUnauthenticated(mint({}, { secret: '\t\n' }), { nodeState })
    })

    it('ignores malformed previous entries deterministically without crashing', async () => {
        const nodeState = nodeStateWith({
            platformSecret: SECRET,
            platformSecretGeneration: 3,
            platformSecretPrevious: [
                null,
                'not-an-object',
                { generation: 0, value: 'zero-generation-secret' },
                { generation: -1, value: 'negative-generation-secret' },
                { generation: 1.5, value: 'float-generation-secret' },
                { generation: 3, value: 'not-earlier-secret' },
                { generation: 2, value: PREVIOUS_SECRET },
                { generation: 2, value: 'duplicate-generation-secret' },
                { generation: 2, value: PREVIOUS_SECRET },
            ],
        })

        for (const secret of [
            'zero-generation-secret',
            'negative-generation-secret',
            'float-generation-secret',
            'not-earlier-secret',
            'duplicate-generation-secret',
        ]) {
            await expectUnauthenticated(mint({}, { secret }), { nodeState })
        }
        await expect(run(mint(), { nodeState })).resolves.toMatchObject({
            deploymentId: 'dep-1',
        })
        await expect(
            run(mint({}, { secret: PREVIOUS_SECRET }), { nodeState })
        ).resolves.toMatchObject({ deploymentId: 'dep-1' })
        await expectUnauthenticated(
            mint({}, { secret: 'zero-generation-secret' }),
            { nodeState }
        )
    })

    it('rejects a token signed with a retired/unknown value with 401 UNAUTHENTICATED', async () => {
        const nodeState = nodeStateWith({
            platformSecret: SECRET,
            platformSecretPrevious: [
                { generation: 2, value: PREVIOUS_SECRET },
                { generation: 1, value: OLDER_SECRET },
            ],
        })

        await expectUnauthenticated(mint({}, { secret: RETIRED_SECRET }), {
            nodeState,
        })
    })

    it.each(['workload', 'claim'] as const)(
        'accepts tokens signed with the derived %s purpose key, current and previous generations',
        async (purpose) => {
            const nodeState = nodeStateWith(ringConfig)
            const ring = purposeRing(purpose)

            await expect(
                run(mint({}, { secret: ring.current }), { nodeState })
            ).resolves.toMatchObject({ deploymentId: 'dep-1' })
            for (const entry of ring.previous) {
                await expect(
                    run(mint({}, { secret: entry.key }), { nodeState })
                ).resolves.toMatchObject({ deploymentId: 'dep-1' })
            }
        }
    )

    it('still accepts raw-root current and previous tokens alongside the purpose rings', async () => {
        const nodeState = nodeStateWith(ringConfig)

        await expect(run(mint(), { nodeState })).resolves.toMatchObject({
            deploymentId: 'dep-1',
        })
        await expect(
            run(mint({}, { secret: PREVIOUS_SECRET }), { nodeState })
        ).resolves.toMatchObject({ deploymentId: 'dep-1' })
        await expect(
            run(mint({}, { secret: OLDER_SECRET }), { nodeState })
        ).resolves.toMatchObject({ deploymentId: 'dep-1' })
    })

    it('tries the workload purpose key first even when the claim and raw root keys differ', async () => {
        const nodeState = nodeStateWith(ringConfig)
        const workload = purposeRing('workload')
        const claim = purposeRing('claim')

        expect(workload.current).not.toBe(claim.current)
        expect(workload.current).not.toBe(SECRET)
        expect(claim.current).not.toBe(SECRET)

        await expect(
            run(mint({}, { secret: workload.current }), { nodeState })
        ).resolves.toMatchObject({ deploymentId: 'dep-1' })
        await expect(
            run(mint({}, { secret: claim.current }), { nodeState })
        ).resolves.toMatchObject({ deploymentId: 'dep-1' })
        await expect(
            run(mint({}, { secret: SECRET }), { nodeState })
        ).resolves.toMatchObject({ deploymentId: 'dep-1' })
    })

    it.each(['session', 'column'] as const)(
        'rejects a token signed with the %s purpose key with 401 UNAUTHENTICATED',
        async (purpose) => {
            const nodeState = nodeStateWith(ringConfig)
            const ring = purposeRing(purpose)

            await expectUnauthenticated(mint({}, { secret: ring.current }), {
                nodeState,
            })
            for (const entry of ring.previous) {
                await expectUnauthenticated(mint({}, { secret: entry.key }), {
                    nodeState,
                })
            }
        }
    )

    it('never leaks secret values in a rejection error', async () => {
        const nodeState = nodeStateWith(ringConfig)
        const error = await verifyFailure(
            mint({}, { secret: RETIRED_SECRET }),
            { nodeState }
        )
        const serialized = JSON.stringify(error)

        expect(error.status).toBe(401)
        expect(error.code).toBe('UNAUTHENTICATED')
        const derivedKeys = (['workload', 'claim'] as const).flatMap(
            (purpose) => {
                const ring = purposeRing(purpose)
                return [
                    ring.current,
                    ...ring.previous.map((entry) => entry.key),
                ]
            }
        )
        for (const secret of [
            SECRET,
            PREVIOUS_SECRET,
            OLDER_SECRET,
            RETIRED_SECRET,
            ...derivedKeys,
        ]) {
            expect(error.message).not.toContain(secret)
            expect(String(error)).not.toContain(secret)
            expect(serialized).not.toContain(secret)
        }
    })

    it('maps a null project to an empty project id', async () => {
        await expect(run(mint({ project: null }))).resolves.toMatchObject({
            projectId: '',
        })
    })

    it('rejects a payload changed after signing with 401 UNAUTHENTICATED', async () => {
        await expectUnauthenticated(tamper(mint(), { sub: 'admin' }))
    })

    it('rejects a token signed with another secret with 401 UNAUTHENTICATED', async () => {
        await expectUnauthenticated(
            mint({}, { secret: 'someone-elses-secret' })
        )
    })

    it('rejects an expired token with 401 UNAUTHENTICATED', async () => {
        await expectUnauthenticated(mint({ exp: NOW - 60 }))
    })

    it('rejects a token that expires exactly now with 401 UNAUTHENTICATED', async () => {
        await expectUnauthenticated(mint({ exp: NOW }))
    })

    it('rejects a token for another audience with 401 UNAUTHENTICATED', async () => {
        await expectUnauthenticated(mint({ aud: 'deployer-mesh' }))
    })

    it.each([
        ['a missing token', undefined],
        ['only two parts', 'header.payload'],
        ['an empty signature part', 'header.payload.'],
        ['parts that are not base64url', '@@@.@@@.@@@'],
        [
            'a payload that is not JSON',
            `${encode(HEADER)}.${Buffer.from('not json').toString('base64url')}.signature`,
        ],
    ] as const)('rejects %s with 401 UNAUTHENTICATED', async (_name, token) => {
        await expectUnauthenticated(token)
    })

    it.each([
        ['a foreign type', { alg: 'HS256', typ: 'JWT' }],
        ['an unsigned alg', { alg: 'none', typ: 'DEPLOYER-WORKLOAD' }],
    ] as const)(
        'rejects a header carrying %s with 401 UNAUTHENTICATED',
        async (_name, header) => {
            await expectUnauthenticated(mint({}, { header }))
        }
    )

    it.each([
        ['the node state cannot be read', unreadableNodeState()],
        ['the node is not configured', nodeStateWith(null)],
        [
            'the node holds no platform secret',
            nodeStateWith({ platformSecret: null }),
        ],
        [
            'the node holds an empty platform secret',
            nodeStateWith({ platformSecret: '' }),
        ],
        [
            'the node holds a whitespace-only platform secret',
            nodeStateWith({ platformSecret: '   ' }),
        ],
        [
            'the node holds a whitespace-only platform secret despite previous generations',
            nodeStateWith({
                platformSecret: ' \t ',
                platformSecretPrevious: [
                    { generation: 1, value: PREVIOUS_SECRET },
                ],
            }),
        ],
        [
            'the node holds only previous generations and no current secret',
            nodeStateWith({
                platformSecret: null,
                platformSecretPrevious: [
                    { generation: 1, value: PREVIOUS_SECRET },
                ],
            }),
        ],
        [
            'the node holds an empty current secret despite previous generations',
            nodeStateWith({
                platformSecret: '',
                platformSecretPrevious: [
                    { generation: 1, value: PREVIOUS_SECRET },
                ],
            }),
        ],
        [
            'the node has a secret ring with no usable values',
            nodeStateWith({
                platformSecret: null,
                platformSecretPrevious: [],
            }),
        ],
    ] as const)(
        'fails with 500 WORKLOAD_TOKEN_SECRET_UNAVAILABLE when %s',
        async (_name, nodeState) => {
            const error = await verifyFailure(mint(), { nodeState })

            expect(error.status).toBe(500)
            expect(error.code).toBe('WORKLOAD_TOKEN_SECRET_UNAVAILABLE')
        }
    )

    it('never leaks secret values in the 500 error when only previous generations exist', async () => {
        const error = await verifyFailure(mint(), {
            nodeState: nodeStateWith({
                platformSecret: null,
                platformSecretPrevious: [
                    { generation: 1, value: PREVIOUS_SECRET },
                ],
            }),
        })
        const serialized = JSON.stringify(error)

        expect(error.status).toBe(500)
        expect(error.code).toBe('WORKLOAD_TOKEN_SECRET_UNAVAILABLE')
        expect(error.message).not.toContain(PREVIOUS_SECRET)
        expect(String(error)).not.toContain(PREVIOUS_SECRET)
        expect(serialized).not.toContain(PREVIOUS_SECRET)
    })
})

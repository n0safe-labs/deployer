import { createHash, createHmac } from 'node:crypto'
import { DatabaseSync } from 'node:sqlite'

import { Clock, Effect } from 'effect'
import { describe, expect, it } from 'vitest'

import { UnixAuthError } from '@deployer/effect-unix'

import {
    AgentStore,
    agentStoreOver,
} from '../../../local/agent-store/agent-store'
import { NodeIdentity } from '../../mesh/services/node-identity.service'
import { NodeState } from '../../node/services/node-state/node-state.service'

import { WorkloadTokenVerifier } from './workload-token-verifier.service'

const NOW_SECONDS = 1_700_000_000
const NOW_MS = NOW_SECONDS * 1_000
const TTL_SECONDS = 7 * 24 * 60 * 60
const SECRET = 'current-platform-secret'
const PREVIOUS_SECRET = 'previous-platform-secret'
const ENVIRONMENT_ID = '00000000-0000-4000-8000-000000000003'
const PLATFORM_NODE_ID = '00000000-0000-4000-8000-0000000000b1'

const sha256 = (value: string): string =>
    createHash('sha256').update(value).digest('hex')

const encode = (value: unknown): string =>
    Buffer.from(JSON.stringify(value), 'utf8').toString('base64url')

const fixedClock = (millis: number): Clock.Clock => {
    const nanos = BigInt(millis) * 1_000_000n
    return {
        currentTimeMillisUnsafe: () => millis,
        currentTimeMillis: Effect.succeed(millis),
        monotonicTimeNanosUnsafe: () => nanos,
        monotonicTimeNanos: Effect.succeed(nanos),
        currentTimeNanosUnsafe: () => nanos,
        currentTimeNanos: Effect.succeed(nanos),
        sleep: () => Effect.void,
    }
}

type Claims = {
    aud: string
    v: number
    jti: string
    gen: number
    org: string
    project: string
    environment: string
    environmentId: string
    service: string
    sub: string
    workload: string
    deployment: string
    node: string
    scopes: string[]
    iat: number
    exp: number
}

const baseClaims = (): Claims => ({
    aud: 'deployer-runtime',
    v: 1,
    jti: 'credential-1',
    gen: 1,
    org: 'org-1',
    project: 'project-1',
    environment: 'production',
    environmentId: ENVIRONMENT_ID,
    service: 'api',
    sub: 'api',
    workload: 'api:production',
    deployment: 'dep-1',
    node: 'node-a',
    scopes: ['identity', 'discovery'],
    iat: NOW_SECONDS,
    exp: NOW_SECONDS + TTL_SECONDS,
})

const mintToken = (options?: {
    secret?: string
    claims?: Partial<Claims>
    header?: Record<string, unknown>
}): string => {
    const header = options?.header ?? {
        alg: 'HS256',
        typ: 'DEPLOYER-WORKLOAD',
    }
    const payload = { ...baseClaims(), ...options?.claims }
    const signingInput = `${encode(header)}.${encode(payload)}`
    const signature = createHmac(
        'sha256',
        Buffer.from(options?.secret ?? SECRET, 'utf8')
    )
        .update(signingInput)
        .digest('base64url')
    return `${signingInput}.${signature}`
}

const credentialFor = (
    token: string,
    overrides: Record<string, unknown> = {}
) => ({
    credentialId: 'credential-1',
    tokenHash: sha256(token),
    organizationId: 'org-1',
    projectId: 'project-1',
    workloadId: 'api:production',
    serviceId: 'api',
    deploymentId: 'dep-1',
    environment: 'production',
    nodeId: 'node-a',
    scopes: ['identity', 'discovery'],
    status: 'active' as const,
    generation: 1,
    issuedAt: NOW_MS,
    expiresAt: (NOW_SECONDS + TTL_SECONDS) * 1_000,
    rotatedFrom: null,
    overlapExpiresAt: null,
    revokedAt: null,
    ...overrides,
})

async function seed(options?: {
    secret?: string | null
    generation?: number
    previous?: readonly { generation: number; value: string }[]
    nodeId?: string
    platformNodeId?: string
    credentials?: readonly ReturnType<typeof credentialFor>[]
    sync?: boolean
}) {
    const store = agentStoreOver(new DatabaseSync(':memory:') as never)
    const identity = { nodeId: options?.nodeId ?? 'node-a' }
    if (options?.secret !== null) {
        await Effect.runPromise(
            new NodeState.live()
                .configure({
                    platformSecret: options?.secret ?? SECRET,
                    platformSecretGeneration: options?.generation ?? 1,
                    platformSecretPrevious: [...(options?.previous ?? [])],
                    ...(options?.platformNodeId === undefined
                        ? {}
                        : { nodeId: options.platformNodeId }),
                })
                .pipe(
                    Effect.provideService(AgentStore, store),
                    Effect.provideService(NodeIdentity, identity)
                )
        )
    }
    if (options?.sync !== false) {
        await Effect.runPromise(
            store.replaceWorkloadCredentials(
                [...(options?.credentials ?? [])],
                NOW_MS
            )
        )
    }
    return { store, identity }
}

const verifyEffect = (
    token: string | undefined,
    fixture: Awaited<ReturnType<typeof seed>>,
    nowMs = NOW_MS
) =>
    new WorkloadTokenVerifier()
        .verify({
            token,
            headers: {},
            signal: new AbortController().signal,
        })
        .pipe(
            Effect.provideService(AgentStore, fixture.store),
            Effect.provideService(NodeIdentity, fixture.identity),
            Effect.provideService(NodeState, new NodeState.live()),
            Effect.provideService(Clock.Clock, fixedClock(nowMs))
        )

const verify = (
    token: string | undefined,
    fixture: Awaited<ReturnType<typeof seed>>,
    nowMs = NOW_MS
) => Effect.runPromise(verifyEffect(token, fixture, nowMs))

const verifyFailure = async (
    token: string | undefined,
    fixture: Awaited<ReturnType<typeof seed>>,
    nowMs = NOW_MS
): Promise<UnixAuthError> => {
    const error = await Effect.runPromise(
        Effect.flip(verifyEffect(token, fixture, nowMs))
    )
    expect(error).toBeInstanceOf(UnixAuthError)
    return error
}

describe('WorkloadTokenVerifier', () => {
    it('verifies a signed token against the synced projection and returns the principal', async () => {
        const token = mintToken()
        const fixture = await seed({
            credentials: [credentialFor(token)],
        })

        await expect(verify(token, fixture)).resolves.toEqual({
            workloadId: 'api:production',
            serviceId: 'api',
            deploymentId: 'dep-1',
            projectId: 'project-1',
            environment: 'production',
            organizationId: 'org-1',
            environmentId: ENVIRONMENT_ID,
            node: 'node-a',
            scopes: ['identity', 'discovery'],
            expiresAt: (NOW_SECONDS + TTL_SECONDS) * 1_000,
            gen: 1,
            exp: NOW_SECONDS + TTL_SECONDS,
            jti: 'credential-1',
            aud: 'deployer-runtime',
            nodes: ['node-a'],
        })
    })

    it('accepts the configured platform nodeId alias for the local node', async () => {
        const token = mintToken({ claims: { node: PLATFORM_NODE_ID } })
        const fixture = await seed({
            platformNodeId: PLATFORM_NODE_ID,
            credentials: [credentialFor(token, { nodeId: PLATFORM_NODE_ID })],
        })

        await expect(verify(token, fixture)).resolves.toMatchObject({
            node: PLATFORM_NODE_ID,
            gen: 1,
            exp: NOW_SECONDS + TTL_SECONDS,
            jti: 'credential-1',
            aud: 'deployer-runtime',
            nodes: [PLATFORM_NODE_ID],
        })
    })

    it('rejects a foreign node credential even when a platform nodeId alias is configured', async () => {
        const token = mintToken({ claims: { node: 'node-other' } })
        const fixture = await seed({
            platformNodeId: PLATFORM_NODE_ID,
            credentials: [credentialFor(token, { nodeId: 'node-other' })],
        })
        const error = await verifyFailure(token, fixture)
        expect(error.code).toBe('WORKLOAD_TOKEN_WRONG_NODE')
    })

    it('accepts tokens signed with the current and previous platform secret generations', async () => {
        const currentToken = mintToken({ secret: SECRET })
        const previousToken = mintToken({
            secret: PREVIOUS_SECRET,
            claims: { jti: 'credential-2', gen: 2 },
        })
        const fixture = await seed({
            secret: SECRET,
            generation: 2,
            previous: [{ generation: 1, value: PREVIOUS_SECRET }],
            credentials: [
                credentialFor(currentToken),
                credentialFor(previousToken, {
                    credentialId: 'credential-2',
                    generation: 2,
                }),
            ],
        })

        await expect(verify(currentToken, fixture)).resolves.toMatchObject({
            workloadId: 'api:production',
        })
        await expect(verify(previousToken, fixture)).resolves.toMatchObject({
            workloadId: 'api:production',
        })
    })

    it('accepts the full scope catalogue including config.read and flags.read', async () => {
        const scopes = [
            'identity',
            'discovery',
            'config.read',
            'flags.read',
            'logs.read',
        ]
        const token = mintToken({ claims: { scopes } })
        const fixture = await seed({
            credentials: [credentialFor(token, { scopes })],
        })

        await expect(verify(token, fixture)).resolves.toMatchObject({ scopes })
    })

    it('rejects tokens with a missing or invalid environmentId claim as malformed', async () => {
        const fixture = await seed()
        const missing = mintToken({
            claims: { environmentId: undefined as unknown as string },
        })
        expect((await verifyFailure(missing, fixture)).code).toBe(
            'WORKLOAD_TOKEN_MALFORMED'
        )
        const invalid = mintToken({ claims: { environmentId: 'not-a-uuid' } })
        expect((await verifyFailure(invalid, fixture)).code).toBe(
            'WORKLOAD_TOKEN_MALFORMED'
        )
    })

    it('rejects a token signed with an unknown secret', async () => {
        const token = mintToken({ secret: 'not-the-platform-secret' })
        const fixture = await seed({
            credentials: [credentialFor(token)],
        })
        const error = await verifyFailure(token, fixture)
        expect(error.status).toBe(401)
        expect(error.code).toBe('WORKLOAD_TOKEN_SIGNATURE_INVALID')
    })

    it('rejects missing, malformed and unsupported tokens with distinct codes', async () => {
        const fixture = await seed()

        expect((await verifyFailure(undefined, fixture)).code).toBe(
            'WORKLOAD_TOKEN_MISSING'
        )
        expect((await verifyFailure('not-a-token', fixture)).code).toBe(
            'WORKLOAD_TOKEN_MALFORMED'
        )
        const wrongAlg = mintToken({
            header: { alg: 'none', typ: 'DEPLOYER-WORKLOAD' },
        })
        expect(
            (
                await verifyFailure(
                    wrongAlg,
                    await seed({
                        credentials: [credentialFor(wrongAlg)],
                    })
                )
            ).code
        ).toBe('WORKLOAD_TOKEN_UNSUPPORTED')
        const wrongAud = mintToken({ claims: { aud: 'other-service' } })
        expect((await verifyFailure(wrongAud, fixture)).code).toBe(
            'WORKLOAD_TOKEN_UNSUPPORTED'
        )
        const wrongVersion = mintToken({ claims: { v: 2 } })
        expect((await verifyFailure(wrongVersion, fixture)).code).toBe(
            'WORKLOAD_TOKEN_UNSUPPORTED'
        )
        const unknownScope = mintToken({
            claims: { scopes: ['identity', 'not.a-real-scope'] },
        })
        expect((await verifyFailure(unknownScope, fixture)).code).toBe(
            'WORKLOAD_TOKEN_UNSUPPORTED'
        )
    })

    it('reports missing platform secret as a typed 500', async () => {
        const token = mintToken()
        const fixture = await seed({ secret: null, sync: false })
        const error = await verifyFailure(token, fixture)
        expect(error.status).toBe(500)
        expect(error.code).toBe('WORKLOAD_PLATFORM_SECRET_MISSING')
    })

    it('reports store unavailability as a typed 500', async () => {
        const token = mintToken()
        const fixture = await seed({
            credentials: [credentialFor(token)],
        })
        await Effect.runPromise(fixture.store.close())
        const error = await verifyFailure(token, fixture)
        expect(error.status).toBe(500)
        expect(error.code).toBe('WORKLOAD_CREDENTIAL_STORE_UNAVAILABLE')
    })

    it('distinguishes a never-synced projection from an unknown credential', async () => {
        const token = mintToken()
        const notSynced = await seed({ sync: false })
        const notSyncedError = await verifyFailure(token, notSynced)
        expect(notSyncedError.status).toBe(503)
        expect(notSyncedError.code).toBe('WORKLOAD_CREDENTIALS_NOT_SYNCED')

        const unknownFixture = await seed({
            credentials: [
                credentialFor(token, { credentialId: 'another-credential' }),
            ],
        })
        const unknownError = await verifyFailure(token, unknownFixture)
        expect(unknownError.status).toBe(401)
        expect(unknownError.code).toBe('WORKLOAD_CREDENTIAL_UNKNOWN')
    })

    it('rejects an expired token per request via Clock', async () => {
        const token = mintToken()
        const fixture = await seed({
            credentials: [credentialFor(token)],
        })
        const error = await verifyFailure(
            token,
            fixture,
            (NOW_SECONDS + TTL_SECONDS + 1) * 1_000
        )
        expect(error.code).toBe('WORKLOAD_TOKEN_EXPIRED')
    })

    it('rejects a revoked credential immediately', async () => {
        const token = mintToken()
        const fixture = await seed({
            credentials: [
                credentialFor(token, {
                    status: 'revoked',
                    revokedAt: NOW_MS - 1_000,
                }),
            ],
        })
        const error = await verifyFailure(token, fixture)
        expect(error.code).toBe('WORKLOAD_CREDENTIAL_REVOKED')
    })

    it('accepts a retiring credential inside overlap and rejects it once overlap ends', async () => {
        const token = mintToken()
        const fixture = await seed({
            credentials: [
                credentialFor(token, {
                    status: 'retiring',
                    overlapExpiresAt: NOW_MS + 5_000,
                }),
            ],
        })

        await expect(
            verify(token, fixture, NOW_MS + 4_999)
        ).resolves.toMatchObject({ deploymentId: 'dep-1' })
        const error = await verifyFailure(token, fixture, NOW_MS + 5_000)
        expect(error.code).toBe('WORKLOAD_CREDENTIAL_RETIRED')
    })

    it('rejects a token bound to another node', async () => {
        const token = mintToken({ claims: { node: 'node-b' } })
        const fixture = await seed({
            credentials: [credentialFor(token, { nodeId: 'node-b' })],
        })
        const error = await verifyFailure(token, fixture)
        expect(error.code).toBe('WORKLOAD_TOKEN_WRONG_NODE')
    })

    it('rejects a token whose deployment does not match the synced credential', async () => {
        const token = mintToken()
        const fixture = await seed({
            credentials: [credentialFor(token, { deploymentId: 'dep-other' })],
        })
        const error = await verifyFailure(token, fixture)
        expect(error.code).toBe('WORKLOAD_TOKEN_WRONG_DEPLOYMENT')
    })

    it('rejects a token whose claims do not match the synced projection', async () => {
        const token = mintToken()
        const fixture = await seed({
            credentials: [
                credentialFor(token, { organizationId: 'org-other' }),
            ],
        })
        const error = await verifyFailure(token, fixture)
        expect(error.code).toBe('WORKLOAD_TOKEN_CLAIMS_MISMATCH')
    })

    it('rejects a token whose hash does not match the synced credential', async () => {
        const token = mintToken()
        const fixture = await seed({
            credentials: [credentialFor(token, { tokenHash: 'b'.repeat(64) })],
        })
        const error = await verifyFailure(token, fixture)
        expect(error.code).toBe('WORKLOAD_CREDENTIAL_HASH_MISMATCH')
    })

    it('never includes the bearer token or platform secret in rejection messages', async () => {
        const token = mintToken()
        const fixture = await seed({
            credentials: [credentialFor(token, { tokenHash: 'b'.repeat(64) })],
        })
        const error = await verifyFailure(token, fixture)
        expect(error.message).not.toContain(token)
        expect(error.message).not.toContain(SECRET)
        expect(error.message).not.toContain(PREVIOUS_SECRET)
    })
})

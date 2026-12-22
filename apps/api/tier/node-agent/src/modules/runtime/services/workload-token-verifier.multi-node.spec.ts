import { createHash, createHmac } from 'node:crypto'
import { DatabaseSync } from 'node:sqlite'

import { Clock, Effect } from 'effect'
import { describe, expect, it } from 'vitest'

import type { UnixAuthInput } from '@deployer/effect-unix'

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
const ENVIRONMENT_ID = '00000000-0000-4000-8000-000000000003'
const PLATFORM_NODE_ID = '00000000-0000-4000-8000-0000000000b2'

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
    nodes?: string[]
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

const mintToken = (overrides: Partial<Claims> = {}): string => {
    const header = { alg: 'HS256', typ: 'DEPLOYER-WORKLOAD' }
    const payload = { ...baseClaims(), ...overrides }
    const signingInput = `${encode(header)}.${encode(payload)}`
    const signature = createHmac('sha256', Buffer.from(SECRET, 'utf8'))
        .update(signingInput)
        .digest('base64url')
    return `${signingInput}.${signature}`
}

const credentialFor = (
    token: string,
    nodeId: string,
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
    nodeId,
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

async function seed(options: {
    readonly nodeId: string
    readonly platformNodeId?: string
    readonly credentials: readonly ReturnType<typeof credentialFor>[]
}) {
    const store = agentStoreOver(new DatabaseSync(':memory:') as never)
    const identity = { nodeId: options.nodeId }
    await Effect.runPromise(
        new NodeState.live()
            .configure({
                platformSecret: SECRET,
                platformSecretGeneration: 1,
                platformSecretPrevious: [],
                ...(options.platformNodeId === undefined
                    ? {}
                    : { nodeId: options.platformNodeId }),
            })
            .pipe(
                Effect.provideService(AgentStore, store),
                Effect.provideService(NodeIdentity, identity)
            )
    )
    await Effect.runPromise(
        store.replaceWorkloadCredentials([...options.credentials], NOW_MS)
    )
    return { store, identity }
}

const verifyEffect = (
    token: string,
    fixture: Awaited<ReturnType<typeof seed>>,
    nowMs = NOW_MS
) => {
    const input: UnixAuthInput = {
        token,
        headers: {},
        signal: new AbortController().signal,
    }
    return new WorkloadTokenVerifier()
        .verify(input)
        .pipe(
            Effect.provideService(AgentStore, fixture.store),
            Effect.provideService(NodeIdentity, fixture.identity),
            Effect.provideService(NodeState, new NodeState.live()),
            Effect.provideService(Clock.Clock, fixedClock(nowMs))
        )
}

const verifyFailure = async (
    token: string,
    fixture: Awaited<ReturnType<typeof seed>>,
    nowMs = NOW_MS
) => {
    const error = await Effect.runPromise(
        Effect.flip(verifyEffect(token, fixture, nowMs))
    )
    return error
}

describe('WorkloadTokenVerifier multi-node target set', () => {
    it('accepts a multi-node token on any node in its target set using the node-local projection', async () => {
        const token = mintToken({ node: 'node-a', nodes: ['node-a', 'node-b'] })
        const fixture = await seed({
            nodeId: 'node-b',
            credentials: [credentialFor(token, 'node-b')],
        })
        await expect(
            Effect.runPromise(verifyEffect(token, fixture))
        ).resolves.toMatchObject({
            workloadId: 'api:production',
            node: 'node-b',
            deploymentId: 'dep-1',
            gen: 1,
            exp: NOW_SECONDS + TTL_SECONDS,
            jti: 'credential-1',
            aud: 'deployer-runtime',
            nodes: ['node-a', 'node-b'],
        })
    })

    it('accepts a platform nodeId alias in the target set and local credential projection', async () => {
        const token = mintToken({
            node: PLATFORM_NODE_ID,
            nodes: [PLATFORM_NODE_ID, 'node-b'],
        })
        const fixture = await seed({
            nodeId: 'agent-node-b',
            platformNodeId: PLATFORM_NODE_ID,
            credentials: [credentialFor(token, PLATFORM_NODE_ID)],
        })
        await expect(
            Effect.runPromise(verifyEffect(token, fixture))
        ).resolves.toMatchObject({
            node: PLATFORM_NODE_ID,
            gen: 1,
            exp: NOW_SECONDS + TTL_SECONDS,
            jti: 'credential-1',
            aud: 'deployer-runtime',
            nodes: [PLATFORM_NODE_ID, 'node-b'],
        })
    })

    it('still rejects a foreign node when a platform nodeId alias is configured', async () => {
        const token = mintToken({ node: 'node-other' })
        const fixture = await seed({
            nodeId: 'agent-node-b',
            platformNodeId: PLATFORM_NODE_ID,
            credentials: [credentialFor(token, 'node-other')],
        })
        const error = await verifyFailure(token, fixture)
        expect(error.code).toBe('WORKLOAD_TOKEN_WRONG_NODE')
    })

    it('rejects a token whose target set does not include the local node', async () => {
        const token = mintToken({ node: 'node-b', nodes: ['node-b', 'node-c'] })
        const fixture = await seed({
            nodeId: 'node-a',
            credentials: [credentialFor(token, 'node-a')],
        })
        const error = await verifyFailure(token, fixture)
        expect(error.code).toBe('WORKLOAD_TOKEN_WRONG_NODE')
        expect(error.status).toBe(401)
    })

    it('rejects a revoked multi-node credential immediately', async () => {
        const token = mintToken({ node: 'node-a', nodes: ['node-a', 'node-b'] })
        const fixture = await seed({
            nodeId: 'node-b',
            credentials: [
                credentialFor(token, 'node-b', {
                    status: 'revoked',
                    revokedAt: NOW_MS - 1_000,
                }),
            ],
        })
        const error = await verifyFailure(token, fixture)
        expect(error.code).toBe('WORKLOAD_CREDENTIAL_REVOKED')
    })

    it('accepts a retiring token inside overlap and rejects it once overlap ends', async () => {
        const token = mintToken({
            gen: 1,
            node: 'node-a',
            nodes: ['node-a', 'node-b'],
        })
        const fixture = await seed({
            nodeId: 'node-b',
            credentials: [
                credentialFor(token, 'node-b', {
                    status: 'retiring',
                    overlapExpiresAt: NOW_MS + 5_000,
                }),
            ],
        })
        await expect(
            Effect.runPromise(verifyEffect(token, fixture, NOW_MS + 4_999))
        ).resolves.toMatchObject({ node: 'node-b' })
        expect((await verifyFailure(token, fixture, NOW_MS + 5_000)).code).toBe(
            'WORKLOAD_CREDENTIAL_RETIRED'
        )
    })

    it('rejects an expired multi-node token via Clock', async () => {
        const token = mintToken({ node: 'node-a', nodes: ['node-a', 'node-b'] })
        const fixture = await seed({
            nodeId: 'node-b',
            credentials: [credentialFor(token, 'node-b')],
        })
        const error = await verifyFailure(
            token,
            fixture,
            (NOW_SECONDS + TTL_SECONDS + 1) * 1_000
        )
        expect(error.code).toBe('WORKLOAD_TOKEN_EXPIRED')
    })

    it('rejects malformed nodes claims (empty or duplicates)', async () => {
        const emptyNodes = mintToken({
            node: 'node-a',
            nodes: [],
        })
        const duplicateNodes = mintToken({
            node: 'node-a',
            nodes: ['node-a', 'node-a'],
        })
        const fixture = await seed({ nodeId: 'node-a', credentials: [] })
        expect((await verifyFailure(emptyNodes, fixture)).code).toBe(
            'WORKLOAD_TOKEN_MALFORMED'
        )
        expect((await verifyFailure(duplicateNodes, fixture)).code).toBe(
            'WORKLOAD_TOKEN_MALFORMED'
        )
    })
})

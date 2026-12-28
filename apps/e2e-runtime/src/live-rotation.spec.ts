import { readFileSync, statSync } from 'node:fs'

import { Effect } from 'effect'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'

import { runAdmin, startAgent, type E2eAgent } from './helpers/agent-process'
import { headerValue, unixJsonRequest } from './helpers/runtime-http'
import {
    FULL_WORKLOAD_SCOPES,
    mintFullWorkloadToken,
    mintLimitedWorkloadToken,
    WORKLOAD_CLAIMS,
} from './helpers/tokens'

const NODE_ID = '0192f5c1-8f3b-4f2e-9a4d-2b7c1d3e5f60'
const DATABASE_URL = 'postgresql://deployer:e2e@db:5432/deployer'
const SECRET_ONE = 'a1'.repeat(32)
const FIRST_TOKEN = mintFullWorkloadToken(SECRET_ONE)
const JOIN_TOKEN = 'join-token-sentinel-e2e-only'
const PEER_SERVICE_TOKEN = 'peer-service-token-sentinel-e2e-only'
const JOIN_ADDR = '127.0.0.1:2377'

type SecretEntry = { readonly generation: number; readonly value: string }

type Projection = {
    readonly v: number
    readonly generation: number
    readonly writtenAt: string
    readonly nodeId: string
    readonly databaseUrl: string | null
    readonly platformSecret?: string | null
    readonly platformSecretPrevious?: readonly SecretEntry[]
    readonly purposes?: {
        readonly claim: {
            readonly current: string
            readonly previous: readonly {
                readonly generation: number
                readonly key: string
            }[]
        }
    } | null
    readonly node: {
        readonly nodeId: string
        readonly swarmConfig: {
            readonly mode: string
            readonly policy: string
            readonly advertiseAddr: string | null
            readonly joinAddrs: readonly string[]
        } | null
    }
}

type SecretRing = {
    readonly current: string
    readonly previous: readonly SecretEntry[]
}

const readProjection = (path: string): Projection =>
    JSON.parse(readFileSync(path, 'utf8')) as Projection

/**
 * The current projection is v2 (purpose keys); earlier agents wrote v1 (the
 * raw root ring). Keep this suite readable against either while always
 * asserting the ring the consumer and token verifier use.
 */
const claimRingOf = (projection: Projection): SecretRing => {
    if (projection.v === 1) {
        const current = projection.platformSecret
        if (current === null || current === undefined) {
            throw new Error('v1 projection has no platformSecret')
        }
        return {
            current,
            previous: projection.platformSecretPrevious ?? [],
        }
    }
    const claim = projection.purposes?.claim
    if (claim === undefined) {
        throw new Error('v2 projection has no claim purpose ring')
    }
    return {
        current: claim.current,
        previous: claim.previous.map((entry) => ({
            generation: entry.generation,
            value: entry.key,
        })),
    }
}

const modeOf = (path: string): number => statSync(path).mode & 0o777

const rawProjection = (agent: E2eAgent): string =>
    readFileSync(agent.projectionPath, 'utf8')

const assertNoCredentials = (raw: string): void => {
    for (const forbidden of [
        'joinToken',
        'peerServiceToken',
        'wireguard',
        'edge.',
        JOIN_TOKEN,
        PEER_SERVICE_TOKEN,
    ]) {
        expect(raw).not.toContain(forbidden)
    }
}

describe('real node-agent runtime door and secret rotation', () => {
    let agent: E2eAgent
    let secretTwo = ''

    const whoami = (token: string) =>
        unixJsonRequest(agent.sockets.runtime, '/api/v1/meta/whoami', {
            token,
        })

    beforeAll(async () => {
        agent = await startAgent()

        await runAdmin(agent, (admin) =>
            Effect.runPromise(
                admin.node.configure({
                    nodeId: NODE_ID,
                    strategy: 'local',
                    setupState: 'setup_done',
                    deployerVersion: '0.0.0-e2e',
                    databaseUrl: DATABASE_URL,
                    databaseProvisioning: 'local',
                    swarmConfig: {
                        mode: 'join',
                        policy: 'worker',
                        advertiseAddr: null,
                        joinToken: JOIN_TOKEN,
                        joinAddrs: [JOIN_ADDR],
                    },
                    peerServiceToken: PEER_SERVICE_TOKEN,
                    platformSecret: SECRET_ONE,
                    platformSecretGeneration: 1,
                    platformSecretPrevious: [],
                })
            )
        )
    }, 30_000)

    afterAll(async () => {
        await agent.stop()
    }, 30_000)

    it('writes an owner-only projection without the swarm or peer credentials', () => {
        const raw = rawProjection(agent)
        const projection = readProjection(agent.projectionPath)
        const ring = claimRingOf(projection)

        expect([1, 2]).toContain(projection.v)
        expect(projection.generation).toBe(1)
        expect(projection.nodeId).toBe(NODE_ID)
        expect(projection.databaseUrl).toBe(DATABASE_URL)
        expect(projection.node.nodeId).toBe(NODE_ID)
        expect(Number.isNaN(Date.parse(projection.writtenAt))).toBe(false)
        expect(projection.node.swarmConfig).toEqual({
            mode: 'join',
            policy: 'worker',
            advertiseAddr: null,
            joinAddrs: [JOIN_ADDR],
        })

        expect(modeOf(agent.secretsDir)).toBe(0o700)
        expect(modeOf(agent.projectionPath)).toBe(0o600)
        assertNoCredentials(raw)

        if (projection.v === 1) {
            expect(ring.current).toBe(SECRET_ONE)
            expect(projection.platformSecret).toBe(SECRET_ONE)
        } else {
            // v2 never serializes the raw root; only derived purpose keys leave the agent.
            expect(ring.current).toMatch(/^[0-9a-f]{64}$/)
            expect(raw).not.toContain(SECRET_ONE)
            expect(raw).not.toContain('"platformSecret"')
        }
    }, 60_000)

    it('authenticates the real minted token, serves empty Docker reads and rejects missing scopes', async () => {
        const meta = await unixJsonRequest(
            agent.sockets.runtime,
            '/api/v1/meta',
            { token: FIRST_TOKEN }
        )
        expect(meta.status).toBe(200)
        expect(meta.json).toMatchObject({ protocolVersion: 1 })
        expect(headerValue(meta.headers, 'x-deployer-runtime-version')).toBe(
            '1'
        )
        expect(headerValue(meta.headers, 'x-request-id')).toBeTruthy()

        const identity = await whoami(FIRST_TOKEN)
        expect(identity.status).toBe(200)
        expect(identity.json).toMatchObject({
            workloadId: `${WORKLOAD_CLAIMS.serviceId}:${WORKLOAD_CLAIMS.deploymentId}`,
            serviceId: WORKLOAD_CLAIMS.serviceId,
            deploymentId: WORKLOAD_CLAIMS.deploymentId,
            projectId: WORKLOAD_CLAIMS.projectId,
            environment: WORKLOAD_CLAIMS.environment,
            scopes: [...FULL_WORKLOAD_SCOPES],
            protocolVersion: 1,
        })

        const metrics = await unixJsonRequest(
            agent.sockets.runtime,
            '/api/v1/metrics',
            { token: FIRST_TOKEN }
        )
        expect(metrics.status).toBe(200)
        expect(metrics.json).toMatchObject({ containers: [] })
        expect(headerValue(metrics.headers, 'x-deployer-runtime-version')).toBe(
            '1'
        )

        const limited = mintLimitedWorkloadToken(SECRET_ONE)
        const forbidden = await unixJsonRequest(
            agent.sockets.runtime,
            '/api/v1/logs',
            { token: limited }
        )
        expect(forbidden.status).toBe(403)
        expect(forbidden.json).toMatchObject({
            code: 'FORBIDDEN',
            message: 'Workload token lacks required scope: logs.read',
        })

        const anonymous = await unixJsonRequest(
            agent.sockets.runtime,
            '/api/v1/meta/whoami'
        )
        expect(anonymous.status).toBe(401)
        expect(anonymous.json).toMatchObject({ code: 'UNAUTHENTICATED' })
    }, 60_000)

    it('rotates the platform secret, publishes generation 2 and keeps both tokens valid', async () => {
        const before = claimRingOf(readProjection(agent.projectionPath))

        const rotated = await runAdmin(agent, (admin) =>
            Effect.runPromise(admin.node.rotatePlatformSecret({}))
        )
        expect(rotated).toEqual({ generation: 2 })

        const raw = rawProjection(agent)
        const projection = readProjection(agent.projectionPath)
        const after = claimRingOf(projection)
        expect(projection.generation).toBe(2)
        expect(Number.isNaN(Date.parse(projection.writtenAt))).toBe(false)
        expect(modeOf(agent.projectionPath)).toBe(0o600)
        expect(after.current).not.toBe(before.current)
        expect(after.previous).toEqual([
            { generation: 1, value: before.current },
        ])
        assertNoCredentials(raw)

        const state = await runAdmin(agent, (admin) =>
            Effect.runPromise(admin.node.state({}))
        )
        const configured = state.config
        if (configured === null) throw new Error('node is not configured')
        if (configured.platformSecret === null) {
            throw new Error('rotation did not provide a current secret')
        }
        // Projection v2 deliberately omits the raw root, so the agent's
        // admin state is the only place to read the new signing value.
        secretTwo = configured.platformSecret
        expect(secretTwo).not.toBe(SECRET_ONE)
        expect(configured.platformSecretPrevious).toEqual([
            { generation: 1, value: SECRET_ONE },
        ])

        const rotatedToken = mintFullWorkloadToken(secretTwo)
        expect((await whoami(FIRST_TOKEN)).status).toBe(200)
        expect((await whoami(rotatedToken)).status).toBe(200)
    }, 60_000)

    it('retires generation 1, rejects its token and keeps the current generation valid', async () => {
        const retired = await runAdmin(agent, (admin) =>
            Effect.runPromise(
                admin.node.retirePlatformSecret({ generation: 1 })
            )
        )
        expect(retired.generation).toBe(2)

        const raw = rawProjection(agent)
        const projection = readProjection(agent.projectionPath)
        expect(projection.generation).toBe(2)
        expect(claimRingOf(projection).previous).toEqual([])
        expect(modeOf(agent.projectionPath)).toBe(0o600)
        expect(raw).not.toContain(SECRET_ONE)
        assertNoCredentials(raw)

        expect((await whoami(FIRST_TOKEN)).status).toBe(401)
        expect((await whoami(mintFullWorkloadToken(secretTwo))).status).toBe(
            200
        )
    }, 60_000)
})

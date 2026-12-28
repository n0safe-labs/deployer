/* eslint-disable turbo/no-undeclared-env-vars -- the opt-in Docker gate is a runtime input of this spec */
import { readdirSync } from 'node:fs'
import { resolve } from 'node:path'

import { afterAll, beforeAll, describe, expect, it } from 'vitest'

import { type MeshNodeConfigureInput } from '@deployer/node-agent-contracts'

import {
    startDockerAgent,
    type DockerAgent,
    type ProbeCommand,
} from './helpers/docker-agent'
import {
    mintFullWorkloadToken,
    mintLimitedWorkloadToken,
} from './helpers/tokens'

const enabled = process.env.E2E_RUNTIME_DOCKER === '1'
const REPO_ROOT = resolve(import.meta.dirname, '../../..')
const VECTOR_COUNT = readdirSync(resolve(REPO_ROOT, 'protocol/vectors')).filter(
    (name) => name.endsWith('.json')
).length

const NODE_ID = '0192f5c1-8f3b-4f2e-9a4d-2b7c1d3e5f63'
const DATABASE_URL = 'postgresql://deployer:docker@db:5432/deployer'
const SECRET_ONE = 'd1'.repeat(32)
const JOIN_TOKEN = 'join-token-sentinel-docker-e2e-only'
const PEER_SERVICE_TOKEN = 'peer-service-token-sentinel-docker-e2e-only'
const JOIN_ADDR = '127.0.0.1:2377'
const PROJECTION = '/state/secrets/node-secrets.json'
const SECRETS_DIR = '/state/secrets'
const WHOAMI = '/api/v1/meta/whoami'
const RUNTIME_SOCKET = '/tmp/runtime.sock'

const CONFIG: MeshNodeConfigureInput = {
    nodeId: NODE_ID,
    strategy: 'local',
    setupState: 'setup_done',
    deployerVersion: '0.0.0-e2e-docker',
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
}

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

type NodeState = {
    readonly config: {
        readonly platformSecret: string | null
        readonly platformSecretPrevious: readonly SecretEntry[]
    } | null
}

type RuntimeResponse = {
    readonly status: number
    readonly body: string
    readonly json: unknown
}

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

const probe = <T>(agent: DockerAgent, command: ProbeCommand): T =>
    agent.runProbe<T>(command)
describe.skipIf(!enabled)(
    'real node-agent container: projection, rotation and conformance',
    () => {
        let agent: DockerAgent | undefined
        let secretTwo = ''

        const currentAgent = (): DockerAgent => {
            if (agent === undefined) {
                throw new Error('docker agent missing')
            }
            return agent
        }

        const readProjection = (): Projection =>
            JSON.parse(currentAgent().readProjection()) as Projection

        const whoami = (token: string): RuntimeResponse =>
            probe<RuntimeResponse>(currentAgent(), {
                op: 'runtime-get',
                socketPath: RUNTIME_SOCKET,
                path: WHOAMI,
                token,
            })

        beforeAll(async () => {
            const startedAgent = await startDockerAgent({
                ownerSecrets: [SECRET_ONE],
            })
            agent = startedAgent
            probe(startedAgent, { op: 'configure', config: CONFIG })
        }, 180_000)

        afterAll(async () => {
            await agent?.stop()
        }, 60_000)

        it('writes the owner-only projection inside the container without swarm or peer credentials', () => {
            const runningAgent = currentAgent()
            const raw = runningAgent.readProjection()
            const projection = JSON.parse(raw) as Projection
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

            expect(runningAgent.modeOf(SECRETS_DIR)).toBe('700')
            expect(runningAgent.modeOf(PROJECTION)).toBe('600')
            assertNoCredentials(raw)

            if (projection.v === 1) {
                expect(ring.current).toBe(SECRET_ONE)
                expect(projection.platformSecret).toBe(SECRET_ONE)
            } else {
                // v2 never serializes the raw root; only derived purpose keys leave the agent.
                expect(ring.current).toMatch(/^[0-9a-f]{64}$/)
                expect(ring.previous).toEqual([])
                expect(raw).not.toContain(SECRET_ONE)
                expect(raw).not.toContain('"platformSecret"')
            }
        }, 180_000)

        it('passes the runtime conformance suite from inside the container', async () => {
            const runningAgent = currentAgent()
            const registered = probe(runningAgent, {
                op: 'register',
                input: {
                    service: 'worker',
                    replicaId: 'worker-docker-1',
                    address: 'http://worker:3000',
                    load: 0,
                    keys: [],
                    ttlMs: 120_000,
                },
            })
            expect(registered).toMatchObject({
                service: 'worker',
                replicaId: 'worker-docker-1',
            })

            const result = await runningAgent.runConformance(
                mintFullWorkloadToken(SECRET_ONE),
                mintLimitedWorkloadToken(SECRET_ONE)
            )
            if (result.timedOut || result.status !== 0) {
                throw new Error(
                    `runtime-conformance failed: status=${String(result.status)}, signal=${String(result.signal)}, timedOut=${String(result.timedOut)}\nstdout:\n${result.stdout}\nstderr:\n${result.stderr}`
                )
            }

            expect(result.stdout).toContain(
                `PASS real: ${String(VECTOR_COUNT)} passed, 0 skipped`
            )
            const reportLines = `${result.stdout}\n${result.stderr}`.split(
                /\r?\n/
            )
            expect(reportLines.some((line) => line.startsWith('FAIL'))).toBe(
                false
            )
            expect(reportLines.some((line) => line.startsWith('SKIP'))).toBe(
                false
            )
        }, 180_000)

        it('rotates to generation 2, keeps both tokens valid and reads the new root from admin state', () => {
            const runningAgent = currentAgent()
            const before = claimRingOf(readProjection())

            const rotated = probe<{ generation: number }>(runningAgent, {
                op: 'rotate',
            })
            expect(rotated).toEqual({ generation: 2 })

            const raw = runningAgent.readProjection()
            const projection = JSON.parse(raw) as Projection
            const after = claimRingOf(projection)
            expect(projection.generation).toBe(2)
            expect(Number.isNaN(Date.parse(projection.writtenAt))).toBe(false)
            expect(runningAgent.modeOf(PROJECTION)).toBe('600')
            expect(after.current).not.toBe(before.current)
            expect(after.previous).toEqual([
                { generation: 1, value: before.current },
            ])
            assertNoCredentials(raw)
            if (projection.v !== 1) {
                expect(raw).not.toContain(SECRET_ONE)
                expect(raw).not.toContain('"platformSecret"')
            }

            const state = probe<NodeState>(runningAgent, { op: 'state' })
            const configured = state.config
            if (configured === null) {
                throw new Error('node is not configured')
            }
            if (configured.platformSecret === null) {
                throw new Error('rotation did not provide a current secret')
            }
            // v2 omits the raw root from the projection; the admin door is
            // the only place to read the new signing value.
            secretTwo = configured.platformSecret
            expect(secretTwo).not.toBe(SECRET_ONE)
            expect(configured.platformSecretPrevious).toEqual([
                { generation: 1, value: SECRET_ONE },
            ])

            const oldToken = mintFullWorkloadToken(SECRET_ONE)
            const newToken = mintFullWorkloadToken(secretTwo)
            expect(whoami(oldToken).status).toBe(200)
            expect(whoami(newToken).status).toBe(200)
        }, 180_000)

        it('retires generation 1: its token is rejected and the current one stays valid', () => {
            const runningAgent = currentAgent()
            const retired = probe<{ generation: number }>(runningAgent, {
                op: 'retire',
                generation: 1,
            })
            expect(retired.generation).toBe(2)

            const raw = runningAgent.readProjection()
            const projection = JSON.parse(raw) as Projection
            expect(projection.generation).toBe(2)
            expect(claimRingOf(projection).previous).toEqual([])
            expect(runningAgent.modeOf(PROJECTION)).toBe('600')
            assertNoCredentials(raw)
            if (projection.v !== 1) {
                expect(raw).not.toContain(SECRET_ONE)
            }

            const oldToken = mintFullWorkloadToken(SECRET_ONE)
            const newToken = mintFullWorkloadToken(secretTwo)
            expect(whoami(oldToken).status).toBe(401)
            expect(whoami(newToken).status).toBe(200)
        }, 180_000)
    }
)

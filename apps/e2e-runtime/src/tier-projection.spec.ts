/* eslint-disable turbo/no-undeclared-env-vars -- the child reads its whole config from the environment this spec sets before boot */
import { spawn } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'

import { Effect } from 'effect'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'

import { runAdmin, startAgent, type E2eAgent } from './helpers/agent-process'

const REPO_ROOT = resolve(import.meta.dirname, '../../..')
const APP_ROOT = join(REPO_ROOT, 'apps/e2e-runtime')
const TIER_BOOT = join(import.meta.dirname, 'helpers/tier-boot.ts')
const BOOT_TIMEOUT_MS = 30_000

const NODE_ID = '0192f5c1-8f3b-4f2e-9a4d-2b7c1d3e5f61'
const DATABASE_URL = 'postgresql://deployer:tier@db:5432/deployer'
const SECRET_ONE = 'b1'.repeat(32)

type SecretEntry = { readonly generation: number; readonly value: string }

type Projection = {
    readonly v: number
    readonly generation: number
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
}

type SecretRing = {
    readonly current: string
    readonly previous: readonly SecretEntry[]
}

type TierBootResult = {
    readonly currentSecret: string | null
    readonly accepted: readonly string[]
    readonly generation: number
    readonly databaseUrl: string | null
    readonly localDbExists: boolean
}

type ChildResult = {
    readonly code: number | null
    readonly signal: NodeJS.Signals | null
    readonly stdout: string
    readonly stderr: string
    readonly timedOut: boolean
    readonly error: Error | undefined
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

const parseProjection = (path: string): Projection =>
    JSON.parse(readFileSync(path, 'utf8')) as Projection

const tierBootEnv = (
    agent: E2eAgent,
    projectionPath: string,
    localDbPath: string
): NodeJS.ProcessEnv => {
    const env: NodeJS.ProcessEnv = { ...process.env }
    for (const key of Object.keys(env)) {
        if (
            key.startsWith('NODE_AGENT_') ||
            key.startsWith('MESH_') ||
            key.startsWith('NODE_CONFIG_') ||
            key.startsWith('NODE_LOCAL_DB_')
        ) {
            Reflect.deleteProperty(env, key)
        }
    }
    return {
        ...env,
        PATH: process.env.PATH,
        HOME: process.env.HOME,
        NODE_ENV: 'test',
        NODE_CONFIG_SOURCE: 'projection',
        NODE_LOCAL_DB_ENABLED: 'false',
        NODE_LOCAL_DB_PATH: localDbPath,
        NODE_CONFIG_PROJECTION_PATH: projectionPath,
        NODE_AGENT_SOCKET: agent.sockets.agent,
    }
}

const runTierBoot = (
    env: NodeJS.ProcessEnv,
    cwd = APP_ROOT
): Promise<ChildResult> =>
    new Promise((resolvePromise) => {
        let stdout = ''
        let stderr = ''
        let timedOut = false
        let settled = false

        const child = spawn('bun', ['--bun', TIER_BOOT], {
            cwd,
            env,
            stdio: ['ignore', 'pipe', 'pipe'],
        })

        const finish = (
            outcome: Pick<ChildResult, 'code' | 'signal' | 'error'>
        ): void => {
            if (settled) return
            settled = true
            clearTimeout(timer)
            resolvePromise({ ...outcome, stdout, stderr, timedOut })
        }

        const timer = setTimeout(() => {
            timedOut = true
            child.kill('SIGKILL')
            finish({ code: null, signal: 'SIGKILL', error: undefined })
        }, BOOT_TIMEOUT_MS)

        child.stdout.setEncoding('utf8')
        child.stdout.on('data', (chunk: string) => {
            stdout += chunk
        })
        child.stderr.setEncoding('utf8')
        child.stderr.on('data', (chunk: string) => {
            stderr += chunk
        })
        child.once('error', (error) => {
            finish({ code: null, signal: null, error })
        })
        child.once('close', (code, signal) => {
            finish({ code, signal, error: undefined })
        })
    })

const markerOf = (stdout: string): TierBootResult => {
    const line = stdout
        .split(/\r?\n/)
        .find((candidate) => candidate.startsWith('E2E_TIER_BOOT_RESULT='))
    if (line === undefined) {
        throw new Error(`tier boot produced no marker\nstdout:\n${stdout}`)
    }
    return JSON.parse(
        line.slice('E2E_TIER_BOOT_RESULT='.length)
    ) as TierBootResult
}

describe('tier projection consumer boot', () => {
    let agent: E2eAgent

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
                    platformSecret: SECRET_ONE,
                    platformSecretGeneration: 1,
                    platformSecretPrevious: [],
                })
            )
        )
        await runAdmin(agent, (admin) =>
            Effect.runPromise(admin.node.rotatePlatformSecret({}))
        )
    }, 30_000)

    afterAll(async () => {
        await agent.stop()
    }, 30_000)

    it('reads the current secret ring and DSN from the projection without opening SQLite', async () => {
        const rotatedRing = claimRingOf(parseProjection(agent.projectionPath))
        // v2 projects the claim purpose ring; v1 projected the raw root.
        // Either way the consumer must expose exactly the ring the file carries.
        const localDbPath = join(agent.root, 'app-data/local.db')
        const result = await runTierBoot(
            tierBootEnv(agent, agent.projectionPath, localDbPath)
        )
        if (result.code !== 0 || result.timedOut) {
            throw new Error(
                `tier boot failed: code=${String(result.code)} timedOut=${String(result.timedOut)} error=${result.error?.message ?? 'none'}\nstdout:\n${result.stdout}\nstderr:\n${result.stderr}`
            )
        }

        const marker = markerOf(result.stdout)
        expect(marker.currentSecret).toBe(rotatedRing.current)
        expect(marker.accepted).toEqual([
            rotatedRing.current,
            ...rotatedRing.previous.map((entry) => entry.value),
        ])
        expect(marker.generation).toBe(2)
        expect(marker.databaseUrl).toBe(DATABASE_URL)
        expect(marker.localDbExists).toBe(false)

        expect(existsSync(localDbPath)).toBe(false)
        expect(existsSync(join(agent.root, 'app-data'))).toBe(false)
    }, 60_000)

    it('fails non-zero on a missing projection and creates no local database', async () => {
        const missingLocalDb = join(agent.root, 'missing-project', 'local.db')
        const result = await runTierBoot(
            tierBootEnv(
                agent,
                join(agent.root, 'does-not-exist', 'node-secrets.json'),
                missingLocalDb
            )
        )

        expect(result.timedOut).toBe(false)
        expect(result.code).not.toBe(0)
        expect(result.stdout).not.toContain('E2E_TIER_BOOT_RESULT=')
        expect(result.stderr).toMatch(/projection/i)
        expect(existsSync(missingLocalDb)).toBe(false)
        expect(existsSync(join(agent.root, 'missing-project'))).toBe(false)
    }, 60_000)
})

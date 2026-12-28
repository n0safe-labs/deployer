import { spawn } from 'node:child_process'
import { readdirSync } from 'node:fs'
import { join, resolve } from 'node:path'

import { Effect } from 'effect'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'

import { runAdmin, startAgent, type E2eAgent } from './helpers/agent-process'
import { startOwnerFixture, type OwnerFixture } from './helpers/owner-fixture'
import {
    mintFullWorkloadToken,
    mintLimitedWorkloadToken,
    WORKLOAD_CLAIMS,
} from './helpers/tokens'

const REPO_ROOT = resolve(import.meta.dirname, '../../..')
const CONFORMANCE_SCRIPT = join(REPO_ROOT, 'scripts/runtime-conformance.ts')
const CONFORMANCE_TIMEOUT_MS = 30_000
const VECTOR_COUNT = readdirSync(join(REPO_ROOT, 'protocol/vectors')).filter(
    (name) => name.endsWith('.json')
).length

const NODE_ID = '0192f5c1-8f3b-4f2e-9a4d-2b7c1d3e5f62'
const SECRET = 'c1'.repeat(32)

type ConformanceResult = {
    readonly code: number | null
    readonly signal: NodeJS.Signals | null
    readonly stdout: string
    readonly stderr: string
    readonly timedOut: boolean
    readonly error: Error | undefined
}

/**
 * Run the conformance script asynchronously: the real agent lives in another
 * process, but keeping this side's event loop free is still what lets the
 * timeout and socket teardown run.
 */
function runConformance(
    socketPath: string,
    token: string,
    tokenNoLogs: string
): Promise<ConformanceResult> {
    return new Promise((resolvePromise) => {
        let stdout = ''
        let stderr = ''
        let timedOut = false
        let settled = false

        const child = spawn(
            'bun',
            [
                '--bun',
                CONFORMANCE_SCRIPT,
                '--socket',
                socketPath,
                '--token',
                token,
                '--token-no-logs',
                tokenNoLogs,
                '--token-no-new-scopes',
                tokenNoLogs,
            ],
            { cwd: REPO_ROOT, env: process.env }
        )

        const finish = (
            outcome: Pick<ConformanceResult, 'code' | 'signal' | 'error'>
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
        }, CONFORMANCE_TIMEOUT_MS)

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
}

describe('runtime protocol conformance over the real agent', () => {
    let agent: E2eAgent | undefined
    let ownerFixture: OwnerFixture | undefined

    beforeAll(async () => {
        const startedAgent = await startAgent()
        agent = startedAgent

        await runAdmin(startedAgent, (admin) =>
            Effect.runPromise(
                admin.node.configure({
                    nodeId: NODE_ID,
                    strategy: 'local',
                    setupState: 'setup_done',
                    deployerVersion: '0.0.0-e2e',
                    databaseUrl: 'postgresql://deployer:conf@db:5432/deployer',
                    databaseProvisioning: 'local',
                    platformSecret: SECRET,
                    platformSecretGeneration: 1,
                    platformSecretPrevious: [],
                })
            )
        )

        // The conformance discovery vector resolves a service named `worker`.
        await runAdmin(startedAgent, (admin) =>
            Effect.runPromise(
                admin.directory.register({
                    service: 'worker',
                    replicaId: 'worker-e2e-1',
                    address: 'http://worker:3000',
                    load: 0,
                    keys: [],
                    ttlMs: 120_000,
                })
            )
        )

        ownerFixture = await startOwnerFixture({
            agentSocketPath: startedAgent.sockets.agent,
            secrets: [SECRET],
        })
    }, 30_000)

    afterAll(async () => {
        try {
            await ownerFixture?.stop().catch(() => undefined)
        } finally {
            await agent?.stop()
        }
    }, 30_000)

    it('passes every real-mode vector with 0 skipped', async () => {
        const startedAgent = agent
        if (startedAgent === undefined) throw new Error('agent missing')
        const result = await runConformance(
            startedAgent.sockets.runtime,
            mintFullWorkloadToken(SECRET),
            mintLimitedWorkloadToken(SECRET)
        )
        if (
            result.error !== undefined ||
            result.timedOut ||
            result.code !== 0
        ) {
            throw new Error(
                `runtime-conformance failed: status=${String(result.code)}, signal=${String(result.signal)}, timedOut=${String(result.timedOut)}, error=${result.error?.message ?? 'none'}\nstdout:\n${result.stdout}\nstderr:\n${result.stderr}`
            )
        }

        expect(result.stdout).toContain(
            `PASS real: ${String(VECTOR_COUNT)} passed, 0 skipped`
        )
        const reportLines = `${result.stdout}\n${result.stderr}`.split(/\r?\n/)
        expect(reportLines.some((line) => line.startsWith('FAIL'))).toBe(false)
        expect(reportLines.some((line) => line.startsWith('SKIP'))).toBe(false)

        expect(ownerFixture).toBeDefined()
        if (ownerFixture === undefined) throw new Error('owner fixture missing')
        const calls = ownerFixture.calls
        for (const procedure of [
            'workloadConfig',
            'flags',
            'jobs',
            'jobRuns',
            'jobEnqueue',
            'jobGet',
        ] as const) {
            expect(
                calls.some(
                    (call) =>
                        call.procedure === procedure &&
                        call.serviceId === WORKLOAD_CLAIMS.serviceId &&
                        call.deploymentId === WORKLOAD_CLAIMS.deploymentId
                )
            ).toBe(true)
        }
    }, 60_000)

    it('enforces owner fixture auth and echoes full-token claims', async () => {
        expect(ownerFixture).toBeDefined()
        if (ownerFixture === undefined) throw new Error('owner fixture missing')
        const fixture = ownerFixture
        const limited = mintLimitedWorkloadToken(SECRET)
        const full = mintFullWorkloadToken(SECRET)
        const bearer = (token: string): { authorization: string } => ({
            authorization: `Bearer ${token}`,
        })

        const unauthenticated = await fetch(
            `${fixture.origins.project}/workload/config`
        )
        expect(unauthenticated.status).toBe(401)
        await expect(unauthenticated.json()).resolves.toMatchObject({
            code: 'UNAUTHORIZED',
            data: {
                statusCode: 401,
                code: 'UNAUTHORIZED',
                orpcCode: 'UNAUTHORIZED',
            },
        })

        const forbidden = [
            `${fixture.origins.project}/workload/config`,
            `${fixture.origins.runtime}/workload/flags`,
            `${fixture.origins.runtime}/workload/jobs`,
        ]
        for (const url of forbidden) {
            const response = await fetch(url, { headers: bearer(limited) })
            expect(response.status).toBe(403)
            await expect(response.json()).resolves.toMatchObject({
                code: 'FORBIDDEN',
                data: { statusCode: 403, code: 'FORBIDDEN' },
            })
        }

        const config = await fetch(
            `${fixture.origins.project}/workload/config`,
            { headers: bearer(full) }
        )
        expect(config.status).toBe(200)
        await expect(config.json()).resolves.toMatchObject({
            serviceId: WORKLOAD_CLAIMS.serviceId,
            deploymentId: WORKLOAD_CLAIMS.deploymentId,
            projectId: WORKLOAD_CLAIMS.projectId,
            environment: WORKLOAD_CLAIMS.environment,
            variables: expect.arrayContaining([
                expect.objectContaining({
                    key: 'DATABASE_URL',
                    secret: true,
                    value: null,
                }),
            ]),
        })

        const flags = await fetch(`${fixture.origins.runtime}/workload/flags`, {
            headers: bearer(full),
        })
        expect(flags.status).toBe(200)
        const flagsBody = (await flags.json()) as {
            readonly evaluations?: unknown
        }
        expect(flagsBody.evaluations).toBeDefined()

        const jobs = await fetch(`${fixture.origins.runtime}/workload/jobs`, {
            headers: bearer(full),
        })
        expect(jobs.status).toBe(200)
        await expect(jobs.json()).resolves.toMatchObject({
            jobs: expect.arrayContaining([
                expect.objectContaining({ id: 'job-1' }),
            ]),
        })

        const runs = await fetch(
            `${fixture.origins.runtime}/workload/jobs/job-1/runs`,
            { headers: bearer(full) }
        )
        expect(runs.status).toBe(200)
        const runsBody = (await runs.json()) as { readonly runs?: unknown }
        expect(runsBody.runs).toBeDefined()
    }, 60_000)
})

import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { request as httpRequest } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { afterEach, describe, expect, it } from 'vitest'

import { runConformanceCli } from './cli'
import { FakeAgent, FakeAgentUnavailableError } from './fake-agent'
import { DEFAULT_VECTORS_DIR, loadVectors, runConformance } from './runner'

const tempDirs: string[] = []
const agents: FakeAgent[] = []

afterEach(async () => {
    for (const agent of agents.splice(0)) await agent.close()
    for (const dir of tempDirs.splice(0)) {
        rmSync(dir, { recursive: true, force: true })
    }
})

function tempDir(): string {
    const dir = mkdtempSync(join(tmpdir(), 'runtime-protocol-spec-'))
    tempDirs.push(dir)
    return dir
}

function rawGet(
    socketPath: string,
    path: string,
    headers: Record<string, string>
): Promise<{ status: number; body: Record<string, unknown> }> {
    return new Promise((resolve, reject) => {
        const req = httpRequest(
            { socketPath, path, method: 'GET', headers, agent: false },
            (res) => {
                const chunks: Buffer[] = []
                res.on('data', (chunk: Buffer) => chunks.push(chunk))
                res.on('end', () => {
                    resolve({
                        status: res.statusCode ?? 0,
                        body: JSON.parse(
                            Buffer.concat(chunks).toString('utf8')
                        ) as Record<string, unknown>,
                    })
                })
                res.on('error', reject)
            }
        )
        req.on('error', reject)
        req.end()
    })
}

describe('conformance runner against the fake agent', () => {
    it('passes every checked-in vector against the in-process fake agent', async () => {
        const report = await runConformance({
            vectorsDir: DEFAULT_VECTORS_DIR,
            target: { kind: 'fake-agent' },
        })
        expect(report.exitCode).toBe(0)
        expect(report.status).toBe('passed')
        expect(report.summary.fail).toBe(0)
        expect(report.summary.skip).toBe(0)
        expect(report.summary.unavailable).toBe(0)
        expect(report.summary.pass).toBe(report.summary.total)
        expect(report.summary.total).toBeGreaterThanOrEqual(40)
    })

    it('runs the CLI with --fake-agent --filter --json', async () => {
        let output = ''
        const code = await runConformanceCli(
            [
                '--vectors',
                DEFAULT_VECTORS_DIR,
                '--fake-agent',
                '--filter',
                'unary',
                '--json',
            ],
            (chunk) => {
                output += chunk
            }
        )
        expect(code).toBe(0)
        const report = JSON.parse(output) as {
            exitCode: number
            results: { status: string; category: string }[]
        }
        expect(report.exitCode).toBe(0)
        expect(report.results.length).toBeGreaterThan(0)
        expect(
            report.results.every((result) => result.category === 'unary')
        ).toBe(true)
        expect(report.results.every((result) => result.status === 'pass')).toBe(
            true
        )
    })

    it('returns unavailable/skip (never pass) for a missing socket target, exit 2', async () => {
        const dir = tempDir()
        const report = await runConformance({
            vectorsDir: DEFAULT_VECTORS_DIR,
            target: { kind: 'socket', socketPath: join(dir, 'absent.sock') },
        })
        expect(report.exitCode).toBe(2)
        expect(report.status).toBe('incomplete')
        expect(report.summary.fail).toBe(0)
        expect(report.summary.unavailable).toBeGreaterThan(0)
        expect(report.summary.skip).toBeGreaterThan(0)
        const unavailable = report.results.filter(
            (result) => result.status === 'unavailable'
        )
        for (const result of unavailable) {
            expect(result.reason?.code).toBe('socket-unavailable')
        }
        const fakeOnly = report.results.filter(
            (result) => result.reason?.code === 'requires-fake-agent'
        )
        expect(fakeOnly.every((result) => result.status === 'skip')).toBe(true)
        // Only the socket none-requirement vectors may pass.
        const passed = report.results.filter(
            (result) => result.status === 'pass'
        )
        expect(passed.every((result) => result.category === 'socket')).toBe(
            true
        )

        let output = ''
        const code = await runConformanceCli(
            [
                '--vectors',
                DEFAULT_VECTORS_DIR,
                '--socket',
                join(dir, 'absent.sock'),
                '--json',
            ],
            (chunk) => {
                output += chunk
            }
        )
        expect(code).toBe(2)
        const parsed = JSON.parse(output) as { exitCode: number }
        expect(parsed.exitCode).toBe(2)
    })

    it('validates vector schema strictly and returns typed config errors (exit 2)', async () => {
        const dir = tempDir()
        writeFileSync(
            join(dir, 'bad.json'),
            JSON.stringify({
                name: 'bad',
                category: 'unknown',
                request: {
                    method: 'GET',
                    path: '/api/v1/x',
                    headers: {},
                },
                expect: { status: 200 },
                extra: true,
            })
        )
        const report = await runConformance({
            vectorsDir: dir,
            target: { kind: 'fake-agent' },
        })
        expect(report.exitCode).toBe(2)
        expect(report.status).toBe('error')
        expect(report.error?.code).toBe('invalid-vector-schema')
        const issues = (
            report.error?.details as { issues?: { file: string }[] } | undefined
        )?.issues
        expect(issues?.[0]?.file).toBe('bad.json')

        let output = ''
        const cliCode = await runConformanceCli(
            ['--vectors', dir, '--fake-agent', '--json'],
            (chunk) => {
                output += chunk
            }
        )
        expect(cliCode).toBe(2)
        expect(
            (JSON.parse(output) as { error: { code: string } }).error.code
        ).toBe('invalid-vector-schema')

        const invalidArgs = await runConformanceCli([], () => undefined)
        expect(invalidArgs).toBe(2)
        const badFilter = await runConformanceCli(
            ['--fake-agent', '--filter', 'nope'],
            () => undefined
        )
        expect(badFilter).toBe(2)
        const badVectors = loadVectors(join(dir, 'missing'))
        expect(badVectors.ok).toBe(false)
        if (!badVectors.ok) {
            expect(badVectors.reason.code).toBe('vectors-dir-unavailable')
        }
    })
})

describe('fake agent transport rules', () => {
    it('enforces feature gating with 412 details while keeping meta.info callable', async () => {
        const agent = await FakeAgent.start({ features: [] })
        agents.push(agent)
        const meta = await rawGet(agent.socketPath, '/api/v1/meta', {
            authorization: 'Bearer test-token',
            'x-deployer-runtime-version': '1',
        })
        expect(meta.status).toBe(200)
        expect(meta.body.features).toEqual([])

        const whoami = await rawGet(agent.socketPath, '/api/v1/meta/whoami', {
            authorization: 'Bearer test-token',
            'x-deployer-runtime-version': '1',
        })
        expect(whoami.status).toBe(412)
        expect(whoami.body.code).toBe('FAILED_PRECONDITION')
        expect(whoami.body.details).toEqual({
            feature: 'identity',
            supportedFeatures: [],
        })

        const discovery = await rawGet(
            agent.socketPath,
            '/api/v1/discovery/services',
            {
                authorization: 'Bearer test-token',
                'x-deployer-runtime-version': '1',
            }
        )
        expect(discovery.status).toBe(412)
        expect(discovery.body.details).toEqual({
            feature: 'discovery',
            supportedFeatures: [],
        })

        const logs = await rawGet(agent.socketPath, '/api/v1/logs', {
            authorization: 'Bearer test-token',
            'x-deployer-runtime-version': '1',
        })
        expect(logs.status).toBe(412)
        expect(logs.body.details).toEqual({
            feature: 'logs',
            supportedFeatures: [],
        })
    })

    it('exposes whoami introspection and usage quota policy fixtures', async () => {
        const agent = await FakeAgent.start()
        agents.push(agent)
        const headers = {
            authorization: 'Bearer tok_app_full',
            'x-deployer-runtime-version': '1',
        }
        const whoami = await rawGet(
            agent.socketPath,
            '/api/v1/meta/whoami',
            headers
        )
        expect(whoami.status).toBe(200)
        expect(whoami.body).toMatchObject({
            gen: 1,
            exp: 1_900_000_000,
            jti: 'cred_conformance_1',
            aud: 'deployer-runtime',
            nodes: ['node_conformance'],
            effectivePolicy: {
                deniedProcedures: [],
                scopeKind: 'workload',
                scopeRef: 'wl_conformance',
                revision: 1,
            },
            quota: { source: 'runtime_defaults' },
        })
        expect(whoami.body.features).toContain('usage')

        const defaults = await rawGet(
            agent.socketPath,
            '/api/v1/usage',
            headers
        )
        expect(defaults.status).toBe(200)
        expect(defaults.body).toMatchObject({
            quota: { source: 'runtime_defaults' },
        })

        const policy = await rawGet(agent.socketPath, '/api/v1/usage', {
            ...headers,
            'x-deployer-test-case': 'runtime-policy',
        })
        expect(policy.status).toBe(200)
        expect(policy.body).toMatchObject({
            quota: {
                source: 'runtime_policy',
                policyId: 'policy_conformance_1',
                scopeKind: 'workload',
                scopeRef: 'wl_conformance',
                revision: 2,
                fetchedAt: '2026-01-01T00:00:00.000Z',
                leaseRetryAfterMs: 500,
                remaining: { requests: 5, mutations: 4 },
            },
        })

        const unavailable = await rawGet(agent.socketPath, '/api/v1/usage', {
            ...headers,
            'x-deployer-test-case': 'quota-policy-unavailable',
        })
        expect(unavailable.status).toBe(503)
        expect(unavailable.body).toMatchObject({
            code: 'UNAVAILABLE',
            reason: 'quota_policy_unavailable',
            retryable: true,
        })
    })

    it('returns typed unavailable when it cannot bind its socket', async () => {
        await expect(
            FakeAgent.start({ socketPath: '/dev/null/nope.sock' })
        ).rejects.toBeInstanceOf(FakeAgentUnavailableError)
        try {
            await FakeAgent.start({ socketPath: '/dev/null/nope.sock' })
        } catch (error) {
            expect(error).toBeInstanceOf(FakeAgentUnavailableError)
            if (error instanceof FakeAgentUnavailableError) {
                expect(error.status).toBe('unavailable')
                expect(error.reason).toBe('socket-bind-failed')
                expect(error.message.length).toBeGreaterThan(0)
            }
        }
    })

    it('enforces the body limit while streaming chunked bodies', async () => {
        const agent = await FakeAgent.start({ bodyLimitBytes: 32 })
        agents.push(agent)
        const outcome = await new Promise<{
            status: number
            connection: string | undefined
            body: Record<string, unknown>
        }>((resolve, reject) => {
            const req = httpRequest(
                {
                    socketPath: agent.socketPath,
                    path: '/api/v1/conformance/length',
                    method: 'POST',
                    agent: false,
                    headers: {
                        authorization: 'Bearer test-token',
                        'x-deployer-runtime-version': '1',
                        'content-type': 'application/octet-stream',
                        'transfer-encoding': 'chunked',
                    },
                },
                (res) => {
                    const chunks: Buffer[] = []
                    res.on('data', (chunk: Buffer) => chunks.push(chunk))
                    res.on('end', () => {
                        resolve({
                            status: res.statusCode ?? 0,
                            connection: res.headers.connection,
                            body: JSON.parse(
                                Buffer.concat(chunks).toString('utf8')
                            ) as Record<string, unknown>,
                        })
                    })
                    res.on('error', reject)
                }
            )
            req.on('error', reject)
            req.write(Buffer.alloc(20, 'a'))
            setTimeout(() => {
                req.write(Buffer.alloc(20, 'a'))
                req.end()
            }, 5)
        })
        expect(outcome.status).toBe(413)
        expect(outcome.connection).toBe('close')
        expect(outcome.body.code).toBe('RESOURCE_EXHAUSTED')
    })

    it('serves health and the OpenAPI document without auth or version headers', async () => {
        const agent = await FakeAgent.start()
        agents.push(agent)
        const health = await rawGet(agent.socketPath, '/health', {})
        expect(health.status).toBe(200)
        expect(health.body.status).toBe('ok')
        const spec = await rawGet(agent.socketPath, '/openapi.json', {})
        expect(spec.status).toBe(200)
        expect(spec.body.openapi).toBe('3.1.0')
    })
})

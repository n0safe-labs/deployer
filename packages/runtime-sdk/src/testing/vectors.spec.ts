import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { afterEach, describe, expect, it } from 'vitest'

import { FakeRuntimeAgent } from './fake-agent'
import {
    loadVectors,
    requireVectors,
    runVectorsAgainstAgent,
    type VectorSkipReason,
} from './vectors'

const agents: FakeRuntimeAgent[] = []
const directories: string[] = []

afterEach(async () => {
    await Promise.all(agents.map((agent) => agent.close()))
    agents.length = 0
    for (const directory of directories) {
        rmSync(directory, { recursive: true, force: true })
    }
    directories.length = 0
})

const ALLOWED_SKIP_REASONS: readonly VectorSkipReason[] = [
    'vectors-unavailable',
    'unsupported-path',
    'unsupported-requires',
    'unsupported-socket',
    'unsupported-body',
    'unsupported-expectation',
]

describe('runtime protocol vectors', () => {
    it('reports a missing vectors directory as typed unavailable, never pass', async () => {
        const loaded = await loadVectors({
            directory: join(
                tmpdir(),
                'runtime-sdk-definitely-missing-vectors',
                'nope'
            ),
        })
        expect(loaded.available).toBe(false)
        if (loaded.available) return
        expect(loaded.reason).toBe('vectors-unavailable')
        await expect(
            requireVectors({ directory: loaded.directory })
        ).rejects.toMatchObject({
            code: 'VECTORS_UNAVAILABLE',
            reason: 'vectors-unavailable',
        })
    })

    it('loads checked-in JSON vectors and validates their basic shape', async () => {
        const loaded = await loadVectors()
        if (!loaded.available) {
            // Typed unavailable is reported, never treated as a passing suite.
            expect(loaded.reason).toBe('vectors-unavailable')
            expect(loaded.message).toContain('protocol/vectors')
            return
        }
        expect(loaded.vectors.length).toBeGreaterThan(0)
        for (const vector of loaded.vectors) {
            expect(vector.name).toBeTruthy()
            expect(vector.category).toBeTruthy()
            expect(vector.request.method).toMatch(/^[A-Z]+$/u)
            expect(vector.request.path.startsWith('/api/v1/')).toBe(true)
        }
    })

    it('reads synthetic vector files deterministically', async () => {
        const directory = mkdtempSync(join(tmpdir(), 'runtime-vectors-'))
        directories.push(directory)
        writeFileSync(
            join(directory, 'b.json'),
            JSON.stringify({
                name: 'b-vector',
                category: 'version',
                request: {
                    method: 'GET',
                    path: '/api/v1/meta',
                    headers: {},
                },
                expect: { status: 426, errorCode: 'FAILED_PRECONDITION' },
            })
        )
        writeFileSync(
            join(directory, 'a.json'),
            JSON.stringify({
                name: 'a-vector',
                category: 'unary',
                request: {
                    method: 'GET',
                    path: '/api/v1/meta',
                    headers: {
                        authorization: 'Bearer test-token',
                        'x-deployer-runtime-version': '1',
                    },
                },
                expect: { status: 200 },
            })
        )
        const loaded = await loadVectors({ directory })
        expect(loaded.available).toBe(true)
        if (!loaded.available) return
        expect(loaded.vectors.map((vector) => vector.name)).toEqual([
            'a-vector',
            'b-vector',
        ])
    })

    it('executes SDK-relevant vectors against the fake agent and skips conformance-only paths typedly', async () => {
        const loaded = await loadVectors()
        if (!loaded.available) {
            expect(loaded.reason).toBe('vectors-unavailable')
            return
        }
        const agent = await FakeRuntimeAgent.start()
        agents.push(agent)
        const summary = await runVectorsAgainstAgent(loaded.vectors, agent)

        const failures = summary.results.filter(
            (result) => result.status === 'fail'
        )
        expect(failures).toEqual([])
        expect(summary.failed).toBe(0)
        expect(summary.passed).toBeGreaterThan(0)
        expect(summary.results).toHaveLength(loaded.vectors.length)
        expect(summary.passed + summary.skipped + summary.failed).toBe(
            loaded.vectors.length
        )

        for (const result of summary.results) {
            if (result.status !== 'skip') continue
            expect(ALLOWED_SKIP_REASONS).toContain(result.reason)
            expect(result.message.length).toBeGreaterThan(0)
        }

        const byName = new Map(
            summary.results.map((result) => [result.vector.name, result])
        )

        // Real contract paths are served by the fake agent and pass.
        for (const name of [
            'auth-missing-token',
            'auth-whoami-success',
            'auth-missing-scope',
            'auth-expired-token',
            'auth-wrong-audience-token',
            'auth-wrong-deployment-token',
            'version-meta-negotiation',
            'version-missing-header',
            'version-non-numeric',
            'version-too-old',
            'version-too-new',
            'sse-real-logs-resume',
            'sse-real-logs-stream',
            'sse-malformed-cursor',
            'sse-resume-beyond-retention',
            'auth-logs-emit-missing-scope',
            'unary-logs-emit',
            'unary-logs-emit-malformed',
            'unary-logs-history',
            'unary-logs-history-invalid-cursor',
            'unary-logs-history-expired-cursor',
            'sse-logs-history-stream',
            'sse-logs-history-handoff',
            'unary-metrics-catalog',
            'unary-metrics-series',
            'unary-metrics-series-empty',
            'unary-metrics-series-unknown',
            'unary-metrics-scrape',
            'unary-metrics-scrape-unconfigured',
            'unary-usage-get',
            'unary-usage-no-samples',
            'unary-health-get',
            'unary-health-report',
            'unary-health-report-unsupported-runner',
            'unary-storage-volumes',
            'unary-storage-presign-get',
            'unary-storage-presign-put',
            'unary-storage-presign-get-traversal',
            'unary-storage-presign-get-outside-prefix',
            'unary-storage-presign-provider-unconfigured',
            'auth-storage-presign-put-missing-scope',
            'auth-storage-volumes-missing-scope',
            'unary-storage-credential-redeem',
            'error-storage-credential-redeem-wrong-ref',
            'unary-storage-credential-redeem-sts-unconfigured',
            'unary-database-list',
            'unary-database-connection-helper',
            'unary-database-rotate-credentials',
            'auth-database-rotate-missing-scope',
            'unary-database-branch-create-engine-unsupported',
            'error-database-branch-create-invalid-ttl',
            'unary-database-branch-create-quota',
            'unary-database-branch-create',
            'unary-database-branch-delete',
            'unary-database-branches-list',
            'unary-secret-list',
            'unary-secret-list-include-values',
            'unary-secret-read',
            'unary-secret-read-bulk',
            'error-secret-read-unknown',
            'unary-secret-read-step-up-required',
            'unary-secret-read-provider-unavailable',
            'unary-secret-rotate',
            'unary-secret-rotate-unsupported',
            'unary-secret-rotate-platform-secret',
            'auth-secret-read-missing-scope',
            'socket-enoent',
            'socket-econnrefused',
            'auth-events-publish-missing-scope',
            'auth-jobs-create-missing-scope',
            'auth-processes-create-missing-scope',
            'auth-processes-exec-missing-scope',
            'auth-schedules-create-missing-scope',
            'error-events-conflict',
            'error-events-cursor-expired',
            'error-events-payload-too-large',
            'error-jobs-await-conflict',
            'error-jobs-await-timeout',
            'error-jobs-payload-too-large',
            'error-processes-create-cosign-unavailable',
            'error-processes-create-egress-unavailable',
            'error-processes-create-engine',
            'error-processes-create-invalid-digest',
            'error-processes-create-kill-switch',
            'error-processes-exec-approval',
            'error-processes-exec-missing',
            'error-schedules-placement-unsupported',
            'error-schedules-row-version-conflict',
            'rate-limit-processes-create-quota',
            'sse-events-lifecycle-resume',
            'sse-events-lifecycle-stream',
            'sse-process-logs-resume',
            'sse-process-logs-stream',
            'unary-events-publish',
            'unary-jobs-await',
            'unary-jobs-cancel',
            'unary-jobs-create',
            'unary-jobs-get',
            'unary-jobs-list',
            'unary-processes-create',
            'unary-processes-exec',
            'unary-processes-get',
            'unary-processes-list',
            'unary-processes-restart',
            'unary-processes-stop',
            'unary-processes-task-get',
            'unary-processes-task-run',
            'unary-schedules-create',
            'unary-schedules-delete',
            'unary-schedules-get',
            'unary-schedules-list',
            'unary-schedules-pause',
            'unary-schedules-resume',
            'unary-schedules-run-get',
            'unary-schedules-run-now',
            'unary-schedules-runs',
            'unary-schedules-update',
            'auth-peer-assertion-missing-scope',
            'auth-peer-verify-missing-scope',
            'error-peer-assertion-grant-missing',
            'error-peer-verify-malformed',
            'unary-peer-assertion',
            'unary-peer-verify',
            'auth-access-log-missing-scope',
            'error-access-log-cursor-expired',
            'error-access-log-host-not-owned',
            'error-access-log-invalid-cursor',
            'error-access-log-source-unconfigured',
            'unary-access-log',
        ]) {
            const result = byName.get(name)
            expect(
                result,
                `expected vector ${name} to be present`
            ).toBeDefined()
            expect(
                result?.status,
                `expected vector ${name} to pass, got ${JSON.stringify(result)}`
            ).toBe('pass')
        }

        // Conformance-only fixture paths are skipped with a typed reason.
        const conformanceVectors = summary.results.filter((result) =>
            result.vector.request.path.includes('/conformance/')
        )
        expect(conformanceVectors.length).toBeGreaterThan(0)
        for (const result of conformanceVectors) {
            if (result.status === 'skip') {
                expect(result.reason).toBe('unsupported-path')
            } else {
                // socket-epipe targets a conformance path with status 0; it
                // must never be reported as pass if skipped.
                expect(result.status).not.toBe('pass')
            }
        }
    })
})

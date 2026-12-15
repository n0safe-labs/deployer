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
            'socket-enoent',
            'socket-econnrefused',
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

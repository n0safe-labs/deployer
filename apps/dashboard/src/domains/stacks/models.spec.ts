import { describe, expect, it } from 'vitest'

import {
    actionGate,
    boundLogLines,
    clampLogTail,
    describeStackError,
    formatOperation,
    formatTimestamp,
    hashMatches,
    isValidComposePath,
    isValidSha256Hex,
    legalActions,
    MAX_COMPOSE_BYTES,
    MAX_LOG_TAIL,
    shortHash,
    stackStatusTone,
    validateComposeContent,
    validateComposePath,
} from './models'

describe('compose stack dashboard model', () => {
    it('maps statuses to honest tones', () => {
        expect(stackStatusTone('running')).toBe('success')
        expect(stackStatusTone('degraded')).toBe('warn')
        expect(stackStatusTone('failed')).toBe('danger')
        expect(stackStatusTone('deploying')).toBe('info')
    })

    it('gates actions during active operations and removing status', () => {
        for (const action of legalActions({ status: 'deploying' })) {
            expect(action.allowed).toBe(false)
        }
        expect(actionGate({ status: 'running' }, 'up').allowed).toBe(true)
        expect(actionGate({ status: 'stopped' }, 'down').allowed).toBe(true)
        expect(actionGate({ status: 'running' }, 'redeploy').destructive).toBe(
            true
        )
        expect(
            actionGate({ status: 'running', sourceKind: 'paste' }, 'gitSync')
                .allowed
        ).toBe(false)
        expect(
            actionGate(
                {
                    status: 'running',
                    sourceKind: 'git',
                    sourceProvider: 'github',
                },
                'gitSync'
            ).allowed
        ).toBe(true)
        expect(
            actionGate(
                { status: 'running', hasActiveOperation: true },
                'update'
            ).allowed
        ).toBe(false)
        expect(actionGate({ status: 'removing' }, 'down').allowed).toBe(false)
    })

    it('validates compose paths, content bounds and hashes', () => {
        expect(isValidComposePath('compose.yaml')).toBe(true)
        expect(isValidComposePath('deploy/compose.prod.yml')).toBe(true)
        expect(isValidComposePath('../compose.yaml')).toBe(false)
        expect(isValidComposePath('/etc/compose.yaml')).toBe(false)
        expect(isValidComposePath('a\\b.yml')).toBe(false)
        expect(validateComposePath('compose.yaml')).toBeNull()
        expect(validateComposePath('../x')).not.toBeNull()
        expect(validateComposeContent('')).not.toBeNull()
        expect(validateComposeContent('services: {}')).toBeNull()
        expect(
            validateComposeContent('x'.repeat(MAX_COMPOSE_BYTES + 1))
        ).not.toBeNull()
        expect(isValidSha256Hex('a'.repeat(64))).toBe(true)
        expect(isValidSha256Hex('A'.repeat(64))).toBe(false)
        expect(shortHash('a'.repeat(64))).toBe('a'.repeat(12))
        expect(hashMatches('x', 'a'.repeat(64))).toBe(true)
    })

    it('bounds logs and redacts obvious secrets', () => {
        expect(clampLogTail(0)).toBe(1)
        expect(clampLogTail(99999)).toBe(MAX_LOG_TAIL)
        expect(clampLogTail(Number.NaN)).toBe(200)
        const bounded = boundLogLines(
            [
                { line: 'PASSWORD=supersecret' },
                { line: 'line 2' },
                { line: 'line 3' },
            ],
            2
        )
        expect(bounded.truncated).toBe(true)
        expect(bounded.lines).toEqual(['line 2', 'line 3'])
        const redacted = boundLogLines([{ line: 'TOKEN=abc123' }], 10)
        expect(redacted.lines[0]).toBe('TOKEN=[redacted]')
    })

    it('describes typed refusals honestly without inventing success', () => {
        const unavailable = describeStackError({
            code: 'COMPOSE_RUNTIME_UNAVAILABLE',
            message: 'engine down',
            data: {
                code: 'compose_runtime_unavailable',
                message: 'engine down',
                dependency: 'docker engine',
                manualPath: 'run compose manually',
            },
        })
        expect(unavailable.title).toContain('unavailable')
        expect(unavailable.message).toContain('docker engine')
        expect(unavailable.manualPath).toBe('run compose manually')

        const partial = describeStackError({
            code: 'COMPOSE_STACK_PARTIAL_FAILURE',
            message: 'worker failed',
            data: {
                code: 'compose_stack_partial_failure',
                message: 'worker failed',
                operationId: 'op-1',
                succeeded: ['web'],
                failed: [{ service: 'worker', error: 'exit 1' }],
                reason: 'worker failed',
            },
        })
        expect(partial.title).toContain('partially failed')
        expect(partial.succeeded).toEqual(['web'])
        expect(partial.failed).toEqual(['worker: exit 1'])
        expect(partial.operationId).toBe('op-1')

        const ownership = describeStackError({
            code: 'CONFLICT',
            message: 'owned elsewhere',
            data: {
                code: 'compose_stack_ownership_conflict',
                message: 'owned elsewhere',
                resource: 'container web',
                owner: 'deployment d1',
            },
        })
        expect(ownership.title).toBe('Ownership conflict')
        expect(ownership.message).toContain('deployment d1')

        const git = describeStackError({
            code: 'BAD_REQUEST',
            message: 'pasted only',
            data: {
                code: 'compose_stack_git_sync_unsupported',
                message: 'pasted only',
                provider: 'gitlab',
                manualPath: 'paste by hand',
            },
        })
        expect(git.title).toBe('Git sync unsupported')
        expect(git.message).toContain('gitlab')
    })

    it('formats operations with real service result counts', () => {
        const view = formatOperation({
            id: 'op-1',
            action: 'up',
            status: 'partial',
            actorLabel: 'alice',
            startedAt: '2026-12-16T00:00:00.000Z',
            finishedAt: '2026-12-16T00:00:02.000Z',
            errorMessage: 'worker failed',
            serviceResults: {
                web: { status: 'succeeded' },
                worker: { status: 'failed', error: 'exit 1' },
            },
        })
        expect(view.serviceSummary).toBe(
            '1 succeeded, 1 failed of 2 service(s)'
        )
        expect(view.error).toBe('worker failed')
        expect(formatTimestamp(null)).toBe('—')
        expect(formatTimestamp('2026-12-16T00:00:00.000Z')).toBe(
            '2026-12-16T00:00:00.000Z'
        )
    })
})

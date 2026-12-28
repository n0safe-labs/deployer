import { describe, expect, it } from 'vitest'

import { diagnoseDeployment, type DiagnosableLog } from './diagnose'

const log = (overrides: Partial<DiagnosableLog> = {}): DiagnosableLog => ({
    level: 'info',
    message: 'step completed',
    phase: null,
    step: null,
    ...overrides,
})

describe('diagnoseDeployment', () => {
    it('reports a failed deployment and error log lines in deterministic order with redacted evidence', () => {
        const logs: DiagnosableLog[] = [
            log({
                level: 'info',
                message: 'starting build',
                phase: 'building',
            }),
            log({
                level: 'error',
                message:
                    'Install crashed password=hunter2 Authorization: Bearer abcdefghijklmnop',
                phase: 'building',
                step: 'install',
            }),
            log({
                level: 'warn',
                message: 'Exception in health check',
                phase: 'health_check',
                step: 'probe',
            }),
            log({ level: 'info', message: 'retrying' }),
        ]

        const result = diagnoseDeployment({
            deployment: {
                status: 'failed',
                errorMessage: 'Build failed token=supersecret',
            },
            logs,
            hasMore: false,
        })

        expect(result.findings).toHaveLength(3)
        expect(result.findings[0]).toMatchObject({
            severity: 'error',
            title: 'Deployment failed',
        })
        expect(result.findings[0]?.evidence).toContain('Build failed')
        expect(result.findings[0]?.evidence).toContain('status: failed')
        expect(result.findings[0]?.evidence).not.toContain('supersecret')
        expect(result.findings[0]?.nextAction).toMatch(/retry/i)

        expect(result.findings[1]).toMatchObject({
            severity: 'error',
            title: 'Error log line',
        })
        expect(result.findings[1]?.evidence).toContain('building')
        expect(result.findings[1]?.evidence).toContain('install')
        expect(result.findings[1]?.evidence).not.toContain('hunter2')
        expect(result.findings[1]?.evidence).not.toContain('abcdefghijklmnop')

        expect(result.findings[2]).toMatchObject({
            severity: 'warning',
            title: 'Failure-like log line',
        })
        expect(result.findings[2]?.evidence).toContain('Exception')

        expect(result.logLines).toBe(4)
        expect(result.truncated).toBe(false)
        expect(result.note).toBeNull()
    })

    it('reports awaiting approval and never claims the Agent API auto-approves', () => {
        const result = diagnoseDeployment({
            deployment: { status: 'awaiting_approval', errorMessage: null },
            logs: [],
        })

        expect(result.findings).toHaveLength(1)
        expect(result.findings[0]).toMatchObject({
            severity: 'warning',
            title: 'Deployment is awaiting approval',
            evidence: 'status: awaiting_approval',
        })
        expect(result.findings[0]?.nextAction).toMatch(/dashboard/i)
        expect(result.findings[0]?.nextAction).toMatch(/never auto-approves/i)
        expect(result.note).toBeNull()
    })

    it.each(['cancelled', 'building', 'queued', 'success'])(
        'returns an informational note and no findings for %s',
        (status) => {
            const result = diagnoseDeployment({
                deployment: { status, errorMessage: null },
                logs: [log({ level: 'info', message: 'ordinary output' })],
            })

            expect(result.findings).toEqual([])
            expect(result.note).toContain('no failure signals were detected')
            expect(result.logLines).toBe(1)
        }
    )

    it('explains when no failure signals are detected for any other clean status', () => {
        const result = diagnoseDeployment({
            deployment: { status: 'mystery', errorMessage: null },
            logs: [],
        })

        expect(result.findings).toEqual([])
        expect(result.note).toBe(
            'No failure signals were detected in the deployment status or the inspected logs.'
        )
    })

    it('bounds error log findings to ten and reports truncation from hasMore', () => {
        const logs = Array.from({ length: 15 }, (_, index) =>
            log({ level: 'error', message: `error number ${String(index)}` })
        )

        const result = diagnoseDeployment({
            deployment: { status: 'success', errorMessage: null },
            logs,
            hasMore: true,
        })

        expect(result.findings).toHaveLength(10)
        expect(result.findings[0]?.evidence).toContain('error number 0')
        expect(result.findings[9]?.evidence).toContain('error number 9')
        expect(result.logLines).toBe(15)
        expect(result.truncated).toBe(true)
        expect(result.note).toBeNull()
    })

    it('bounds evidence length and is deterministic without mutating its inputs', () => {
        const logs: DiagnosableLog[] = [
            log({
                level: 'error',
                message: `error ${'x'.repeat(2_000)}`,
                phase: 'building',
                step: 'compile',
            }),
        ]
        const deployment = {
            status: 'failed',
            errorMessage: `failed ${'y'.repeat(2_000)}`,
        }
        const before = JSON.stringify({ deployment, logs })

        const first = diagnoseDeployment({ deployment, logs })
        const second = diagnoseDeployment({ deployment, logs })

        expect(second).toEqual(first)
        expect(JSON.stringify({ deployment, logs })).toBe(before)
        for (const finding of first.findings) {
            expect(finding.evidence.length).toBeLessThanOrEqual(400)
        }
    })
})

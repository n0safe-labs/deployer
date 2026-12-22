import { describe, expect, it } from 'vitest'

import type {
    ReleaseGateCandidateTarget,
    ReleaseGateCheckInput,
} from '@deployer/runtime-contracts/modules/deployment/release-gate'

import {
    aggregateGateStatus,
    judgeHttpCheck,
    judgeScriptCheck,
    judgeTcpCheck,
    planSmokeChecks,
    plannedCheckSummary,
    validateCandidateTarget,
    type PlannedHttpCheck,
    type PlannedScriptCheck,
    type PlannedSmokeCheck,
    type PlannedTcpCheck,
} from './release-gate.rules'

const candidate: ReleaseGateCandidateTarget = {
    host: 'candidate.internal',
    containerName: 'app-canary',
    network: 'private',
    port: 8080,
}

const httpCheck = {
    kind: 'http',
    name: 'health',
    method: 'GET',
    path: '/healthz',
    headers: { 'x-probe': '1' },
    body: null,
    expectedStatus: { min: 200, max: 204 },
    expectedBodyContains: 'ok',
    expectedBodyNotContains: 'down',
    timeoutMs: 1_000,
    retries: 1,
} as unknown as ReleaseGateCheckInput

const tcpCheck = {
    kind: 'tcp',
    name: 'port',
    host: undefined,
    port: undefined,
    timeoutMs: 1_000,
    retries: 0,
} as unknown as ReleaseGateCheckInput

const scriptCheck = {
    kind: 'script',
    name: 'migrate',
    command: ['node', '-e', 'process.exit(0)'],
    expectedExitCode: 0,
    timeoutMs: 1_000,
    retries: 0,
    containerName: undefined,
} as unknown as ReleaseGateCheckInput

describe('release gate pure rules', () => {
    it('resolves HTTP, TCP and script checks against the private candidate', () => {
        const plan = planSmokeChecks(candidate, [
            httpCheck,
            tcpCheck,
            scriptCheck,
        ])
        expect(plan.ok).toBe(true)
        if (!plan.ok) return
        expect(plan.planned).toHaveLength(3)
        const http = plan.planned[0] as PlannedHttpCheck
        expect(http).toMatchObject({
            kind: 'http',
            url: 'http://candidate.internal:8080/healthz',
            expectedStatus: { min: 200, max: 204 },
            retries: 1,
        })
        const tcp = plan.planned[1] as PlannedTcpCheck
        expect(tcp).toMatchObject({
            kind: 'tcp',
            host: 'candidate.internal',
            port: 8080,
        })
        const script = plan.planned[2] as PlannedScriptCheck
        expect(script).toMatchObject({
            kind: 'script',
            argv: ['node', '-e', 'process.exit(0)'],
            containerName: 'app-canary',
            swarmServiceName: null,
        })
        expect(plan.planned.map(plannedCheckSummary)).toEqual([
            {
                name: 'health',
                kind: 'http',
                timeoutMs: 1_000,
                retries: 1,
                target: 'GET http://candidate.internal:8080/healthz',
            },
            {
                name: 'port',
                kind: 'tcp',
                timeoutMs: 1_000,
                retries: 0,
                target: 'candidate.internal:8080',
            },
            {
                name: 'migrate',
                kind: 'script',
                timeoutMs: 1_000,
                retries: 0,
                target: 'container:app-canary',
            },
        ])
    })

    it('uses an explicit URL and shell command when supplied', () => {
        const plan = planSmokeChecks(candidate, [
            {
                ...(httpCheck as Extract<
                    ReleaseGateCheckInput,
                    { kind: 'http' }
                >),
                url: 'https://candidate.internal/base',
                path: '/ready',
            },
            {
                ...(scriptCheck as Extract<
                    ReleaseGateCheckInput,
                    { kind: 'script' }
                >),
                command: 'curl -fsS http://localhost/health',
            },
        ])
        expect(plan.ok).toBe(true)
        if (!plan.ok) return
        const http = plan.planned[0] as PlannedHttpCheck
        expect(http.url).toBe('https://candidate.internal/ready')
        const script = plan.planned[1] as PlannedScriptCheck
        expect(script.argv).toEqual([
            '/bin/sh',
            '-lc',
            'curl -fsS http://localhost/health',
        ])
    })

    it('refuses an empty check plan as explicit not_configured', () => {
        expect(planSmokeChecks(candidate, [])).toMatchObject({
            ok: false,
            code: 'not_configured',
        })
    })

    it('defaults HTTP expected status to 2xx and validates ranges', () => {
        const plan = planSmokeChecks(candidate, [
            {
                ...(httpCheck as Extract<
                    ReleaseGateCheckInput,
                    { kind: 'http' }
                >),
                expectedStatus: undefined,
                expectedBodyContains: undefined,
                expectedBodyNotContains: undefined,
            },
        ])
        expect(plan.ok).toBe(true)
        if (!plan.ok) return
        expect((plan.planned[0] as PlannedHttpCheck).expectedStatus).toEqual({
            min: 200,
            max: 299,
        })

        expect(
            planSmokeChecks(candidate, [
                {
                    ...(httpCheck as Extract<
                        ReleaseGateCheckInput,
                        { kind: 'http' }
                    >),
                    expectedStatus: { min: 500, max: 400 },
                },
            ])
        ).toMatchObject({ ok: false, code: 'check_plan_invalid' })
    })

    it('refuses a missing candidate target and missing protocol targets', () => {
        expect(validateCandidateTarget({ network: 'private' })).toMatchObject({
            ok: false,
            code: 'candidate_target_missing',
        })

        expect(
            planSmokeChecks({}, [
                {
                    ...(httpCheck as Extract<
                        ReleaseGateCheckInput,
                        { kind: 'http' }
                    >),
                    url: undefined,
                },
            ])
        ).toMatchObject({ ok: false, code: 'candidate_target_missing' })

        expect(
            planSmokeChecks({ host: 'candidate.internal' }, [
                {
                    ...(tcpCheck as Extract<
                        ReleaseGateCheckInput,
                        { kind: 'tcp' }
                    >),
                },
            ])
        ).toMatchObject({ ok: false, code: 'tcp_target_missing' })

        expect(
            planSmokeChecks({ url: 'http://candidate.internal:8080' }, [
                {
                    ...(scriptCheck as Extract<
                        ReleaseGateCheckInput,
                        { kind: 'script' }
                    >),
                },
            ])
        ).toMatchObject({ ok: false, code: 'script_target_missing' })
    })

    it('refuses duplicate check names and too many checks', () => {
        expect(
            planSmokeChecks(candidate, [httpCheck, httpCheck])
        ).toMatchObject({ ok: false, code: 'check_plan_invalid' })
        expect(
            planSmokeChecks(
                candidate,
                Array.from({ length: 51 }, (_, index) => ({
                    ...(httpCheck as Extract<
                        ReleaseGateCheckInput,
                        { kind: 'http' }
                    >),
                    name: `check-${String(index)}`,
                }))
            )
        ).toMatchObject({ ok: false, code: 'too_many_checks' })
    })

    it('judges HTTP status, body and timeout results', () => {
        const check = {
            ...(planSmokeChecks(candidate, [httpCheck]) as {
                ok: true
                planned: PlannedSmokeCheck[]
            }),
        }
        const planned = check.planned[0] as PlannedHttpCheck
        expect(
            judgeHttpCheck(planned, {
                status: 200,
                body: 'ok',
                timedOut: false,
                error: null,
            })
        ).toMatchObject({ status: 'passed' })
        expect(
            judgeHttpCheck(planned, {
                status: 500,
                body: 'ok',
                timedOut: false,
                error: null,
            })
        ).toMatchObject({ status: 'failed' })
        expect(
            judgeHttpCheck(planned, {
                status: 200,
                body: 'down',
                timedOut: false,
                error: null,
            })
        ).toMatchObject({ status: 'failed' })
        expect(
            judgeHttpCheck(planned, {
                status: null,
                body: '',
                timedOut: true,
                error: 'timeout',
            })
        ).toMatchObject({ status: 'failed' })
    })

    it('judges TCP and script results and aggregates status', () => {
        const plannedTcp = (
            planSmokeChecks(candidate, [tcpCheck]) as {
                ok: true
                planned: PlannedSmokeCheck[]
            }
        ).planned[0] as PlannedTcpCheck
        expect(
            judgeTcpCheck(plannedTcp, {
                connected: true,
                timedOut: false,
                error: null,
            })
        ).toMatchObject({ status: 'passed' })
        expect(
            judgeTcpCheck(plannedTcp, {
                connected: false,
                timedOut: false,
                error: 'ECONNREFUSED',
            })
        ).toMatchObject({ status: 'failed' })
        expect(
            judgeTcpCheck(plannedTcp, {
                connected: false,
                timedOut: true,
                error: 'timeout',
            })
        ).toMatchObject({ status: 'failed' })

        const plannedScript = (
            planSmokeChecks(candidate, [scriptCheck]) as {
                ok: true
                planned: PlannedSmokeCheck[]
            }
        ).planned[0] as PlannedScriptCheck
        expect(
            judgeScriptCheck(plannedScript, {
                exitCode: 0,
                timedOut: false,
                error: null,
            })
        ).toMatchObject({ status: 'passed' })
        expect(
            judgeScriptCheck(plannedScript, {
                exitCode: 2,
                timedOut: false,
                error: null,
            })
        ).toMatchObject({ status: 'failed' })
        expect(
            judgeScriptCheck(plannedScript, {
                exitCode: null,
                timedOut: false,
                error: 'docker down',
                refusalCode: 'script_adapter_failed',
                dependency: 'DockerEngine',
                manualPath: 'fix docker',
            })
        ).toMatchObject({
            status: 'refused',
            refusalCode: 'script_adapter_failed',
        })
        expect(
            judgeScriptCheck(plannedScript, {
                exitCode: null,
                timedOut: true,
                error: 'timeout',
            })
        ).toMatchObject({ status: 'failed' })

        expect(
            aggregateGateStatus([{ status: 'passed' }, { status: 'failed' }])
        ).toBe('failed')
        expect(
            aggregateGateStatus([{ status: 'failed' }, { status: 'refused' }])
        ).toBe('refused')
        expect(aggregateGateStatus([{ status: 'passed' }])).toBe('passed')
    })
})

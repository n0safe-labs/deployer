import { describe, expect, it } from 'vitest'

import type {
    FailoverDrill,
    FailoverExecution,
    FailoverStep,
} from '@deployer/bff-contracts/modules/failover-execution/schemas'

import {
    FAILOVER_STALE_AFTER_MS,
    failoverDrillView,
    failoverExecutionView,
    failoverRefusalView,
    failoverStepView,
} from './failover-execution-model'

const NOW = Date.parse('2026-12-16T10:00:00.000Z')

function step(over: Partial<FailoverStep> = {}): FailoverStep {
    return {
        id: 'step-1',
        executionId: 'exec-1',
        stepKey: 'switch-traffic',
        kind: 'execution',
        sequence: 2,
        status: 'succeeded',
        dependency: 'verify-target-region',
        idempotencyKey: 'exec-1:switch-traffic',
        attempts: 1,
        simulation: false,
        detail: 'Switched traffic to us-1.',
        output: {},
        refusal: null,
        startedAt: '2026-12-16T09:00:00.000Z',
        finishedAt: '2026-12-16T09:00:01.000Z',
        createdAt: '2026-12-16T09:00:00.000Z',
        updatedAt: '2026-12-16T09:00:01.000Z',
        ...over,
    }
}

function execution(over: Partial<FailoverExecution> = {}): FailoverExecution {
    return {
        id: 'exec-1',
        organizationId: 'org-1',
        environmentId: 'env-1',
        projectId: null,
        fromRegion: 'eu-1',
        toRegion: 'us-1',
        mode: 'live',
        status: 'succeeded',
        simulation: false,
        idempotencyKey: 'create-1',
        plan: {},
        preflight: {
            status: 'passed',
            checkedAt: '2026-12-16T09:00:00.000Z',
            steps: [
                {
                    key: 'dns-switch',
                    status: 'passed',
                    detail: 'switch available',
                    dependency: 'global-dns-switch',
                    refusal: null,
                },
            ],
            refusal: null,
        },
        preflightStatus: 'passed',
        refusal: null,
        checkpoint: { completed: true },
        rowVersion: 3,
        createdBy: 'actor-1',
        startedAt: '2026-12-16T09:00:00.000Z',
        finishedAt: '2026-12-16T09:00:02.000Z',
        createdAt: '2026-12-16T09:00:00.000Z',
        updatedAt: '2026-12-16T09:00:02.000Z',
        steps: [step()],
        ...over,
    }
}

function drill(over: Partial<FailoverDrill> = {}): FailoverDrill {
    return {
        id: 'drill-1',
        organizationId: 'org-1',
        environmentId: 'env-1',
        projectId: null,
        scenario: 'Region loss game day',
        simulation: true,
        fromRegion: 'eu-1',
        toRegion: 'us-1',
        status: 'completed',
        checklist: ['Verify target', 'Simulate switch'],
        notes: 'Quarterly drill',
        results: { simulation: true, executionStatus: 'succeeded' },
        executionId: 'exec-drill',
        createdBy: 'actor-1',
        createdAt: '2026-12-16T09:00:00.000Z',
        updatedAt: '2026-12-16T09:00:02.000Z',
        ...over,
    }
}

describe('failover execution model', () => {
    it('labels a clean live success and allows rollback', () => {
        const view = failoverExecutionView(execution(), { now: NOW })
        expect(view).toMatchObject({
            title: 'eu-1 → us-1',
            modeLabel: 'Live',
            statusLabel: 'Succeeded',
            tone: 'live',
            simulation: false,
            simulationLabel: null,
            rollbackIncomplete: false,
            stale: false,
            canStart: false,
            canResume: false,
            canRollback: true,
        })
        expect(view.steps[0]).toMatchObject({
            label: 'Switch global traffic/DNS',
            statusLabel: 'Succeeded',
            tone: 'live',
        })
    })

    it('never renders refused preflight as success and preserves manual path', () => {
        const refusal = {
            code: 'dns_switch_unavailable',
            dependency: 'global-dns-switch',
            reason: 'No real global switch is configured.',
            manualPath: 'docs/feature-wave/B05-dr-runbook.md §6',
        }
        const view = failoverExecutionView(
            execution({
                status: 'refused',
                preflightStatus: 'refused',
                refusal,
                preflight: {
                    status: 'refused',
                    checkedAt: '2026-12-16T09:00:00.000Z',
                    steps: [
                        {
                            key: 'dns-switch',
                            status: 'blocked',
                            detail: refusal.reason,
                            dependency: refusal.dependency,
                            refusal,
                        },
                    ],
                    refusal,
                },
                steps: [
                    step({
                        stepKey: 'preflight:dns-switch',
                        kind: 'preflight',
                        status: 'blocked',
                        detail: refusal.reason,
                        refusal,
                    }),
                ],
            }),
            { now: NOW }
        )
        expect(view.statusLabel).toBe('Refused — preflight did not pass')
        expect(view.tone).toBe('fault')
        expect(view.refusal).toMatchObject({
            title: 'Refused: dns_switch_unavailable',
            dependencyLabel: 'Dependency: global-dns-switch',
            manualPath: 'docs/feature-wave/B05-dr-runbook.md §6',
        })
        expect(view.preflight?.statusLabel).toBe('Preflight refused')
        expect(view.preflight?.steps[0]).toMatchObject({
            statusLabel: 'Blocked — dependency unavailable',
            tone: 'fault',
        })
        expect(view.canRollback).toBe(false)
        expect(view.canStart).toBe(false)
    })

    it('labels partial and rollback_failed honestly with compensation failure detail', () => {
        const failedComp = step({
            stepKey: 'compensate:switch-traffic',
            kind: 'compensation',
            status: 'compensation_failed',
            detail: 'The global traffic switch rollback failed.',
            refusal: {
                code: 'rollback_failed',
                dependency: 'global-dns-switch',
                reason: 'rollback refused',
                manualPath: 'runbook',
            },
        })
        const partial = failoverExecutionView(
            execution({
                status: 'partial',
                steps: [step(), failedComp],
                checkpoint: { compensation: 'failed' },
            }),
            { now: NOW }
        )
        expect(partial.statusLabel).toBe('Partial — rollback incomplete')
        expect(partial.tone).toBe('fault')
        expect(partial.rollbackIncomplete).toBe(true)
        expect(partial.steps[1]).toMatchObject({
            statusLabel: 'Compensation failed — manual follow-up required',
            tone: 'fault',
        })
        expect(partial.steps[1]?.refusal?.code).toBe('rollback_failed')
        expect(partial.canRollback).toBe(true)

        const rollbackFailed = failoverExecutionView(
            execution({ status: 'rollback_failed' }),
            { now: NOW }
        )
        expect(rollbackFailed.statusLabel).toBe(
            'Rollback failed — manual follow-up required'
        )
        expect(rollbackFailed.tone).toBe('fault')
        expect(rollbackFailed.rollbackIncomplete).toBe(true)
    })

    it('labels simulation executions and steps as simulated, never live success', () => {
        const simulated = failoverExecutionView(
            execution({
                mode: 'drill',
                simulation: true,
                status: 'succeeded',
                steps: [
                    step({
                        stepKey: 'switch-traffic',
                        status: 'simulated',
                        simulation: true,
                        detail: 'Simulation: did not call live switch.',
                    }),
                ],
            }),
            { now: NOW }
        )
        expect(simulated.simulation).toBe(true)
        expect(simulated.simulationLabel).toContain('no live traffic switch')
        expect(simulated.statusLabel).toBe(
            'Simulation succeeded — no live traffic changed'
        )
        expect(simulated.tone).toBe('motion')
        expect(simulated.steps[0]).toMatchObject({
            statusLabel: 'Simulated (dry run)',
            tone: 'motion',
            simulation: true,
        })
    })

    it('labels a stale running checkpoint', () => {
        const staleAt = NOW - FAILOVER_STALE_AFTER_MS - 1
        const view = failoverExecutionView(
            execution({
                status: 'running',
                updatedAt: new Date(staleAt).toISOString(),
                steps: [step({ status: 'running' })],
            }),
            { now: NOW }
        )
        expect(view.stale).toBe(true)
        expect(view.staleLabel).toContain('Stale')
        expect(view.canResume).toBe(true)
    })

    it('maps refusal and step helper views', () => {
        expect(failoverRefusalView(null)).toBeNull()
        expect(failoverStepView(step({ status: 'failed' })).tone).toBe('fault')
    })

    it('matches persisted rollback rules for failed, rolled_back and pending', () => {
        expect(
            failoverExecutionView(execution({ status: 'failed' }), {
                now: NOW,
            }).canRollback
        ).toBe(true)
        expect(
            failoverExecutionView(execution({ status: 'rolled_back' }), {
                now: NOW,
            }).canRollback
        ).toBe(true)
        expect(
            failoverExecutionView(execution({ status: 'pending' }), {
                now: NOW,
            }).canRollback
        ).toBe(false)
    })
})

describe('game-day drill model', () => {
    it('labels a completed drill as simulation with checklist', () => {
        const view = failoverDrillView(drill(), { now: NOW })
        expect(view).toMatchObject({
            title: 'eu-1 → us-1',
            scenario: 'Region loss game day',
            statusLabel: 'Simulation completed — no live traffic changed',
            tone: 'motion',
            simulation: true,
            simulationLabel: 'Game-day drill · simulation: true',
            refusal: null,
            executionId: 'exec-drill',
            stale: false,
        })
        expect(view.checklist).toEqual([
            {
                label: 'Verify target',
                checked: true,
                detail: 'Dry-run check completed; no live traffic changed.',
            },
            {
                label: 'Simulate switch',
                checked: true,
                detail: 'Dry-run check completed; no live traffic changed.',
            },
        ])
    })

    it('labels a blocked drill with its persisted refusal and never marks checklist done', () => {
        const refusal = {
            code: 'target_region_unavailable',
            dependency: 'region:us-1',
            reason: 'No node in us-1.',
            manualPath: 'runbook',
        }
        const view = failoverDrillView(
            drill({
                status: 'blocked',
                results: { simulation: true, refusal },
            }),
            { now: NOW }
        )
        expect(view.statusLabel).toBe('Simulation blocked — preflight refused')
        expect(view.tone).toBe('fault')
        expect(view.refusal?.code).toBe('target_region_unavailable')
        expect(view.checklist.every((item) => !item.checked)).toBe(true)
        expect(view.checklist[0]?.detail).toBe('No node in us-1.')
    })

    it('labels a stale planned drill', () => {
        const view = failoverDrillView(
            drill({
                status: 'planned',
                updatedAt: new Date(
                    NOW - FAILOVER_STALE_AFTER_MS - 1
                ).toISOString(),
            }),
            { now: NOW }
        )
        expect(view.stale).toBe(true)
        expect(view.staleLabel).toContain('Stale')
    })
})

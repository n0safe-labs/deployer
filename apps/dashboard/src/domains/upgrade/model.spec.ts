import { describe, expect, it } from 'vitest'

import type { UpgradePlan, UpgradeStatus } from '@deployer/bff-contracts'

import {
    actionLabel,
    applyBody,
    beginBody,
    completedSteps,
    confirmationFor,
    isTerminalStatus,
    isUpgradeForbidden,
    isUpgradeOperator,
    mutationBody,
    planBody,
    plannedRunHasNoPlan,
    rollbackBody,
    statusVersionLabel,
    stepProgress,
    updateSourceLabel,
    upgradeActions,
    upgradeStatusMark,
} from './model'

const plan: UpgradePlan = {
    planId: 'upgrade-plan-1',
    currentVersion: '1.0.0',
    targetVersion: '2.0.0',
    imageSource: 'registry',
    images: [{ key: 'bff', ref: 'registry.example/bff@sha256:aaaa' }],
    steps: [],
    warnings: [],
    generatedAt: '2026-01-01T00:00:00.000Z',
}

const status = (overrides: Partial<UpgradeStatus> = {}): UpgradeStatus => ({
    status: 'planned',
    currentVersion: '1.0.0',
    targetVersion: '2.0.0',
    operationId: null,
    detail: null,
    steps: [],
    warnings: [],
    generatedAt: '2026-01-01T00:00:00.000Z',
    ...overrides,
})

describe('upgrade access vocabulary', () => {
    it('lets the same platform roles the BFF accepts operate the screen', () => {
        expect(isUpgradeOperator('superAdmin')).toBe(true)
        expect(isUpgradeOperator('admin')).toBe(true)
        expect(isUpgradeOperator('operator')).toBe(true)
        expect(isUpgradeOperator('viewer')).toBe(false)
        expect(isUpgradeOperator(null)).toBe(false)
    })

    it('names the update-check source once', () => {
        expect(updateSourceLabel('channel-index')).toBe('Channel index')
        expect(updateSourceLabel('manifest')).toBe('Release manifest')
        expect(updateSourceLabel('unconfigured')).toBe('Not configured')
        expect(updateSourceLabel('unreachable')).toBe('Unreachable')
        expect(updateSourceLabel('invalid')).toBe('Unreadable')
    })

    it('separates a server refusal from a transient read failure', () => {
        expect(isUpgradeForbidden({ status: 403 })).toBe(true)
        expect(isUpgradeForbidden({ code: 'FORBIDDEN' })).toBe(true)
        expect(isUpgradeForbidden({ data: { status: 403 } })).toBe(true)
        expect(isUpgradeForbidden({ status: 500 })).toBe(false)
        expect(isUpgradeForbidden(null)).toBe(false)
    })

    it('flags a planned run this console cannot begin', () => {
        expect(plannedRunHasNoPlan(status())).toBe(true)
        expect(
            plannedRunHasNoPlan(status({ operationId: 'upgrade-op-1' }))
        ).toBe(false)
        expect(plannedRunHasNoPlan(status({ status: 'idle' }))).toBe(false)
        expect(plannedRunHasNoPlan(null)).toBe(false)
    })

    it('says each coordinator state once', () => {
        expect(upgradeStatusMark('idle')).toEqual({
            tone: 'idle',
            word: 'No run',
        })
        expect(upgradeStatusMark('tier_rolling')).toEqual({
            tone: 'motion',
            word: 'Tier rolling',
        })
        expect(upgradeStatusMark('succeeded').tone).toBe('live')
        expect(upgradeStatusMark('failed').tone).toBe('fault')
        expect(upgradeStatusMark('rolled_back').word).toBe('Rolled back')
    })
})

describe('live status, without a poll', () => {
    it('never draws a percentage when the stage is unknown', () => {
        expect(
            stepProgress([
                { id: 'planned', label: 'Plan', state: 'done', detail: null },
                {
                    id: 'backup_verified',
                    label: 'Backup',
                    state: 'active',
                    detail: null,
                },
            ])
        ).toBe(50)
        expect(
            stepProgress([
                {
                    id: 'planned',
                    label: 'Plan',
                    state: 'unknown',
                    detail: null,
                },
            ])
        ).toBeNull()
        expect(completedSteps([])).toBe(0)
    })

    it('knows the terminal states', () => {
        expect(isTerminalStatus('succeeded')).toBe(true)
        expect(isTerminalStatus('failed')).toBe(true)
        expect(isTerminalStatus('rolled_back')).toBe(true)
        expect(isTerminalStatus('tier_rolling')).toBe(false)
    })
})

describe('mutation payloads', () => {
    it('always confirms, and apply/rollback name only the issued id', () => {
        expect(planBody()).toEqual({ confirm: true })
        expect(beginBody('upgrade-plan-1')).toEqual({
            planId: 'upgrade-plan-1',
            confirm: true,
        })
        expect(applyBody('upgrade-op-1')).toEqual({
            operationId: 'upgrade-op-1',
            confirm: true,
        })
        expect(rollbackBody('upgrade-op-1')).toEqual({
            operationId: 'upgrade-op-1',
            confirm: true,
        })

        expect(
            mutationBody({
                kind: 'apply',
                operationId: 'upgrade-op-1',
                retry: true,
            })
        ).toEqual({ operationId: 'upgrade-op-1', confirm: true })
        expect(
            mutationBody({ kind: 'apply', operationId: 'op', retry: false })
        ).not.toHaveProperty('targetVersion')
    })
})

describe('confirmation copy', () => {
    it('names the object, the consequence and the never-invented limits', () => {
        const begin = confirmationFor({
            kind: 'begin',
            planId: 'upgrade-plan-1',
        })
        expect(begin.title).toContain('upgrade-plan-1')
        expect(begin.consequence).toContain('cannot prove a backup')
        expect(begin.confirmLabel).toBe('Begin upgrade')

        const apply = confirmationFor({
            kind: 'apply',
            operationId: 'upgrade-op-1',
            retry: true,
        })
        expect(apply.title).toContain('Retry operation upgrade-op-1')
        expect(apply.confirmLabel).toBe('Retry apply')
        expect(apply.destructive).toBe(true)

        const rollback = confirmationFor({
            kind: 'rollback',
            operationId: 'upgrade-op-1',
        })
        expect(rollback.consequence).toContain('cannot pull or restore')
        expect(rollback.confirmLabel).toBe('Roll back')

        expect(confirmationFor({ kind: 'plan' }).confirmLabel).toBe(
            'Plan upgrade'
        )
    })
})

describe('what the operator may do next', () => {
    it('offers a plan when no run exists, then begin once a plan is held', () => {
        expect(upgradeActions(null, status({ status: 'idle' }))).toEqual([
            { kind: 'plan' },
        ])
        expect(upgradeActions(plan, status({ status: 'planned' }))).toEqual([
            { kind: 'begin', planId: 'upgrade-plan-1' },
        ])
    })

    it('applies the operation the coordinator issued, never a version', () => {
        const actions = upgradeActions(
            plan,
            status({
                status: 'tier_rolling',
                operationId: 'upgrade-op-1',
            })
        )
        expect(actions).toEqual([
            {
                kind: 'apply',
                operationId: 'upgrade-op-1',
                retry: false,
            },
        ])
        expect(actions[0]).not.toHaveProperty('targetVersion')
    })

    it('never begins a stale plan while another operation is active', () => {
        const actions = upgradeActions(
            plan,
            status({
                status: 'agent_rolling',
                operationId: 'upgrade-op-other',
            })
        )
        expect(actions.some((action) => action.kind === 'begin')).toBe(false)
    })

    it('offers a retry and a rollback after failure, then begins the plan again after a rollback', () => {
        expect(
            upgradeActions(
                plan,
                status({
                    status: 'failed',
                    operationId: 'upgrade-op-1',
                })
            )
        ).toEqual([
            {
                kind: 'apply',
                operationId: 'upgrade-op-1',
                retry: true,
            },
            { kind: 'rollback', operationId: 'upgrade-op-1' },
        ])

        expect(
            upgradeActions(
                plan,
                status({
                    status: 'rolled_back',
                    operationId: 'upgrade-op-1',
                })
            )
        ).toEqual([
            { kind: 'begin', planId: 'upgrade-plan-1' },
            { kind: 'plan' },
        ])

        expect(
            upgradeActions(
                plan,
                status({
                    status: 'rolled_back',
                    operationId: 'upgrade-op-1',
                })
            ).some((action) => action.kind === 'apply')
        ).toBe(false)
    })

    it('offers rollback after a succeeded run, so an upgrade can be undone', () => {
        expect(
            upgradeActions(
                plan,
                status({
                    status: 'succeeded',
                    operationId: 'upgrade-op-1',
                })
            )
        ).toEqual([
            { kind: 'rollback', operationId: 'upgrade-op-1' },
            { kind: 'plan' },
        ])
    })

    it('labels the version the coordinator recorded', () => {
        expect(statusVersionLabel(status({ status: 'idle' }))).toBe(
            'Current version'
        )
        expect(statusVersionLabel(status({ status: 'tier_rolling' }))).toBe(
            'Version before this run'
        )
    })

    it('labels each action as a verb', () => {
        expect(actionLabel({ kind: 'plan' })).toBe('Plan upgrade')
        expect(
            actionLabel({
                kind: 'apply',
                operationId: 'op',
                retry: true,
            })
        ).toBe('Retry apply')
        expect(actionLabel({ kind: 'rollback', operationId: 'op' })).toBe(
            'Roll back'
        )
    })
})

import { describe, expect, it } from 'vitest'

import type {
    UpgradePlan,
    UpgradePreflight,
    UpgradeRunRecord,
    UpgradeStatus,
} from '@deployer/bff-contracts'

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
    preflightChecksView,
    preflightReadyCopy,
    preflightSummary,
    rollbackBody,
    runAttemptsLabel,
    runBackupLabel,
    runChannelLabel,
    runOriginLabel,
    statusVersionLabel,
    stepProgress,
    updateSourceLabel,
    upgradeActions,
    upgradeChannelDescription,
    upgradeChannelLabel,
    upgradeStepMark,
    upgradeStatusMark,
} from './model'

const plan: UpgradePlan = {
    planId: 'upgrade-plan-1',
    currentVersion: '1.0.0',
    targetVersion: '2.0.0',
    imageSource: 'registry',
    images: [{ key: 'bff', ref: 'registry.example/bff@sha256:aaaa' }],
    steps: [],
    preflight: null,
    warnings: [],
    generatedAt: '2026-01-01T00:00:00.000Z',
}

const preflight: UpgradePreflight = {
    ready: true,
    currentVersion: '1.0.0',
    targetVersion: '2.0.0',
    checks: [
        {
            id: 'version',
            label: 'Target version',
            outcome: 'ok',
            detail: '1.0.0 → 2.0.0.',
            fix: null,
        },
        {
            id: 'migrations',
            label: 'Database migrations',
            outcome: 'unknown',
            detail: 'No manifest records the schema.',
            fix: 'Configure the signed manifest.',
        },
        {
            id: 'images',
            label: 'Node images',
            outcome: 'unknown',
            detail: 'The control plane cannot read the image store.',
            fix: null,
        },
        {
            id: 'disk',
            label: 'Node disk',
            outcome: 'unknown',
            detail: 'The BFF cannot read the filesystem.',
            fix: null,
        },
    ],
    checkedAt: '2026-01-01T00:00:00.000Z',
}

const run: UpgradeRunRecord = {
    id: '11111111-1111-4111-8111-111111111111',
    planId: 'upgrade-plan-1',
    operationId: 'upgrade-op-1',
    status: 'planned',
    channel: 'canary',
    currentVersion: '1.0.0',
    targetVersion: '2.0.0',
    imageSource: 'registry',
    preflight,
    steps: [],
    attempts: 2,
    detail: null,
    createdBy: 'user-1',
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
    backupId: null,
    backupVerifiedAt: null,
}

const status = (overrides: Partial<UpgradeStatus> = {}): UpgradeStatus => ({
    status: 'planned',
    currentVersion: '1.0.0',
    targetVersion: '2.0.0',
    operationId: null,
    detail: null,
    steps: [],
    preflight: null,
    backupId: null,
    backupVerifiedAt: null,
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
        expect(planBody()).toEqual({ confirm: true, channel: 'stable' })
        expect(planBody('canary')).toEqual({ confirm: true, channel: 'canary' })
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

describe('channel vocabulary', () => {
    it('offers stable and canary, not a nightly', () => {
        expect(upgradeChannelLabel('stable')).toBe('Stable')
        expect(upgradeChannelLabel('canary')).toBe('Canary')
        expect(upgradeChannelLabel(null)).toBe('Channel not recorded')
        expect(upgradeChannelDescription('canary')).toContain(
            'not a nightly build'
        )
    })
})

describe('the preflight view', () => {
    it('marks ok, unknown and failed distinctly', () => {
        const views = preflightChecksView(preflight)
        expect(
            views.map((check) => [check.id, check.tone, check.word])
        ).toEqual([
            ['version', 'live', 'OK'],
            ['migrations', 'idle', 'Unknown'],
            ['images', 'idle', 'Unknown'],
            ['disk', 'idle', 'Unknown'],
        ])
        expect(views[0]?.fix).toBeNull()
        expect(views[1]?.fix).toContain('manifest')
    })

    it('counts every outcome, including the unknown ones', () => {
        expect(preflightSummary(preflight)).toBe('1 ok, 3 unknown, 0 failed')
    })

    it('distinguishes ready-with-unknowns from ready and from failed', () => {
        expect(preflightReadyCopy(preflight)).toContain('Ready with 3 unknown')
        expect(preflightReadyCopy(null)).toBe('No preflight has been run.')
        expect(
            preflightReadyCopy({
                ...preflight,
                ready: false,
                checks: [
                    {
                        id: 'version',
                        label: 'Target version',
                        outcome: 'unknown',
                        detail: 'No preflight was recorded.',
                        fix: null,
                    },
                ],
            })
        ).toContain('Not verified')
        expect(
            preflightReadyCopy({
                ...preflight,
                ready: false,
                checks: [
                    {
                        id: 'version',
                        label: 'Target version',
                        outcome: 'failed',
                        detail: 'Downgrade.',
                        fix: 'Choose a newer target.',
                    },
                ],
            })
        ).toContain('Preflight failed')
        expect(
            preflightReadyCopy({
                ...preflight,
                checks: [
                    {
                        id: 'version',
                        label: 'Target version',
                        outcome: 'ok',
                        detail: 'Newer.',
                        fix: null,
                    },
                ],
            })
        ).toContain('every preflight check passed')
    })

    it('never draws a determinate progress bar over a failed step', () => {
        expect(
            stepProgress([
                { id: 'planned', label: 'Plan', state: 'done', detail: null },
                {
                    id: 'tier_rolling',
                    label: 'Tier',
                    state: 'failed',
                    detail: 'UPGRADE_TIER_FAILED',
                },
            ])
        ).toBeNull()
    })

    it('renders failed and skipped step states distinctly', () => {
        expect(upgradeStepMark('failed')).toEqual({
            tone: 'fault',
            word: 'Failed',
        })
        expect(upgradeStepMark('skipped')).toEqual({
            tone: 'idle',
            word: 'Skipped',
        })
        expect(upgradeStepMark('done').tone).toBe('live')
        expect(upgradeStepMark('active').tone).toBe('motion')
    })
})

describe('the run history labels', () => {
    it('names the channel and whether the console planned the run', () => {
        expect(runChannelLabel(run)).toBe('Canary')
        expect(runOriginLabel(run)).toBe('Planned in the console')
        expect(runOriginLabel({ ...run, channel: null })).toBe(
            'Observed outside the console'
        )
        expect(runChannelLabel({ ...run, channel: null })).toBe(
            'Channel not recorded'
        )
    })

    it('shows the backup only when the control plane recorded one', () => {
        expect(runBackupLabel(run)).toBe('No verified backup recorded')
        expect(
            runBackupLabel({
                ...run,
                backupId: '22222222-2222-4222-8222-222222222222',
            })
        ).toContain('22222222-2222-4222-8222-222222222222')
    })

    it('counts attempts in words', () => {
        expect(runAttemptsLabel(1)).toBe('1 attempt')
        expect(runAttemptsLabel(3)).toBe('3 attempts')
    })
})

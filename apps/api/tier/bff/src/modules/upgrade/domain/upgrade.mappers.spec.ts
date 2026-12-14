import { describe, expect, it } from 'vitest'

import type { UpgradePreflight } from '@deployer/bff-contracts'

import {
    deployedReleaseWarnings,
    toUpgradePlan,
    toUpgradeStatus,
    upgradeSteps,
    upgradeStatusWarnings,
} from './upgrade.mappers'

const BACKUP_ID = '11111111-1111-4111-8111-111111111111'
const BACKUP_AT = '2026-02-01T00:00:00.000Z'

type OrchestratorStatus = Parameters<typeof toUpgradeStatus>[0]
type OrchestratorPlan = Parameters<typeof toUpgradePlan>[0]

const PREFLIGHT: UpgradePreflight = {
    ready: true,
    currentVersion: '1.0.0',
    targetVersion: '2.0.0',
    checks: [],
    checkedAt: '2026-01-01T00:00:00.000Z',
}

const orchestratorStatus = (
    overrides: Partial<OrchestratorStatus> = {}
): OrchestratorStatus => ({
    status: 'succeeded',
    currentVersion: '1.0.0',
    targetVersion: '2.0.0',
    operationId: 'upgrade-op-1',
    detail: null,
    ...overrides,
})

const orchestratorPlan = (
    overrides: Partial<OrchestratorPlan> = {}
): OrchestratorPlan => ({
    planId: 'upgrade-plan-1',
    currentVersion: '1.0.0',
    targetVersion: '2.0.0',
    imageSource: 'registry',
    images: [],
    services: [],
    ...overrides,
})

const deployedWarningsOf = (warnings: readonly string[]): string[] =>
    warnings.filter((warning) =>
        warning.includes('no per-service deployed versions')
    )

const states = (steps: ReturnType<typeof upgradeSteps>) =>
    steps.map((step) => [step.id, step.state] as const)

const failingStep = (steps: ReturnType<typeof upgradeSteps>) =>
    steps.find((step) => step.state === 'failed')

describe('step derivation from the coordinator status', () => {
    it('marks the plan done and the backup pending before begin', () => {
        expect(states(upgradeSteps('planned'))).toEqual([
            ['planned', 'done'],
            ['backup_verified', 'pending'],
            ['orchestrator_replaced', 'pending'],
            ['tier_rolling', 'pending'],
            ['agent_rolling', 'pending'],
            ['succeeded', 'pending'],
        ])
    })

    it('marks the backup done from the BFF evidence while the coordinator still says planned', () => {
        const steps = upgradeSteps('planned', null, {
            backupId: BACKUP_ID,
            backupVerifiedAt: BACKUP_AT,
        })
        expect(states(steps)).toEqual([
            ['planned', 'done'],
            ['backup_verified', 'done'],
            ['orchestrator_replaced', 'pending'],
            ['tier_rolling', 'pending'],
            ['agent_rolling', 'pending'],
            ['succeeded', 'pending'],
        ])
        expect(
            steps.find((step) => step.id === 'backup_verified')?.detail
        ).toContain(BACKUP_ID)
    })

    it('never marks the backup done when the control plane has no backup id', () => {
        const steps = upgradeSteps('agent_rolling')
        expect(steps.find((step) => step.id === 'backup_verified')?.state).toBe(
            'unknown'
        )
    })

    it('maps UPGRADE_IMAGE_MISSING to the orchestrator replacement step', () => {
        const steps = upgradeSteps(
            'failed',
            'UPGRADE_IMAGE_MISSING: Images are not present.',
            { backupId: BACKUP_ID, backupVerifiedAt: BACKUP_AT }
        )
        expect(states(steps)).toEqual([
            ['planned', 'done'],
            ['backup_verified', 'done'],
            ['orchestrator_replaced', 'failed'],
            ['tier_rolling', 'pending'],
            ['agent_rolling', 'pending'],
            ['succeeded', 'pending'],
        ])
        expect(failingStep(steps)?.detail).toContain('UPGRADE_IMAGE_MISSING')
    })

    it('maps every tier failure to the tier step', () => {
        const steps = upgradeSteps(
            'failed',
            'UPGRADE_TIER_UNHEALTHY: The tier did not converge.'
        )
        expect(failingStep(steps)?.id).toBe('tier_rolling')
        expect(failingStep(steps)?.detail).toContain('did not converge')
    })

    it('maps every agent failure to the agent step', () => {
        const steps = upgradeSteps(
            'failed',
            'UPGRADE_AGENT_FAILED: The node agent did not roll.'
        )
        expect(failingStep(steps)?.id).toBe('agent_rolling')
        expect(steps.at(-1)?.state).toBe('pending')
    })

    it('maps a stamp failure to the completion step', () => {
        const steps = upgradeSteps(
            'failed',
            'UPGRADE_STAMP_FAILED: node_config could not record the upgrade.'
        )
        expect(failingStep(steps)?.id).toBe('succeeded')
    })

    it('maps an orchestrator version mismatch to the replacement step', () => {
        const steps = upgradeSteps(
            'failed',
            'UPGRADE_ORCHESTRATOR_VERSION_MISMATCH: This orchestrator runs 1.0.0.'
        )
        expect(failingStep(steps)?.id).toBe('orchestrator_replaced')
    })

    it('keeps an unrecognised failure unknown instead of guessing', () => {
        const steps = upgradeSteps(
            'failed',
            'SOMETHING_NEW: the executor changed its vocabulary.'
        )
        expect(steps.every((step) => step.state !== 'failed')).toBe(true)
        expect(
            steps.filter((step) => step.state === 'unknown').length
        ).toBeGreaterThan(0)
    })

    it('keeps a rolled-back run honest: plan done, the rest unknown', () => {
        const steps = upgradeSteps('rolled_back')
        expect(states(steps)).toEqual([
            ['planned', 'done'],
            ['backup_verified', 'unknown'],
            ['orchestrator_replaced', 'unknown'],
            ['tier_rolling', 'unknown'],
            ['agent_rolling', 'unknown'],
            ['succeeded', 'unknown'],
        ])
    })

    it('marks a succeeded run done except the unrecorded backup', () => {
        const steps = upgradeSteps('succeeded')
        expect(states(steps)).toEqual([
            ['planned', 'done'],
            ['backup_verified', 'unknown'],
            ['orchestrator_replaced', 'done'],
            ['tier_rolling', 'done'],
            ['agent_rolling', 'done'],
            ['succeeded', 'done'],
        ])
    })
})

describe('the warnings keep the terminal limits visible', () => {
    it('names the failed stage when the detail names a code', () => {
        const warnings = upgradeStatusWarnings(
            'failed',
            '1.0.0',
            '2.0.0',
            'UPGRADE_TIER_FAILED: the tier did not converge'
        )
        expect(warnings.join(' ')).toContain(
            "failed at the 'tier_rolling' stage"
        )
        expect(warnings.join(' ')).toContain('Retry apply')
    })

    it('says the stage is unknown when the code is not recognised', () => {
        const warnings = upgradeStatusWarnings(
            'failed',
            '1.0.0',
            '2.0.0',
            'something else'
        )
        expect(warnings.join(' ')).toContain('cannot name the exact step')
    })

    it('warns that no verified backup is recorded', () => {
        const warnings = upgradeStatusWarnings(
            'agent_rolling',
            '1.0.0',
            '2.0.0'
        )
        expect(warnings.join(' ')).toContain(
            'No verified pre-upgrade backup is recorded'
        )
    })
})

describe('deployed release mapping', () => {
    it('warns with the release version when no per-service versions are recorded', () => {
        const warnings = deployedReleaseWarnings('2.0.0', [])
        expect(warnings).toHaveLength(1)
        expect(warnings[0]).toContain('2.0.0')
        expect(warnings[0]).toContain(
            'per-service deployed versions are unknown'
        )
    })

    it('stays silent before the first upgrade and when services are known', () => {
        expect(deployedReleaseWarnings(null, [])).toEqual([])
        expect(deployedReleaseWarnings('2.0.0', [{ name: 'api' }])).toEqual([])
    })
})

describe('status mapping', () => {
    it('maps the deployed release and services verbatim and keeps the existing status behavior', () => {
        const deployedServices = [
            { name: 'api', version: '2.0.0', image: 'api:2.0.0' },
            { name: 'web', version: '2.0.0', image: 'web:2.0.0' },
        ]
        const mapped = toUpgradeStatus(
            orchestratorStatus({
                deployedReleaseVersion: '2.0.0',
                deployedServices,
            }),
            {
                preflight: PREFLIGHT,
                backupId: BACKUP_ID,
                backupVerifiedAt: BACKUP_AT,
            }
        )

        expect(mapped.deployedReleaseVersion).toBe('2.0.0')
        expect(mapped.deployedServices).toEqual(deployedServices)
        expect(states(mapped.steps)).toEqual([
            ['planned', 'done'],
            ['backup_verified', 'done'],
            ['orchestrator_replaced', 'done'],
            ['tier_rolling', 'done'],
            ['agent_rolling', 'done'],
            ['succeeded', 'done'],
        ])
        expect(mapped.preflight).toBe(PREFLIGHT)
        expect(mapped.backupId).toBe(BACKUP_ID)
        expect(mapped.backupVerifiedAt).toBe(BACKUP_AT)
        expect(mapped.warnings.join(' ')).toContain('The run is terminal')
        expect(deployedWarningsOf(mapped.warnings)).toEqual([])
    })

    it('maps mixed service versions verbatim and leaves the warnings untouched', () => {
        const deployedServices = [
            { name: 'api', version: '1.0.0', image: 'api:1.0.0' },
            { name: 'web', version: '2.0.0', image: 'web:2.0.0' },
            { name: 'worker', version: '2.0.0', image: 'worker:2.0.0' },
        ]
        const mapped = toUpgradeStatus(
            orchestratorStatus({
                status: 'tier_rolling',
                deployedReleaseVersion: '2.0.0',
                deployedServices,
            })
        )

        expect(
            mapped.deployedServices.map((service) => service.version)
        ).toEqual(['1.0.0', '2.0.0', '2.0.0'])
        expect(mapped.deployedServices).toEqual(deployedServices)
        expect(mapped.warnings).toEqual(
            upgradeStatusWarnings('tier_rolling', '1.0.0', '2.0.0')
        )
    })

    it('warns exactly once when a configured release has no services', () => {
        const mapped = toUpgradeStatus(
            orchestratorStatus({
                deployedReleaseVersion: '2.0.0',
                deployedServices: [],
            })
        )
        const warnings = deployedWarningsOf(mapped.warnings)
        expect(warnings).toHaveLength(1)
        expect(warnings[0]).toContain('2.0.0')
        expect(mapped.deployedServices).toEqual([])
    })

    it('does not warn about deployed services when no release is recorded', () => {
        const mapped = toUpgradeStatus(
            orchestratorStatus({
                deployedReleaseVersion: null,
                deployedServices: [],
            })
        )
        expect(deployedWarningsOf(mapped.warnings)).toEqual([])
    })

    it('defaults a legacy payload without the new fields', () => {
        const mapped = toUpgradeStatus(orchestratorStatus())

        expect(mapped.deployedReleaseVersion).toBeNull()
        expect(mapped.deployedServices).toEqual([])
        expect(deployedWarningsOf(mapped.warnings)).toEqual([])
    })
})

describe('plan mapping', () => {
    it('maps versioned and unversioned images and the services verbatim', () => {
        const services = [
            {
                name: 'api',
                currentVersion: '1.0.0',
                targetVersion: '2.0.0',
                image: 'api:2.0.0',
                migration: '0001_add_column',
            },
            {
                name: 'web',
                currentVersion: null,
                targetVersion: '2.0.0',
                image: 'web:2.0.0',
                migration: null,
            },
        ]
        const mapped = toUpgradePlan(
            orchestratorPlan({
                images: [
                    { key: 'api', ref: 'api:2.0.0', version: '2.0.0' },
                    { key: 'web', ref: 'web:2.0.0' },
                ],
                services,
            })
        )

        expect(mapped.images).toEqual([
            { key: 'api', ref: 'api:2.0.0', version: '2.0.0' },
            { key: 'web', ref: 'web:2.0.0', version: null },
        ])
        expect(mapped.services).toEqual(services)
        expect(mapped.warnings.join(' ')).not.toContain(
            'no per-service targets'
        )
    })

    it('warns about the missing per-service targets right after the empty image map', () => {
        const mapped = toUpgradePlan(orchestratorPlan())
        const perServiceWarning = mapped.warnings.filter((warning) =>
            warning.includes('no per-service targets')
        )

        expect(perServiceWarning).toHaveLength(1)
        expect(perServiceWarning[0]).toContain(
            'Per-service target versions and migrations are unknown'
        )
        expect(mapped.warnings[0]).toContain('no image map')
        expect(mapped.warnings[1]).toBe(perServiceWarning[0])
        expect(mapped.services).toEqual([])
    })
})

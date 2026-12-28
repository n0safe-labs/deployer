/* eslint-disable @typescript-eslint/no-unsafe-assignment -- vitest matchers are `any` */
import { Effect } from 'effect'
import { describe, expect, it, vi } from 'vitest'

import { provideTo } from '@n0safe-labs/effect-core'

import type {
    UpgradePreflight,
    UpgradeRunRecord,
} from '@deployer/bff-contracts'
import { PlatformSecret } from '@deployer/shared/core/modules/auth/orpc/secrets'
import { ServiceClients } from '@deployer/shared/server'

import { UpgradeRunRepository } from '../repositories/upgrade-run.repository'
import { UpgradeConfirmationRequired } from '../domain/upgrade.errors'
import {
    UpgradeBackupClientsPort,
    UpgradeClientsPort,
    UpgradeEnvPort,
    UpgradeReleaseSourcePort,
} from '../domain/upgrade.ports'

import { UpgradePreflightService } from './upgrade.preflight'
import { UpgradeService } from './upgrade.service'

const PLAN = {
    planId: 'upgrade-plan-1',
    currentVersion: '1.0.0',
    targetVersion: '2.0.0',
    imageSource: 'registry' as const,
    images: [
        {
            key: 'bff',
            ref: 'registry.example/deployer/bff@sha256:aaaa',
            version: null,
        },
        {
            key: 'runtime',
            ref: 'registry.example/deployer/runtime@sha256:bbbb',
            version: null,
        },
    ],
}

const PREFLIGHT: UpgradePreflight = {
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
            outcome: 'ok',
            detail: 'No migrations pending.',
            fix: null,
        },
        {
            id: 'images',
            label: 'Node images',
            outcome: 'unknown',
            detail: 'The control plane cannot read the node image store.',
            fix: null,
        },
        {
            id: 'disk',
            label: 'Node disk',
            outcome: 'unknown',
            detail: 'The BFF cannot read the node filesystem.',
            fix: null,
        },
    ],
    checkedAt: '2026-02-01T00:00:00.000Z',
}

const BACKUP_ID = '11111111-1111-4111-8111-111111111111'

const backup = (status: 'completed' | 'failed' = 'completed') => ({
    id: BACKUP_ID,
    createdAt: '2026-02-01T00:00:00.000Z',
    sizeBytes: 1024,
    database: 'deployer',
    format: 'custom' as const,
    status,
    error: status === 'completed' ? null : 'pg_dump exited 1',
    sha256: null,
    encryption: {
        status: 'unencrypted' as const,
        algorithm: null,
        version: null,
        keyVersion: null,
    },
    lastDrill: null,
    source: 'local' as const,
    sourceDestination: null,
    remote: {
        status: 'not-configured' as const,
        detail: 'No remote destination.',
        lastCopiedAt: null,
    },
    secondary: {
        status: 'not-configured' as const,
        detail: 'No secondary destination.',
        lastCopiedAt: null,
    },
})

const status = (
    overrides: Partial<{
        status:
            | 'idle'
            | 'planned'
            | 'backup_verified'
            | 'orchestrator_replaced'
            | 'tier_rolling'
            | 'agent_rolling'
            | 'succeeded'
            | 'rolled_back'
            | 'failed'
        currentVersion: string | null
        targetVersion: string | null
        operationId: string | null
        detail: string | null
    }> = {}
) => ({
    status: 'planned' as const,
    currentVersion: '1.0.0',
    targetVersion: '2.0.0',
    operationId: 'upgrade-op-1',
    detail: null,
    ...overrides,
})

const runRecord = (
    overrides: Partial<UpgradeRunRecord> = {}
): UpgradeRunRecord => ({
    id: '22222222-2222-4222-8222-222222222222',
    planId: 'upgrade-plan-1',
    operationId: null,
    status: 'planned',
    channel: 'stable',
    currentVersion: '1.0.0',
    targetVersion: '2.0.0',
    imageSource: 'registry',
    preflight: PREFLIGHT,
    steps: [],
    attempts: 1,
    detail: null,
    createdBy: 'user-1',
    createdAt: '2026-02-01T00:00:00.000Z',
    updatedAt: '2026-02-01T00:00:00.000Z',
    backupId: null,
    backupVerifiedAt: null,
    ...overrides,
})

function makeRepository(seed: readonly UpgradeRunRecord[] = []) {
    const rows = new Map(seed.map((row) => [row.planId, row]))
    const repository = {
        latest: vi.fn(() =>
            Effect.succeed(
                [...rows.values()].sort((left, right) =>
                    right.createdAt.localeCompare(left.createdAt)
                )[0] ?? null
            )
        ),
        findByPlan: vi.fn((planId: string) =>
            Effect.succeed(rows.get(planId) ?? null)
        ),
        findByOperation: vi.fn((operationId: string) =>
            Effect.succeed(
                [...rows.values()].find(
                    (row) => row.operationId === operationId
                ) ?? null
            )
        ),
        list: vi.fn((limit: number) =>
            Effect.succeed(
                [...rows.values()]
                    .sort((left, right) =>
                        right.createdAt.localeCompare(left.createdAt)
                    )
                    .slice(0, limit)
            )
        ),
        upsertFromPlan: vi.fn((input: never) => {
            const value = input as unknown as {
                planId: string
                operationId: string | null
                status: UpgradeRunRecord['status']
                channel: UpgradeRunRecord['channel']
                currentVersion: string | null
                targetVersion: string
                imageSource: UpgradeRunRecord['imageSource']
                preflight: UpgradePreflight
                steps: UpgradeRunRecord['steps']
                createdBy: string | null
            }
            const record = runRecord({
                planId: value.planId,
                operationId: value.operationId,
                status: value.status,
                channel: value.channel,
                currentVersion: value.currentVersion,
                targetVersion: value.targetVersion,
                imageSource: value.imageSource,
                preflight: value.preflight,
                steps: value.steps,
                createdBy: value.createdBy,
            })
            rows.set(record.planId, record)
            return Effect.succeed(record)
        }),
        updateByPlan: vi.fn(
            (
                planId: string,
                patch: {
                    status?: UpgradeRunRecord['status']
                    operationId?: string | null
                    steps?: UpgradeRunRecord['steps']
                    detail?: string | null
                    preflight?: UpgradePreflight
                    backupId?: string | null
                    backupVerifiedAt?: Date | null
                    incrementAttempts?: boolean
                }
            ) => {
                const current = rows.get(planId)
                if (current === undefined) return Effect.succeed(null)
                const next = runRecord({
                    ...current,
                    ...patch,
                    backupVerifiedAt:
                        patch.backupVerifiedAt === undefined
                            ? current.backupVerifiedAt
                            : patch.backupVerifiedAt === null
                              ? null
                              : patch.backupVerifiedAt.toISOString(),
                    attempts:
                        patch.incrementAttempts === true
                            ? current.attempts + 1
                            : current.attempts,
                    updatedAt: '2026-02-01T00:01:00.000Z',
                })
                rows.set(planId, next)
                return Effect.succeed(next)
            }
        ),
        mirrorObserved: vi.fn((input: never) => {
            const value = input as unknown as {
                planId: string
                operationId: string | null
                status: UpgradeRunRecord['status']
                currentVersion: string | null
                targetVersion: string
                steps: UpgradeRunRecord['steps']
                detail: string | null
            }
            const record = runRecord({
                planId: value.planId,
                operationId: value.operationId,
                status: value.status,
                channel: null,
                currentVersion: value.currentVersion,
                targetVersion: value.targetVersion,
                imageSource: null,
                preflight: {
                    ready: false,
                    currentVersion: value.currentVersion,
                    targetVersion: value.targetVersion,
                    checks: [
                        {
                            id: 'version',
                            label: 'Target version',
                            outcome: 'unknown',
                            detail: 'This run was started outside the console; no preflight was recorded.',
                            fix: null,
                        },
                    ],
                    checkedAt: '2026-02-01T00:00:00.000Z',
                },
                steps: value.steps,
                detail: value.detail,
                createdBy: null,
            })
            rows.set(record.planId, record)
            return Effect.succeed(record)
        }),
    }
    return { repository, rows }
}

function makeService(
    options: {
        orchestrator?: Record<string, unknown>
        releaseSource?: {
            urls?: readonly string[]
            read?: (
                url: string
            ) => Promise<
                { ok: true; text: string } | { ok: false; reason: string }
            >
        }
        environment?: Record<string, unknown>
        repositorySeed?: readonly UpgradeRunRecord[]
        backupResult?: ReturnType<typeof backup> | Error
    } = {}
) {
    const orchestrator = options.orchestrator ?? {}
    const fake = {
        upgradeStatus: vi.fn(() => Effect.succeed(status())),
        upgradePlan: vi.fn(() => Effect.succeed(PLAN)),
        upgradeBegin: vi.fn(() => Effect.succeed(status())),
        upgradeApply: vi.fn(() => Effect.succeed(status())),
        upgradeRollback: vi.fn(() =>
            Effect.succeed(status({ status: 'rolled_back' }))
        ),
        ...orchestrator,
    }
    const bindEffect = vi.fn(() => fake)
    const source = {
        urls: options.releaseSource?.urls ?? [],
        read:
            options.releaseSource?.read ??
            (() =>
                Promise.resolve({
                    ok: false as const,
                    reason: 'not configured',
                })),
        now: () => new Date('2026-02-01T00:00:00.000Z'),
    }
    const backupResult = options.backupResult ?? backup()
    const createBackup = vi.fn(() =>
        backupResult instanceof Error
            ? Effect.fail(backupResult)
            : Effect.succeed(backupResult)
    )
    const backupEffectFor = vi.fn(() => ({ create: createBackup }))
    const preflightService = {
        compute: vi.fn(() => Effect.succeed(PREFLIGHT)),
    }
    const { repository, rows } = makeRepository(options.repositorySeed ?? [])
    const service = provideTo(new UpgradeService.live(), (effect) =>
        effect.pipe(
            Effect.provideService(UpgradeClientsPort, {
                bindEffect,
            } as never),
            Effect.provideService(UpgradeBackupClientsPort, {
                bindEffect: backupEffectFor,
            } as never),
            Effect.provideService(UpgradeReleaseSourcePort, source),
            Effect.provideService(UpgradeEnvPort, {
                get: (key) => options.environment?.[key],
            }),
            Effect.provideService(UpgradeRunRepository, repository as never),
            Effect.provideService(UpgradePreflightService, preflightService),
            Effect.provideService(ServiceClients, {} as never),
            Effect.provideService(PlatformSecret, {
                get: () => Effect.succeed('platform-secret'),
                accepted: () => Effect.succeed([]),
            } as never)
        )
    )
    return {
        service,
        bindEffect,
        fake,
        backupEffectFor,
        createBackup,
        preflightService,
        repository,
        rows,
    }
}

const run = <A>(effect: Effect.Effect<A, unknown>): Promise<A> =>
    Effect.runPromise(effect)

describe('the upgrade screen', () => {
    it('renders the coordinator status as ordered steps and keeps its facts', async () => {
        const { service, bindEffect } = makeService({
            orchestrator: {
                upgradeStatus: vi.fn(() =>
                    Effect.succeed(
                        status({
                            status: 'tier_rolling',
                            detail: 'Converging the tier onto the target images.',
                        })
                    )
                ),
            },
        })

        const result = await run(service.status())

        expect(bindEffect).toHaveBeenCalledWith(
            'orchestrator',
            expect.anything()
        )
        expect(result.status).toBe('tier_rolling')
        expect(result.currentVersion).toBe('1.0.0')
        expect(result.targetVersion).toBe('2.0.0')
        expect(result.operationId).toBe('upgrade-op-1')
        expect(result.detail).toBe(
            'Converging the tier onto the target images.'
        )
        expect(result.steps.map((step) => [step.id, step.state])).toEqual([
            ['planned', 'done'],
            ['backup_verified', 'unknown'],
            ['orchestrator_replaced', 'done'],
            ['tier_rolling', 'active'],
            ['agent_rolling', 'pending'],
            ['succeeded', 'pending'],
        ])
        expect(result.warnings.join(' ')).toContain('no upgrade event stream')
        expect(result.warnings.join(' ')).toContain(
            'No verified pre-upgrade backup is recorded'
        )
    })

    it('reads the channel documents and the running version for the update check', async () => {
        const { service } = makeService({
            orchestrator: {
                upgradeStatus: vi.fn(() =>
                    Effect.succeed(status({ currentVersion: '1.0.0' }))
                ),
            },
            releaseSource: {
                urls: ['https://releases.example/stable/channel-index.json'],
                read: () =>
                    Promise.resolve({
                        ok: true as const,
                        text: JSON.stringify({
                            channel: 'stable',
                            releases: [
                                {
                                    version: '1.2.0',
                                    publishedAt: '2026-01-01T00:00:00.000Z',
                                    notes: ['Safer rollbacks.'],
                                },
                            ],
                        }),
                    }),
            },
        })

        const updates = await run(service.updates())

        expect(updates.currentVersion).toBe('1.0.0')
        expect(updates.source).toBe('channel-index')
        expect(updates.sourceUrls).toEqual([
            'https://releases.example/stable/channel-index.json',
        ])
        expect(updates.channels[0]?.latest?.version).toBe('1.2.0')
        expect(updates.channels[0]?.updateAvailable).toBe(true)
        expect(updates.channels[0]?.latest?.notes).toEqual(['Safer rollbacks.'])
        expect(updates.checkedAt).toBe('2026-02-01T00:00:00.000Z')
    })

    it('uses the running release version, not the journal’s start version', async () => {
        const { service } = makeService({
            orchestrator: {
                upgradeStatus: vi.fn(() =>
                    Effect.succeed(status({ currentVersion: '1.0.0' }))
                ),
            },
            releaseSource: {
                urls: ['https://releases.example/stable/channel-index.json'],
                read: () =>
                    Promise.resolve({
                        ok: true as const,
                        text: JSON.stringify({
                            channel: 'stable',
                            releases: [
                                { version: '1.1.0' },
                                { version: '1.2.0' },
                            ],
                        }),
                    }),
            },
            environment: { DEPLOYER_RELEASE_VERSION: '1.1.0' },
        })

        const updates = await run(service.updates())

        expect(updates.currentVersion).toBe('1.1.0')
        expect(
            updates.channels[0]?.changelog.map((release) => release.version)
        ).toEqual(['1.2.0'])
    })

    it('still reports the update check when the orchestrator cannot answer', async () => {
        const { service } = makeService({
            orchestrator: {
                upgradeStatus: vi.fn(() =>
                    Effect.fail(new Error('orchestrator is down'))
                ),
            },
            releaseSource: {
                urls: ['https://releases.example/stable/channel-index.json'],
                read: () =>
                    Promise.resolve({
                        ok: true as const,
                        text: JSON.stringify({
                            channel: 'stable',
                            releases: [{ version: '1.2.0' }],
                        }),
                    }),
            },
        })

        const updates = await run(service.updates())

        expect(updates.currentVersion).toBeNull()
        expect(updates.channels[0]?.updateAvailable).toBe(false)
        expect(updates.warnings.join(' ')).toContain(
            'did not report the running version'
        )
    })

    it('persists a preflight beside the plan the orchestrator resolved', async () => {
        const { service, fake, repository, preflightService } = makeService()

        const plan = await run(
            service.plan({ confirm: true, channel: 'stable' }, 'user-1')
        )

        expect(fake.upgradePlan).toHaveBeenCalledWith({})
        expect(preflightService.compute).toHaveBeenCalled()
        expect(repository.upsertFromPlan).toHaveBeenCalledWith(
            expect.objectContaining({
                planId: 'upgrade-plan-1',
                channel: 'stable',
                targetVersion: '2.0.0',
                currentVersion: '1.0.0',
                createdBy: 'user-1',
                preflight: PREFLIGHT,
            })
        )
        expect(plan.planId).toBe('upgrade-plan-1')
        expect(plan.targetVersion).toBe('2.0.0')
        expect(plan.imageSource).toBe('registry')
        expect(plan.images).toEqual(PLAN.images)
        expect(plan.preflight).toEqual(PREFLIGHT)
        expect(plan.steps.map((step) => step.state)).toEqual([
            'done',
            'pending',
            'pending',
            'pending',
            'pending',
            'pending',
        ])
        expect(plan.warnings.join(' ')).toContain(
            'does not pull images or replace the orchestrator'
        )
    })

    it('records the canary channel when the operator planned from it', async () => {
        const { service, repository } = makeService()

        await run(service.plan({ confirm: true, channel: 'canary' }, 'user-1'))

        expect(repository.upsertFromPlan).toHaveBeenCalledWith(
            expect.objectContaining({ channel: 'canary' })
        )
    })

    it('warns when a plan carries no image map', async () => {
        const { service } = makeService({
            orchestrator: {
                upgradePlan: vi.fn(() =>
                    Effect.succeed({ ...PLAN, images: [] })
                ),
            },
        })

        const plan = await run(
            service.plan({ confirm: true, channel: 'stable' }, null)
        )

        expect(plan.images).toEqual([])
        expect(plan.warnings.join(' ')).toContain('no image map')
    })

    it('forwards the issued plan and operation ids, never a version', async () => {
        const { service, fake } = makeService()

        await run(service.begin('upgrade-plan-1', true))
        await run(service.apply('upgrade-op-1', true))
        await run(service.rollback('upgrade-op-1', true))

        expect(fake.upgradeBegin).toHaveBeenCalledWith({
            planId: 'upgrade-plan-1',
            backupVerified: true,
        })
        expect(fake.upgradeApply).toHaveBeenCalledWith({
            operationId: 'upgrade-op-1',
        })
        expect(fake.upgradeRollback).toHaveBeenCalledWith({
            operationId: 'upgrade-op-1',
        })
        expect(fake.upgradeBegin).not.toHaveBeenCalledWith(
            expect.objectContaining({ targetVersion: expect.anything() })
        )
        expect(fake.upgradeApply).not.toHaveBeenCalledWith(
            expect.objectContaining({ targetVersion: expect.anything() })
        )
    })

    it('refuses every mutation without the explicit confirmation', async () => {
        const { service, fake, createBackup } = makeService()

        const actions: readonly Effect.Effect<unknown, unknown>[] = [
            service.plan({ confirm: false, channel: 'stable' }, null),
            service.begin('upgrade-plan-1', false),
            service.apply('upgrade-op-1', false),
            service.rollback('upgrade-op-1', false),
        ]

        for (const action of actions) {
            await expect(run(action)).rejects.toBeInstanceOf(
                UpgradeConfirmationRequired
            )
        }

        expect(fake.upgradePlan).not.toHaveBeenCalled()
        expect(createBackup).not.toHaveBeenCalled()
        expect(fake.upgradeBegin).not.toHaveBeenCalled()
        expect(fake.upgradeApply).not.toHaveBeenCalled()
        expect(fake.upgradeRollback).not.toHaveBeenCalled()
    })

    it('takes a platform backup before begin and persists its evidence', async () => {
        const { service, fake, repository, createBackup } = makeService({
            repositorySeed: [runRecord()],
        })

        const result = await run(service.begin('upgrade-plan-1', true))

        expect(createBackup).toHaveBeenCalledOnce()
        expect(repository.updateByPlan).toHaveBeenCalledWith(
            'upgrade-plan-1',
            expect.objectContaining({
                backupId: BACKUP_ID,
                backupVerifiedAt: expect.any(Date),
            })
        )
        expect(fake.upgradeBegin).toHaveBeenCalledOnce()
        expect(result.backupId).toBe(BACKUP_ID)
        expect(
            result.steps.find((step) => step.id === 'backup_verified')?.state
        ).toBe('done')
    })

    it('refuses to begin when the backup did not complete', async () => {
        const { service, fake, repository } = makeService({
            repositorySeed: [runRecord()],
            backupResult: backup('failed'),
        })

        await expect(
            run(service.begin('upgrade-plan-1', true))
        ).rejects.toMatchObject({ _tag: 'UpgradeBackupNotVerified' })

        expect(fake.upgradeBegin).not.toHaveBeenCalled()
        expect(repository.updateByPlan).not.toHaveBeenCalled()
    })

    it('refuses to begin when the backup call fails', async () => {
        const { service, fake } = makeService({
            repositorySeed: [runRecord()],
            backupResult: new Error('runtime is down'),
        })

        await expect(
            run(service.begin('upgrade-plan-1', true))
        ).rejects.toMatchObject({
            _tag: 'UpgradeBackupFailed',
            reason: 'runtime is down',
        })
        expect(fake.upgradeBegin).not.toHaveBeenCalled()
    })

    it('reuses a persisted backup on a retried begin instead of dumping again', async () => {
        const { service, createBackup } = makeService({
            repositorySeed: [
                runRecord({
                    backupId: BACKUP_ID,
                    backupVerifiedAt: '2026-02-01T00:00:00.000Z',
                    status: 'failed',
                    operationId: 'upgrade-op-1',
                }),
            ],
        })

        const result = await run(service.begin('upgrade-plan-1', true))

        expect(createBackup).not.toHaveBeenCalled()
        expect(result.backupId).toBe(BACKUP_ID)
    })

    it('persists the applied status and never upgrades a failure to success', async () => {
        const { service, repository } = makeService({
            orchestrator: {
                upgradeApply: vi.fn(() =>
                    Effect.succeed(
                        status({
                            status: 'failed',
                            detail: 'UPGRADE_TIER_UNHEALTHY: The tier is not healthy.',
                        })
                    )
                ),
            },
            repositorySeed: [
                runRecord({
                    operationId: 'upgrade-op-1',
                    status: 'tier_rolling',
                    backupId: BACKUP_ID,
                    backupVerifiedAt: '2026-02-01T00:00:00.000Z',
                }),
            ],
        })

        const result = await run(service.apply('upgrade-op-1', true))

        expect(repository.updateByPlan).toHaveBeenCalledWith(
            'upgrade-plan-1',
            expect.objectContaining({ status: 'failed' })
        )
        expect(result.status).toBe('failed')
        expect(
            result.steps.map((step) => [step.id, step.state])
        ).toContainEqual(['tier_rolling', 'failed'])
        expect(result.steps.at(-1)?.state).toBe('pending')
    })

    it('mirrors a CLI-driven run with no channel and no invented preflight', async () => {
        const { service, repository } = makeService({
            orchestrator: {
                upgradeStatus: vi.fn(() =>
                    Effect.succeed(
                        status({
                            status: 'agent_rolling',
                            operationId: 'upgrade-op-cli',
                            detail: null,
                        })
                    )
                ),
            },
        })

        const result = await run(service.status())

        expect(repository.mirrorObserved).toHaveBeenCalledWith(
            expect.objectContaining({
                planId: 'observed:upgrade-op-cli',
            })
        )
        expect(result.preflight?.ready).toBe(false)
        expect(result.preflight?.checks).toHaveLength(1)
        expect(result.preflight?.checks[0]?.detail).toContain(
            'started outside the console'
        )
        expect(result.backupId).toBeNull()
    })

    it('passes an unknown plan id through to the coordinator instead of inventing one', async () => {
        const { service } = makeService({
            orchestrator: {
                upgradeBegin: vi.fn(() =>
                    Effect.fail(
                        new Error(
                            "No upgrade plan 'upgrade-missing'. Resolve a release first."
                        )
                    )
                ),
            },
        })

        await expect(
            run(service.begin('upgrade-missing', true))
        ).rejects.toThrow("No upgrade plan 'upgrade-missing'")
    })

    it('shows a failed run truthfully and keeps rollback available', async () => {
        const { service } = makeService({
            orchestrator: {
                upgradeStatus: vi.fn(() =>
                    Effect.succeed(
                        status({
                            status: 'failed',
                            detail: 'UPGRADE_IMAGE_MISSING: Images are not present.',
                        })
                    )
                ),
                upgradeRollback: vi.fn(() =>
                    Effect.succeed(
                        status({
                            status: 'rolled_back',
                            detail: 'Restored the previous images for 2.0.0.',
                        })
                    )
                ),
            },
        })

        const failed = await run(service.status())
        const failing = failed.steps.find((step) => step.state === 'failed')
        expect(failing?.id).toBe('orchestrator_replaced')
        expect(failing?.detail).toContain('UPGRADE_IMAGE_MISSING')
        expect(failed.warnings.join(' ')).toContain(
            "failed at the 'orchestrator_replaced' stage"
        )
        expect(failed.detail).toContain('UPGRADE_IMAGE_MISSING')

        const rolledBack = await run(service.rollback('upgrade-op-1', true))
        expect(rolledBack.status).toBe('rolled_back')
        expect(rolledBack.warnings.join(' ')).toContain(
            'does not restore images by itself'
        )
    })

    it('treats a succeeded run as terminal in the rendered steps', async () => {
        const { service } = makeService({
            orchestrator: {
                upgradeStatus: vi.fn(() =>
                    Effect.succeed(status({ status: 'succeeded' }))
                ),
            },
        })

        const result = await run(service.status())

        expect(
            result.steps
                .filter((step) => step.id !== 'backup_verified')
                .every((step) => step.state === 'done')
        ).toBe(true)
        expect(
            result.steps.find((step) => step.id === 'backup_verified')?.state
        ).toBe('unknown')
        expect(result.warnings.join(' ')).toContain('terminal')
    })

    it('returns the recorded run history newest first, bounded by the request', async () => {
        const { service } = makeService({
            repositorySeed: [
                runRecord({ planId: 'upgrade-plan-1' }),
                runRecord({
                    planId: 'upgrade-plan-2',
                    createdAt: '2026-02-02T00:00:00.000Z',
                }),
            ],
        })

        const result = await run(service.runs(1))

        expect(result.runs).toHaveLength(1)
        expect(result.runs[0]?.planId).toBe('upgrade-plan-2')
    })
})

/* eslint-disable @typescript-eslint/no-unsafe-assignment -- vitest matchers are `any` */
import { Effect } from 'effect'
import { describe, expect, it, vi } from 'vitest'

import { provideTo } from '@n0safe-labs/effect-core'

import {
    UpgradeClientsPort,
    UpgradeEnvPort,
    UpgradeReleaseSourcePort,
} from '../upgrade.ports'

import { UpgradeService } from './upgrade.service'

const PLAN = {
    planId: 'upgrade-plan-1',
    currentVersion: '1.0.0',
    targetVersion: '2.0.0',
    imageSource: 'registry' as const,
    images: [
        { key: 'bff', ref: 'registry.example/deployer/bff@sha256:aaaa' },
        {
            key: 'runtime',
            ref: 'registry.example/deployer/runtime@sha256:bbbb',
        },
    ],
}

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

function makeService(
    orchestrator: Record<string, unknown> = {},
    releaseSource: {
        urls?: readonly string[]
        read?: (
            url: string
        ) => Promise<{ ok: true; text: string } | { ok: false; reason: string }>
    } = {},
    environment: Record<string, unknown> = {}
) {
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
    const effectFor = vi.fn(() => fake)
    const source = {
        urls: releaseSource.urls ?? [],
        read:
            releaseSource.read ??
            (() =>
                Promise.resolve({
                    ok: false as const,
                    reason: 'not configured',
                })),
        now: () => new Date('2026-02-01T00:00:00.000Z'),
    }
    const service = provideTo(new UpgradeService.live(), (effect) =>
        effect.pipe(
            Effect.provideService(UpgradeClientsPort, {
                effectFor,
            } as never),
            Effect.provideService(UpgradeReleaseSourcePort, source),
            Effect.provideService(UpgradeEnvPort, {
                get: (key) => environment[key],
            })
        )
    )
    return { service, effectFor, fake }
}

const run = <A>(effect: Effect.Effect<A, unknown>): Promise<A> =>
    Effect.runPromise(effect)

describe('the upgrade screen', () => {
    it('renders the coordinator status as ordered steps and keeps its facts', async () => {
        const { service, effectFor } = makeService({
            upgradeStatus: vi.fn(() =>
                Effect.succeed(
                    status({
                        status: 'tier_rolling',
                        detail: 'Converging the tier onto the target images.',
                    })
                )
            ),
        })

        const result = await run(service.status())

        expect(effectFor).toHaveBeenCalledWith(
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
            ['backup_verified', 'done'],
            ['orchestrator_replaced', 'done'],
            ['tier_rolling', 'active'],
            ['agent_rolling', 'pending'],
            ['succeeded', 'pending'],
        ])
        expect(result.warnings.join(' ')).toContain('no upgrade event stream')
    })

    it('reads the channel documents and the running version for the update check', async () => {
        const { service } = makeService(
            {
                upgradeStatus: vi.fn(() =>
                    Effect.succeed(status({ currentVersion: '1.0.0' }))
                ),
            },
            {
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
            }
        )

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
        const { service } = makeService(
            {
                upgradeStatus: vi.fn(() =>
                    Effect.succeed(status({ currentVersion: '1.0.0' }))
                ),
            },
            {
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
            { DEPLOYER_RELEASE_VERSION: '1.1.0' }
        )

        const updates = await run(service.updates())

        expect(updates.currentVersion).toBe('1.1.0')
        expect(
            updates.channels[0]?.changelog.map((release) => release.version)
        ).toEqual(['1.2.0'])
    })

    it('still reports the update check when the orchestrator cannot answer', async () => {
        const { service } = makeService(
            {
                upgradeStatus: vi.fn(() =>
                    Effect.fail(new Error('orchestrator is down'))
                ),
            },
            {
                urls: ['https://releases.example/stable/channel-index.json'],
                read: () =>
                    Promise.resolve({
                        ok: true as const,
                        text: JSON.stringify({
                            channel: 'stable',
                            releases: [{ version: '1.2.0' }],
                        }),
                    }),
            }
        )

        const updates = await run(service.updates())

        expect(updates.currentVersion).toBeNull()
        expect(updates.channels[0]?.updateAvailable).toBe(false)
        expect(updates.warnings.join(' ')).toContain(
            'did not report the running version'
        )
    })

    it('plans from the orchestrator’s own target and renders the image map', async () => {
        const { service, fake } = makeService()

        const plan = await run(service.plan(true))

        expect(fake.upgradePlan).toHaveBeenCalledWith({})
        expect(plan.planId).toBe('upgrade-plan-1')
        expect(plan.targetVersion).toBe('2.0.0')
        expect(plan.imageSource).toBe('registry')
        expect(plan.images).toEqual(PLAN.images)
        expect(plan.steps.map((step) => step.state)).toEqual([
            'done',
            'pending',
            'pending',
            'pending',
            'pending',
            'pending',
        ])
        expect(plan.warnings.join(' ')).toContain('does not verify a backup')
    })

    it('warns when a plan carries no image map', async () => {
        const { service } = makeService({
            upgradePlan: vi.fn(() => Effect.succeed({ ...PLAN, images: [] })),
        })

        const plan = await run(service.plan(true))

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
        const { service, fake } = makeService()

        const actions: readonly Effect.Effect<unknown, unknown>[] = [
            service.plan(false),
            service.begin('upgrade-plan-1', false),
            service.apply('upgrade-op-1', false),
            service.rollback('upgrade-op-1', false),
        ]

        for (const action of actions) {
            await expect(run(action)).rejects.toMatchObject({
                _tag: 'UpgradeConfirmationRequired',
                kind: 'validation',
            })
        }

        expect(fake.upgradePlan).not.toHaveBeenCalled()
        expect(fake.upgradeBegin).not.toHaveBeenCalled()
        expect(fake.upgradeApply).not.toHaveBeenCalled()
        expect(fake.upgradeRollback).not.toHaveBeenCalled()
    })

    it('passes an unknown plan id through to the coordinator instead of inventing one', async () => {
        const { service } = makeService({
            upgradeBegin: vi.fn(() =>
                Effect.fail(
                    new Error(
                        "No upgrade plan 'upgrade-missing'. Resolve a release first."
                    )
                )
            ),
        })

        await expect(
            run(service.begin('upgrade-missing', true))
        ).rejects.toThrow("No upgrade plan 'upgrade-missing'")
    })

    it('shows a failed run truthfully and keeps rollback available', async () => {
        const { service, fake } = makeService({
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
        })

        const failed = await run(service.status())
        expect(failed.steps.every((step) => step.state === 'unknown')).toBe(
            true
        )
        expect(failed.warnings.join(' ')).toContain(
            'cannot name the exact step'
        )
        expect(failed.detail).toContain('UPGRADE_IMAGE_MISSING')

        const rolledBack = await run(service.rollback('upgrade-op-1', true))
        expect(fake.upgradeRollback).toHaveBeenCalledWith({
            operationId: 'upgrade-op-1',
        })
        expect(rolledBack.status).toBe('rolled_back')
        expect(rolledBack.warnings.join(' ')).toContain(
            'does not restore images by itself'
        )
    })

    it('treats a succeeded run as terminal in the rendered steps', async () => {
        const { service } = makeService({
            upgradeStatus: vi.fn(() =>
                Effect.succeed(status({ status: 'succeeded' }))
            ),
        })

        const result = await run(service.status())

        expect(result.steps.every((step) => step.state === 'done')).toBe(true)
        expect(result.warnings.join(' ')).toContain('terminal')
    })
})

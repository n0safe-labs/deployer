import { Effect } from 'effect'
import { describe, expect, it } from 'vitest'

import { DatabasePort } from '@deployer/shared/core/modules/database/storage'

import { ProjectForbidden } from '@/modules/project/domain/project/project.errors'

import { ServiceSettingsRepository } from '../../repositories/service-settings.repository'

import { ServiceSettingsService } from './service-settings.service'

import type { ServiceSettingsContext } from '../../repositories/service-settings.repository'

const baseContext = (
    overrides: Partial<ServiceSettingsContext> = {}
): ServiceSettingsContext => ({
    service: {
        id: 'svc',
        builderId: 'dockerfile',
        providerId: 'github',
        type: 'app',
        groupId: 'grp',
        projectId: 'prj',
    },
    blueprint: { stack: 'compose', primitive: 'api', runnerKind: 'swarm' },
    groupSettings: [],
    allows: [],
    values: [],
    maxVersion: 0,
    ...overrides,
})

type Patch = {
    set: Readonly<Record<string, unknown>>
    unset: readonly string[]
}

function harness(
    initial: ServiceSettingsContext,
    options: { role?: string | null } = {}
) {
    let context = initial
    const patches: Patch[] = []
    const repository = {
        read: () => Effect.succeed(context),
        roleOf: () => Effect.succeed(options.role ?? null),
        apply: (_serviceId: string, _envKind: string | null, patch: Patch) =>
            Effect.sync(() => {
                patches.push(patch)
                // Simulate the write: overlay the set values at service scope.
                const values = [
                    ...context.values.filter(
                        (row) =>
                            row.envKind !== null ||
                            (!(row.key in patch.set) &&
                                !patch.unset.includes(row.key))
                    ),
                    ...Object.entries(patch.set).map(([key, value]) => ({
                        key,
                        envKind: null,
                        value,
                        version: 1,
                    })),
                ]
                context = {
                    ...context,
                    values,
                    maxVersion: Math.max(context.maxVersion, 1),
                }
            }),
    }
    const run = <A>(effect: Effect.Effect<A, unknown>) =>
        Effect.runPromise(effect)
    return {
        patches,
        read: (
            options: { environmentKind?: string; requesterId?: string } = {}
        ) =>
            run(
                new ServiceSettingsService.live()
                    .read('svc', {
                        ...(options.environmentKind === undefined
                            ? {}
                            : { environmentKind: options.environmentKind }),
                        ...(options.requesterId === undefined
                            ? {}
                            : { requesterId: options.requesterId }),
                    })
                    .pipe(
                        Effect.provideService(
                            ServiceSettingsRepository,
                            repository as never
                        ),
                        Effect.provideService(DatabasePort, {
                            db: {} as never,
                        })
                    )
            ),
        preview: (options: {
            set?: Record<string, unknown>
            unset?: string[]
            environmentKind?: string
        }) =>
            run(
                new ServiceSettingsService.live()
                    .preview('svc', {
                        set: options.set ?? {},
                        unset: options.unset ?? [],
                        ...(options.environmentKind === undefined
                            ? {}
                            : { environmentKind: options.environmentKind }),
                    })
                    .pipe(
                        Effect.provideService(
                            ServiceSettingsRepository,
                            repository as never
                        ),
                        Effect.provideService(DatabasePort, {
                            db: {} as never,
                        })
                    )
            ),
        explain: (key: string) =>
            run(
                new ServiceSettingsService.live().explain('svc', key).pipe(
                    Effect.provideService(
                        ServiceSettingsRepository,
                        repository as never
                    ),
                    Effect.provideService(DatabasePort, {
                        db: {} as never,
                    })
                )
            ),
        patch: (options: {
            set?: Record<string, unknown>
            unset?: string[]
            expectedEtag?: string
            requesterId?: string
        }) =>
            run(
                new ServiceSettingsService.live()
                    .patch('svc', {
                        set: options.set ?? {},
                        unset: options.unset ?? [],
                        ...(options.requesterId === undefined
                            ? {}
                            : { requesterId: options.requesterId }),
                        ...(options.expectedEtag === undefined
                            ? {}
                            : { expectedEtag: options.expectedEtag }),
                    })
                    .pipe(
                        Effect.provideService(
                            ServiceSettingsRepository,
                            repository as never
                        ),
                        Effect.provideService(DatabasePort, {
                            db: {} as never,
                        })
                    )
            ),
    }
}

describe('ServiceSettingsService', () => {
    it('reports the service value and where it came from', async () => {
        const service = harness(
            baseContext({
                values: [
                    {
                        key: 'runtime.replicas',
                        envKind: null,
                        value: 3,
                        version: 1,
                    },
                ],
            })
        )

        const view = await service.read()
        const replicas = view.values.find(
            (entry) => entry.key === 'runtime.replicas'
        )

        expect(replicas?.value).toBe(3)
        expect(replicas?.source).toBe('service')
    })

    it('keeps a group-enforced value and reports it locked', async () => {
        const service = harness(
            baseContext({
                groupSettings: [
                    {
                        key: 'runtime.replicas',
                        value: 2,
                        enforced: true,
                        envKind: null,
                        groupId: 'grp',
                        groupName: 'Group',
                        depth: 1,
                    },
                ],
                values: [
                    {
                        key: 'runtime.replicas',
                        envKind: null,
                        value: 3,
                        version: 1,
                    },
                ],
            })
        )

        const view = await service.read()
        const replicas = view.values.find(
            (entry) => entry.key === 'runtime.replicas'
        )

        expect(replicas?.value).toBe(2)
        expect(replicas?.locked).toBe(true)
        expect(replicas?.lockedBy).toBe('group')
        expect(view.issues.map((issue) => issue.code)).toContain('enforced')
    })

    it('applies a group value to its environment only', async () => {
        const service = harness(
            baseContext({
                groupSettings: [
                    {
                        key: 'runtime.replicas',
                        value: 2,
                        enforced: false,
                        envKind: null,
                        groupId: 'grp',
                        groupName: 'Group',
                        depth: 1,
                    },
                    {
                        key: 'runtime.replicas',
                        value: 5,
                        enforced: false,
                        envKind: 'production',
                        groupId: 'grp',
                        groupName: 'Group',
                        depth: 1,
                    },
                ],
            })
        )

        const production = await service.read({ environmentKind: 'production' })
        const staging = await service.read({ environmentKind: 'staging' })

        expect(
            production.values.find((entry) => entry.key === 'runtime.replicas')
                ?.value
        ).toBe(5)
        expect(
            staging.values.find((entry) => entry.key === 'runtime.replicas')
                ?.value
        ).toBe(2)
    })

    it('applies an environment-specific enforcement only in that environment', async () => {
        const service = harness(
            baseContext({
                groupSettings: [
                    {
                        key: 'runtime.replicas',
                        value: 5,
                        enforced: true,
                        envKind: 'production',
                        groupId: 'grp',
                        groupName: 'Group',
                        depth: 1,
                    },
                ],
                values: [
                    {
                        key: 'runtime.replicas',
                        envKind: null,
                        value: 9,
                        version: 1,
                    },
                ],
            })
        )

        const production = await service.read({ environmentKind: 'production' })
        const staging = await service.read({ environmentKind: 'staging' })

        expect(
            production.values.find((entry) => entry.key === 'runtime.replicas')
                ?.value
        ).toBe(5)
        expect(
            production.values.find((entry) => entry.key === 'runtime.replicas')
                ?.locked
        ).toBe(true)
        expect(
            staging.values.find((entry) => entry.key === 'runtime.replicas')
                ?.value
        ).toBe(9)
    })

    it('refuses to remove a group-enforced value', async () => {
        const service = harness(
            baseContext({
                groupSettings: [
                    {
                        key: 'runtime.replicas',
                        value: 2,
                        enforced: true,
                        envKind: null,
                        groupId: 'grp',
                        groupName: 'Group',
                        depth: 1,
                    },
                ],
            })
        )

        await expect(
            service.patch({ unset: ['runtime.replicas'] })
        ).rejects.toThrow(/enforced/)
        expect(service.patches).toHaveLength(0)
    })

    it('refuses an invalid value before writing', async () => {
        const service = harness(baseContext())

        await expect(
            service.patch({
                set: {
                    'runtime.health.timeoutSeconds': 60,
                    'runtime.health.intervalSeconds': 30,
                },
            })
        ).rejects.toThrow(/shorter than the interval/)
        expect(service.patches).toHaveLength(0)
    })

    it('writes set and unset and returns the new etag', async () => {
        const service = harness(baseContext())

        const view = await service.patch({
            set: { 'runtime.replicas': 4 },
        })

        expect(service.patches).toEqual([
            { set: { 'runtime.replicas': 4 }, unset: [] },
        ])
        expect(
            view.values.find((entry) => entry.key === 'runtime.replicas')?.value
        ).toBe(4)
        expect(view.etag).toBe('1:1')
    })

    it('previews a replicas change as a scale', async () => {
        const service = harness(
            baseContext({
                values: [
                    {
                        key: 'runtime.replicas',
                        envKind: null,
                        value: 2,
                        version: 1,
                    },
                ],
                maxVersion: 1,
            })
        )

        const report = await service.preview({ set: { 'runtime.replicas': 3 } })

        expect(report.items[0]?.severity).toBe('scale')
        // No environment selected is not production: no approval gate is assumed.
        expect(report.items.map((item) => item.severity)).not.toContain(
            'approval'
        )
        expect(report.readyToSave).toBe(true)
        expect(report.blocked).toEqual([])
    })

    it('adds the approval gate only when production is explicitly selected', async () => {
        const service = harness(baseContext())

        const report = await service.preview({
            set: { 'runtime.replicas': 3 },
            environmentKind: 'production',
        })

        expect(report.items.map((item) => item.severity)).toContain('approval')
    })

    it('blocks a preview that fails validation', async () => {
        const service = harness(baseContext())

        const report = await service.preview({
            set: {
                'runtime.health.timeoutSeconds': 60,
                'runtime.health.intervalSeconds': 30,
            },
        })

        expect(report.readyToSave).toBe(false)
        expect(report.blocked[0]?.code).toBe('invalid')
    })

    it('blocks a preview that removes an enforced value', async () => {
        const service = harness(
            baseContext({
                groupSettings: [
                    {
                        key: 'runtime.replicas',
                        value: 2,
                        enforced: true,
                        envKind: null,
                        groupId: 'grp',
                        groupName: 'Group',
                        depth: 1,
                    },
                ],
            })
        )

        const report = await service.preview({ unset: ['runtime.replicas'] })

        expect(report.readyToSave).toBe(false)
        expect(report.blocked.map((item) => item.code)).toContain('enforced')
    })

    it('exposes the value and the lock', async () => {
        const service = harness(
            baseContext({
                groupSettings: [
                    {
                        key: 'runtime.replicas',
                        value: 2,
                        enforced: true,
                        envKind: null,
                        groupId: 'grp',
                        groupName: 'Group',
                        depth: 1,
                    },
                ],
                values: [
                    {
                        key: 'runtime.replicas',
                        envKind: null,
                        value: 3,
                        version: 1,
                    },
                ],
            })
        )

        const explanation = await service.explain('runtime.replicas')

        expect(explanation.value).toBe(2)
        expect(explanation.source).toBe('group')
        expect(explanation.steps.map((step) => step.action)).toEqual(
            expect.arrayContaining(['set', 'skip-locked'])
        )
    })

    it('refuses a stale etag', async () => {
        const service = harness(
            baseContext({
                values: [
                    {
                        key: 'runtime.replicas',
                        envKind: null,
                        value: 1,
                        version: 2,
                    },
                ],
                maxVersion: 2,
            })
        )

        await expect(
            service.patch({
                set: { 'runtime.replicas': 2 },
                expectedEtag: '1:1',
            })
        ).rejects.toThrow(/changed since you loaded/)
        expect(service.patches).toHaveLength(0)
    })

    describe('promotion policy', () => {
        const enabledPolicy = baseContext({
            values: [
                {
                    key: 'promotion.enabled',
                    envKind: null,
                    value: true,
                    version: 1,
                },
            ],
        })

        it('reports promotion as disabled with no stored policy', async () => {
            const service = harness(baseContext())

            const view = await service.read({ requesterId: 'someone' })

            expect(view.promotion?.enabled).toBe(false)
            expect(view.promotion?.canPromote).toBe(false)
            expect(view.promotion?.disabledReason).toContain(
                'Promotion is disabled'
            )
            expect(
                view.values.find((entry) => entry.key === 'promotion.enabled')
                    ?.disabledReason
            ).toBe('Only a project owner can change the promotion policy.')
        })

        it('lets an owner promote once the policy is enabled', async () => {
            const service = harness(enabledPolicy, { role: 'owner' })

            const view = await service.read({ requesterId: 'owner-user' })

            expect(view.promotion?.viewerRole).toBe('owner')
            expect(view.promotion?.canPromote).toBe(true)
            expect(view.promotion?.disabledReason).toBeUndefined()
        })

        it('refuses a deployer the default role list names', async () => {
            const service = harness(enabledPolicy, { role: 'deployer' })

            const view = await service.read({ requesterId: 'deployer-user' })

            expect(view.promotion?.canPromote).toBe(false)
            expect(view.promotion?.disabledReason).toContain(
                'The deployer role cannot promote this service.'
            )
            expect(view.promotion?.disabledReason).toContain(
                'Allowed roles: owner, maintainer.'
            )
        })

        it('refuses a non-owner who writes a promotion key', async () => {
            const service = harness(baseContext(), { role: 'deployer' })

            const attempt = service.patch({
                set: { 'promotion.enabled': true },
                requesterId: 'deployer-user',
            })

            await expect(attempt).rejects.toBeInstanceOf(ProjectForbidden)
            await expect(attempt).rejects.toThrow(
                'Only a project owner can change the promotion policy.'
            )
            expect(service.patches).toHaveLength(0)
        })

        it('lets the owner enable promotion and returns the new gate', async () => {
            const service = harness(baseContext(), { role: 'owner' })

            const view = await service.patch({
                set: { 'promotion.enabled': true },
                requesterId: 'owner-user',
            })

            expect(service.patches).toEqual([
                { set: { 'promotion.enabled': true }, unset: [] },
            ])
            expect(view.promotion?.enabled).toBe(true)
            expect(view.promotion?.canPromote).toBe(true)
        })
    })
})

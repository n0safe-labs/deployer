import { Effect } from 'effect'
import { describe, expect, it } from 'vitest'

import { DatabasePort } from '@deployer/shared/core/modules/database/storage'

import { GroupStore } from '../../repositories/group.repository'

import { GroupSettingsService } from './group-settings.service'

const row = (
    id: string,
    groupId: string,
    key: string,
    value: unknown,
    enforced = false
) => ({
    id,
    groupId,
    key,
    value,
    enforced,
    envKind: null,
})

const tree = (
    overrides: { settings?: unknown[]; allows?: unknown[] } = {}
) => ({
    groups: [
        { id: 'root', name: 'Company', parentId: null, projectId: null },
        { id: 'shop', name: 'Shop', parentId: 'root', projectId: null },
    ],
    services: [],
    settings: overrides.settings ?? [],
    allows: overrides.allows ?? [],
    environments: [],
    serviceEnvironments: [],
    blueprints: [],
    ports: [],
    bindings: [],
    policies: [],
})

const allowRow = (
    id: string,
    groupId: string,
    key: string,
    allow: unknown,
    envKind: string | null = null
) => ({ id, groupId, key, allow, envKind })

function harness(current = tree()) {
    const writes: unknown[] = []
    const store = {
        sync: () => Effect.succeed(current),
        setSetting: (_ownerId: string, input: unknown) =>
            Effect.sync(() => {
                writes.push(input)
                return input
            }),
        resetSetting: () => Effect.void,
    }
    const run = <A>(
        effect: Effect.Effect<A, unknown, DatabasePort | GroupStore>
    ) =>
        Effect.runPromise(
            effect.pipe(
                Effect.provideService(GroupStore, store as never),
                Effect.provideService(DatabasePort, {
                    db: {} as never,
                })
            ) as Effect.Effect<A>
        )
    return {
        writes,
        read: () => run(new GroupSettingsService.live().read('owner', 'shop')),
        patch: (input: {
            set: Record<string, unknown>
            unset?: string[]
            enforced?: boolean
            expectedEtag?: string
        }) =>
            run(
                new GroupSettingsService.live().patch('owner', 'shop', {
                    set: input.set,
                    unset: input.unset ?? [],
                    enforced: input.enforced ?? false,
                    ...(input.expectedEtag === undefined
                        ? {}
                        : { expectedEtag: input.expectedEtag }),
                })
            ),
        explain: (key: string, envKind?: string | null) =>
            run(
                new GroupSettingsService.live().explain(
                    'owner',
                    'shop',
                    key,
                    envKind
                )
            ),
        violations: (envKind?: string | null) =>
            run(
                new GroupSettingsService.live().violations(
                    'owner',
                    'shop',
                    envKind
                )
            ),
    }
}

describe('GroupSettingsService', () => {
    it('returns the ladder and the nearest value', async () => {
        const service = harness(
            tree({
                settings: [
                    row('r1', 'root', 'runtime.replicas', 2),
                    row('r2', 'shop', 'runtime.replicas', 3),
                ],
            })
        )

        const view = await service.read()

        expect(view.levels.map((level) => level.name)).toEqual([
            'Company',
            'Shop',
        ])
        expect(view.values).toEqual([
            expect.objectContaining({
                key: 'runtime.replicas',
                value: 3,
                sourceGroupName: 'Shop',
                enforced: false,
            }),
        ])
    })

    it('lets an enforced ancestor win over the nearer value', async () => {
        const service = harness(
            tree({
                settings: [
                    row('r1', 'root', 'runtime.replicas', 2, true),
                    row('r2', 'shop', 'runtime.replicas', 3),
                ],
            })
        )

        const view = await service.read()

        expect(view.values[0]).toMatchObject({
            value: 2,
            enforced: true,
            enforcedByGroupId: 'root',
        })
    })

    it('refuses a stale etag', async () => {
        const service = harness(tree())

        await expect(
            service.patch({
                set: { 'runtime.replicas': 3 },
                expectedEtag: 'stale',
            })
        ).rejects.toThrow(/changed since you loaded/)
        expect(service.writes).toHaveLength(0)
    })

    it('refuses an undeclared key before writing', async () => {
        const service = harness(tree())

        await expect(
            service.patch({ set: { 'domains.domian': 'x' } })
        ).rejects.toThrow(/not a group setting/)
        expect(service.writes).toHaveLength(0)
    })

    describe('release settings', () => {
        const freezeWindows = JSON.stringify([
            {
                id: 'holiday',
                name: 'Year-end freeze',
                days: [4, 5],
                from: '17:00',
                to: '09:00',
                timezone: 'Europe/Paris',
                action: 'block',
                enabled: true,
            },
        ])

        it('writes the three release settings and composes their rows', async () => {
            // `sync` always returns the initial tree, so the rows are seeded here: the write
            // path is asserted on `writes`, the composed view on what the tree already holds.
            const service = harness(
                tree({
                    settings: [
                        row('release-1', 'shop', 'releases.approvals', true),
                        row('release-2', 'shop', 'releases.approvers', 3),
                        row(
                            'release-3',
                            'shop',
                            'releases.freezeWindows',
                            freezeWindows
                        ),
                    ],
                })
            )

            const view = await service.patch({
                set: {
                    'releases.approvals': true,
                    'releases.approvers': 3,
                    'releases.freezeWindows': freezeWindows,
                },
            })

            expect(service.writes).toEqual([
                {
                    groupId: 'shop',
                    key: 'releases.approvals',
                    value: true,
                    enforced: false,
                    envKind: null,
                },
                {
                    groupId: 'shop',
                    key: 'releases.approvers',
                    value: 3,
                    enforced: false,
                    envKind: null,
                },
                {
                    groupId: 'shop',
                    key: 'releases.freezeWindows',
                    value: freezeWindows,
                    enforced: false,
                    envKind: null,
                },
            ])
            expect(view.values).toEqual([
                expect.objectContaining({
                    key: 'releases.approvals',
                    value: true,
                    sourceGroupName: 'Shop',
                }),
                expect.objectContaining({
                    key: 'releases.approvers',
                    value: 3,
                    sourceGroupName: 'Shop',
                }),
                expect.objectContaining({
                    key: 'releases.freezeWindows',
                    value: freezeWindows,
                    sourceGroupName: 'Shop',
                }),
            ])
            expect(view.levels.at(-1)?.rows.map((entry) => entry.key)).toEqual([
                'releases.approvals',
                'releases.approvers',
                'releases.freezeWindows',
            ])
        })

        it('refuses a freeze window with an unknown time zone before writing', async () => {
            const service = harness(tree())
            const windows = JSON.stringify([
                {
                    id: 'holiday',
                    name: 'Year-end freeze',
                    days: [4, 5],
                    from: '17:00',
                    to: '09:00',
                    timezone: 'Mars/Olympus',
                    action: 'block',
                    enabled: true,
                },
            ])

            await expect(
                service.patch({ set: { 'releases.freezeWindows': windows } })
            ).rejects.toThrow(/not a time zone/)
            expect(service.writes).toHaveLength(0)
        })

        it('refuses more than ten approvers before writing', async () => {
            const service = harness(tree())

            await expect(
                service.patch({ set: { 'releases.approvers': 11 } })
            ).rejects.toThrow(/whole number from 1 to 10/)
            expect(service.writes).toHaveLength(0)
        })

        it('refuses a freeze-window value that is not the stored JSON string', async () => {
            const service = harness(tree())

            await expect(
                service.patch({
                    set: { 'releases.freezeWindows': ['not-json-text'] },
                })
            ).rejects.toThrow(/must be text/)
            expect(service.writes).toHaveLength(0)
        })
    })

    it('explains which level set the value', async () => {
        const service = harness(
            tree({
                settings: [
                    row('r1', 'root', 'runtime.replicas', 2),
                    row('r2', 'shop', 'runtime.replicas', 3),
                ],
            })
        )

        const explanation = await service.explain('runtime.replicas')

        expect(explanation.sourceGroupId).toBe('shop')
        expect(explanation.steps.map((step) => step.action)).toEqual([
            'set',
            'set',
        ])
    })

    it('explains an environment-scoped lens when envKind is given and stays unscoped otherwise', async () => {
        const scopedRow = (
            id: string,
            groupId: string,
            key: string,
            value: unknown,
            envKind: string
        ) => ({
            ...row(id, groupId, key, value),
            envKind,
        })
        const service = harness(
            tree({
                settings: [
                    row('r1', 'root', 'runtime.replicas', 2),
                    scopedRow(
                        'r2',
                        'shop',
                        'runtime.replicas',
                        4,
                        'production'
                    ),
                    scopedRow('r3', 'root', 'runtime.replicas', 5, 'staging'),
                ],
            })
        )

        const production = await service.explain(
            'runtime.replicas',
            'production'
        )
        expect(production.sourceGroupId).toBe('shop')
        expect(production.value).toBe(4)
        expect(production.steps.map((step) => step.value)).toEqual([2, 4])

        const unscoped = await service.explain('runtime.replicas')
        expect(unscoped.sourceGroupId).toBe('root')
        expect(unscoped.value).toBe(2)
        expect(unscoped.steps.map((step) => step.value)).toEqual([2])

        const staging = await service.explain('runtime.replicas', 'staging')
        expect(staging.sourceGroupId).toBe('root')
        expect(staging.value).toBe(5)
        expect(staging.steps.map((step) => step.value)).toEqual([2, 5])
    })

    it('exposes allows and violations on read and includes allows in the etag', async () => {
        const settings = [row('r1', 'shop', 'runtime.replicas', 3)]
        const plain = harness(tree({ settings }))
        const narrowed = harness(
            tree({
                settings,
                allows: [
                    allowRow('a1', 'root', 'runtime.replicas', {
                        kind: 'range',
                        max: 2,
                    }),
                ],
            })
        )
        const plainView = await plain.read()
        const narrowedView = await narrowed.read()

        expect(narrowedView.allows).toHaveLength(1)
        expect(narrowedView.violations).toEqual([
            expect.objectContaining({
                code: 'not_allowed',
                groupId: 'shop',
                groupName: 'Shop',
                key: 'runtime.replicas',
                value: 3,
                policyGroupId: 'root',
                policyGroupName: 'Company',
            }),
        ])
        expect(narrowedView.etag).not.toBe(plainView.etag)
    })

    it('lists violations through the violations query lens', async () => {
        const service = harness(
            tree({
                settings: [row('r1', 'shop', 'runtime.replicas', 3)],
                allows: [
                    allowRow('a1', 'root', 'runtime.replicas', {
                        kind: 'range',
                        max: 2,
                    }),
                ],
            })
        )
        const result = await service.violations()
        expect(result.items).toEqual([
            expect.objectContaining({
                code: 'not_allowed',
                groupId: 'shop',
                key: 'runtime.replicas',
                policyGroupId: 'root',
            }),
        ])
    })

    it('refuses a value outside the allow chain before writing anything', async () => {
        const service = harness(
            tree({
                settings: [row('r1', 'root', 'runtime.replicas', 2)],
                allows: [
                    allowRow('a1', 'root', 'runtime.replicas', {
                        kind: 'range',
                        max: 2,
                    }),
                ],
            })
        )
        const before = await service.read()

        await expect(
            service.patch({ set: { 'runtime.replicas': 4 } })
        ).rejects.toMatchObject({
            _tag: 'GroupSettingAllowViolation',
        })
        await expect(
            service.patch({ set: { 'runtime.replicas': 4 } })
        ).rejects.toThrow(/not_allowed:/)
        expect(service.writes).toHaveLength(0)
        expect((await service.read()).etag).toBe(before.etag)
    })

    it('refuses resetting under an enforced ancestor as one atomic rejection', async () => {
        const service = harness(
            tree({
                settings: [
                    row('r1', 'root', 'runtime.replicas', 2, true),
                    row('r2', 'shop', 'runtime.replicas', 2),
                ],
            })
        )

        await expect(
            service.patch({
                set: { 'releases.approvers': 3 },
                unset: ['runtime.replicas'],
            })
        ).rejects.toMatchObject({
            _tag: 'GroupSettingEnforced',
        })
        expect(service.writes).toHaveLength(0)
    })

    it('narrows and skips excluded values in the explanation', async () => {
        const service = harness(
            tree({
                settings: [
                    row('r1', 'root', 'releases.rollout', 'recreate'),
                    row('r2', 'shop', 'releases.rollout', 'rolling'),
                ],
                allows: [
                    allowRow('a1', 'root', 'releases.rollout', {
                        kind: 'values',
                        values: ['rolling', 'canary'],
                    }),
                ],
            })
        )

        const explanation = await service.explain('releases.rollout', null)
        expect(explanation.value).toBe('rolling')
        expect(explanation.sourceGroupId).toBe('shop')
        expect(explanation.allow).toEqual({
            kind: 'values',
            values: ['rolling', 'canary'],
        })
        expect(explanation.steps).toMatchObject([
            {
                groupId: 'root',
                action: 'narrowed',
                allow: { kind: 'values', values: ['rolling', 'canary'] },
            },
            {
                groupId: 'root',
                action: 'skip-excluded',
                value: 'recreate',
            },
            {
                groupId: 'shop',
                action: 'set',
                value: 'rolling',
            },
        ])
        expect(explanation.violations).toEqual([
            expect.objectContaining({
                code: 'not_allowed',
                groupId: 'root',
                policyGroupId: 'root',
            }),
        ])
    })
})

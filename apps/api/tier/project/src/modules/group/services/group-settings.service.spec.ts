import { Effect } from 'effect'
import { describe, expect, it } from 'vitest'

import { GroupSettingsService } from './group-settings.service'

import { GroupStore } from '../repositories/group.repository'
import { DatabasePort } from '@project/core/database/database.port'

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

const tree = (overrides: { settings?: unknown[] } = {}) => ({
    groups: [
        { id: 'root', name: 'Company', parentId: null, projectId: null },
        { id: 'shop', name: 'Shop', parentId: 'root', projectId: null },
    ],
    services: [],
    settings: overrides.settings ?? [],
    allows: [],
    environments: [],
    serviceEnvironments: [],
    blueprints: [],
    ports: [],
    bindings: [],
    policies: [],
})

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
            ) as Effect.Effect<A, never, never>
        )
    return {
        writes,
        read: () =>
            run(
                new GroupSettingsService.live().read('owner', 'shop')
            ),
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
        explain: (key: string) =>
            run(
                new GroupSettingsService.live().explain('owner', 'shop', key)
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
})

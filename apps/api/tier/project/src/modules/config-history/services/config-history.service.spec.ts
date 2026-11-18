import { Context, Effect, Exit, Cause } from 'effect'
import { describe, expect, it, vi } from 'vitest'

import type {
    ConfigRevisionRow,
} from '@deployer/nest-schema/global/project/config-revision'

import {
    ConfigRepoInvalid,
} from '@/modules/config-repo/domain/config-repo.errors'

import { redactSnapshot } from '../domain/config-snapshot'
import {
    ConfigRevisionStore,
    type ConfigRevisionStoreShape,
} from '../repositories/config-history.repository'

import { DatabasePort } from '@project/core/database/database.port'

import { ConfigHistoryServiceImpl } from './config-history.service'

const at = new Date('2026-11-18T10:00:00.000Z')

function revision(
    overrides: Partial<ConfigRevisionRow> = {}
): ConfigRevisionRow {
    return {
        id: '11111111-1111-4111-8111-111111111111',
        source: 'dashboard',
        resourceType: 'project',
        resourceId: '22222222-2222-4222-8222-222222222222',
        snapshot: { name: 'api', port: 3000 },
        snapshotHash: 'hash-1',
        parentRevisionId: null,
        commitSha: null,
        parents: [],
        authorName: null,
        authorEmail: null,
        signature: null,
        operation: 'apply',
        rollbackOf: null,
        expectedPlanHash: null,
        actualPlanHash: null,
        plan: null,
        appliedBy: 'user-1',
        appliedAt: at,
        ...overrides,
    }
}

function world(options: { snapshot?: Record<string, unknown> } = {}) {
    const state = {
        snapshot: options.snapshot ?? { name: 'api', port: 3000 },
        latest: null as ConfigRevisionRow | null,
        rows: new Map<string, ConfigRevisionRow>(),
    }

    const store = {
        capture: vi.fn(() => Effect.succeed(state.snapshot)),
        append: vi.fn((input: { snapshotHash: string }) => {
            const row = revision({
                id: `rev-${state.rows.size + 1}`,
                snapshot: state.snapshot,
                snapshotHash: input.snapshotHash,
                parentRevisionId: state.latest?.id ?? null,
            })
            state.rows.set(row.id, row)
            state.latest = row
            return Effect.succeed(row)
        }),
        findById: vi.fn((id: string) => {
            const row = state.rows.get(id)
            return Effect.succeed(row ?? null)
        }),
        latestFor: vi.fn(() => Effect.succeed(state.latest)),
        listFor: vi.fn(() => Effect.succeed([...state.rows.values()])),
        restore: vi.fn(() =>
            Effect.succeed({ skipped: ['settings.apiKey'] })
        ),
    }

    const provide = <A, E>(
        effect: Effect.Effect<A, E, ConfigRevisionStore | DatabasePort>
    ) =>
        effect.pipe(
            Effect.provide(
                Context.make(
                    ConfigRevisionStore,
                    store as unknown as ConfigRevisionStoreShape
                )
            ),
            Effect.provideService(DatabasePort, {} as never)
        )

    const run = <A, E>(
        effect: Effect.Effect<A, E, ConfigRevisionStore | DatabasePort>
    ) => Effect.runPromise(provide(effect))

    const runExit = <A, E>(
        effect: Effect.Effect<A, E, ConfigRevisionStore | DatabasePort>
    ) => Effect.runPromiseExit(provide(effect))

    return { store, state, run, runExit }
}

describe('ConfigHistoryService.record (PROJ-029)', () => {
    it('appends a revision with the snapshot hash and the previous revision as parent', async () => {
        const t = world()
        const service = new ConfigHistoryServiceImpl()

        const written = await t.run(
            service.record({
                resourceType: 'project',
                resourceId: 'p1',
                actorId: 'user-1',
            })
        )

        expect(t.store.capture).toHaveBeenCalledWith('project', 'p1')
        expect(written?.snapshotHash).toBeTruthy()
        expect(t.store.append).toHaveBeenCalledWith(
            expect.objectContaining({
                resourceType: 'project',
                resourceId: 'p1',
                parentRevisionId: null,
                operation: 'apply',
                actorId: 'user-1',
            })
        )
    })

    it('does not record a write that changed nothing', async () => {
        const t = world()
        // First write lands, the second sees the same snapshot.
        const service = new ConfigHistoryServiceImpl()
        await t.run(
            service.record({
                resourceType: 'project',
                resourceId: 'p1',
                actorId: 'user-1',
            })
        )

        const second = await t.run(
            service.record({
                resourceType: 'project',
                resourceId: 'p1',
                actorId: 'user-1',
            })
        )

        expect(second).toBeNull()
        expect(t.store.append).toHaveBeenCalledTimes(1)
    })
})

describe('ConfigHistoryService.restore (PROJ-029)', () => {
    it('restores the snapshot and appends a NEW rollback revision', async () => {
        const t = world()
        const service = new ConfigHistoryServiceImpl()
        const target = revision({ id: 'target-rev' })
        t.state.rows.set(target.id, target)

        const result = await t.run(service.restore(target.id, 'user-2'))

        expect(t.store.restore).toHaveBeenCalledWith(
            'project',
            target.resourceId,
            target.snapshot
        )
        expect(result.restoredRevisionId).toBe('target-rev')
        expect(result.revisionId).not.toBe(target.id)
        expect(result.skippedSecrets).toEqual(['settings.apiKey'])
        expect(t.store.append).toHaveBeenCalledWith(
            expect.objectContaining({
                operation: 'rollback',
                rollbackOf: target.id,
            })
        )
        // The target row is untouched: history only grows.
        expect(t.state.rows.get('target-rev')).toBe(target)
    })

    it('refuses a git revision, which has no snapshot to restore', async () => {
        const t = world()
        const service = new ConfigHistoryServiceImpl()
        t.state.rows.set(
            'git-rev',
            revision({ id: 'git-rev', source: 'git', snapshot: null })
        )

        const exit = await Effect.runPromiseExit(
            service
                .restore('git-rev', 'user-2')
                .pipe(
                    Effect.provide(
                        Context.make(
                            ConfigRevisionStore,
                            {
                                findById: () =>
                                    Effect.succeed(
                                        t.state.rows.get('git-rev') ?? null
                                    ),
                            } as unknown as ConfigRevisionStoreShape
                        )
                    ),
                    Effect.provideService(DatabasePort, {} as never)
                )
        )

        expect(Exit.isFailure(exit)).toBe(true)
        if (Exit.isFailure(exit)) {
            const error = Cause.findErrorOption(exit.cause)
            expect(error._tag).toBe('Some')
            expect(
                error._tag === 'Some' ? error.value : null
            ).toBeInstanceOf(ConfigRepoInvalid)
        }
    })
})

describe('ConfigHistoryService.diff (PROJ-029)', () => {
    it('refuses to compare two different resources', async () => {
        const t = world()
        const service = new ConfigHistoryServiceImpl()
        t.state.rows.set(
            'a',
            revision({ id: 'a', resourceId: 'project-a' })
        )
        t.state.rows.set(
            'b',
            revision({ id: 'b', resourceId: 'project-b' })
        )

        const exit = await t.runExit(service.diff('a', 'b'))
        expect(Exit.isFailure(exit)).toBe(true)
    })

    it('never exposes a secret value in the diff', async () => {
        const t = world()
        const service = new ConfigHistoryServiceImpl()
        t.state.rows.set(
            'old',
            revision({
                id: 'old',
                snapshot: redactSnapshot({
                    name: 'api',
                    settings: { webhookSecret: 'whsec_old' },
                }) as Record<string, unknown>,
            })
        )
        t.state.rows.set(
            'new',
            revision({
                id: 'new',
                snapshot: redactSnapshot({
                    name: 'api',
                    settings: { webhookSecret: 'whsec_new' },
                }) as Record<string, unknown>,
            })
        )

        const result = await t.run(service.diff('old', 'new'))

        expect(result.changes).toEqual([
            {
                path: 'settings.webhookSecret',
                kind: 'changed',
                redacted: true,
                before: null,
                after: null,
            },
        ])
        expect(JSON.stringify(result)).not.toContain('whsec_')
    })
})

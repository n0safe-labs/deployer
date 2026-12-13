import { Effect } from 'effect'
import { describe, expect, it, vi } from 'vitest'

import { ConfigRevisionStore } from '@/modules/config-history/repositories/config-history.repository'
import { ConfigHistoryService } from '@/modules/config-history/services/config-history.service'
import { ProjectStore } from '@/modules/project/repositories/project.repository'

import {
    ConfigRepoInvalid,
    ConfigRevisionMissing,
} from '../domain/config-repo.errors'

import { ConfigRepoService } from './config-repo.service'

const PROJECT_ID = '11111111-1111-4111-8111-111111111111'
const TARGET_ID = '22222222-2222-4222-8222-222222222222'
const LATEST_ID = '33333333-3333-4333-8333-333333333333'
const NEW_ID = '44444444-4444-4444-8444-444444444444'
const GIT_ID = '55555555-5555-4555-8555-555555555555'
const ACTOR = { userId: 'admin-1', role: 'admin' }

const TARGET_SNAPSHOT = {
    name: 'old-name',
    environmentVariables: {
        TOKEN: 'redacted:sha256:aaa',
        ADDED_IN_TARGET: '2',
    },
}
const LATEST_SNAPSHOT = {
    name: 'new-name',
    environmentVariables: {
        TOKEN: 'redacted:sha256:bbb',
        REMOVED_IN_TARGET: '3',
    },
}

function revisionRow(
    id: string,
    snapshot: Record<string, unknown> | null,
    overrides: Record<string, unknown> = {}
) {
    return {
        id,
        source: 'dashboard',
        resourceType: 'project',
        resourceId: PROJECT_ID,
        snapshot,
        snapshotHash: `hash-${id}`,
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
        appliedBy: 'admin-1',
        appliedAt: new Date('2026-12-13T10:00:00.000Z'),
        ...overrides,
    }
}

function world() {
    const rows = new Map([
        [TARGET_ID, revisionRow(TARGET_ID, TARGET_SNAPSHOT)],
        [LATEST_ID, revisionRow(LATEST_ID, LATEST_SNAPSHOT)],
        [
            GIT_ID,
            revisionRow(GIT_ID, null, {
                source: 'git',
                resourceType: null,
                resourceId: null,
                commitSha: 'a'.repeat(40),
            }),
        ],
    ])
    const store = {
        findById: vi.fn((id: string) => Effect.succeed(rows.get(id) ?? null)),
        latestFor: vi.fn(() => Effect.succeed(rows.get(LATEST_ID) ?? null)),
        restore: vi.fn(() =>
            Effect.succeed({ skipped: ['environmentVariables.TOKEN'] })
        ),
        capture: vi.fn(() => Effect.succeed(TARGET_SNAPSHOT)),
        append: vi.fn(() =>
            Effect.succeed({
                ...revisionRow(NEW_ID, TARGET_SNAPSHOT),
                operation: 'rollback',
            })
        ),
    }
    const projects = {
        findById: vi.fn(() =>
            Effect.succeed({ id: PROJECT_ID, ownerId: ACTOR.userId })
        ),
        findCollaboratorByUserAndProject: vi.fn(() => Effect.succeed(null)),
        findServiceProjectId: vi.fn(() => Effect.succeed(PROJECT_ID)),
        findEnvironmentById: vi.fn(() =>
            Effect.succeed({ projectId: PROJECT_ID })
        ),
    }
    const run = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
        Effect.runPromise(
            effect.pipe(
                Effect.provideService(ConfigRevisionStore, store as never),
                Effect.provideService(
                    ConfigHistoryService,
                    ConfigHistoryService.live as never
                ),
                Effect.provideService(ProjectStore, projects as never)
            ) as Effect.Effect<A, E, never>
        )
    return { store, projects, run, service: ConfigRepoService.live }
}

describe('ConfigRepoService.restorePreview (E07)', () => {
    it('diffs the current revision to the target and names every key and skipped secret', async () => {
        const w = world()

        const preview = await w.run(
            w.service.restorePreview({ revisionId: TARGET_ID }, ACTOR)
        )

        expect(preview.targetRevisionId).toBe(TARGET_ID)
        expect(preview.currentRevisionId).toBe(LATEST_ID)
        expect(preview.resourceType).toBe('project')
        expect(preview.resourceId).toBe(PROJECT_ID)
        expect(preview.skippedSecrets).toEqual(['environmentVariables.TOKEN'])
        expect(preview.keys).toEqual(
            expect.arrayContaining([
                { key: 'name', kind: 'changed' },
                { key: 'environmentVariables.TOKEN', kind: 'changed' },
                { key: 'environmentVariables.ADDED_IN_TARGET', kind: 'added' },
                {
                    key: 'environmentVariables.REMOVED_IN_TARGET',
                    kind: 'removed',
                },
            ])
        )
        const secretChange = preview.changes.find(
            (change) => change.path === 'environmentVariables.TOKEN'
        )
        expect(secretChange).toMatchObject({
            redacted: true,
            before: null,
            after: null,
        })
        expect(w.store.restore).not.toHaveBeenCalled()
    })

    it('reports no keys when the target is already current', async () => {
        const w = world()

        const preview = await w.run(
            w.service.restorePreview({ revisionId: LATEST_ID }, ACTOR)
        )

        expect(preview.currentRevisionId).toBe(LATEST_ID)
        expect(preview.changes).toEqual([])
        expect(preview.keys).toEqual([])
    })

    it('refuses a git revision exactly like restore does', async () => {
        const w = world()

        const error = await w
            .run(w.service.restorePreview({ revisionId: GIT_ID }, ACTOR))
            .catch((cause: unknown) => cause)

        expect(error).toBeInstanceOf(ConfigRepoInvalid)
    })

    it('refuses a missing revision', async () => {
        const w = world()
        const missing = '99999999-9999-4999-8999-999999999999'

        const error = await w
            .run(w.service.restorePreview({ revisionId: missing }, ACTOR))
            .catch((cause: unknown) => cause)

        expect(error).toBeInstanceOf(ConfigRevisionMissing)
    })
})

describe('ConfigRepoService.restore (E07 additive result)', () => {
    it('states the changes and keys it made', async () => {
        const w = world()

        const restored = await w.run(
            w.service.restore({ revisionId: TARGET_ID }, ACTOR)
        )

        expect(restored.revisionId).toBe(NEW_ID)
        expect(restored.restoredRevisionId).toBe(TARGET_ID)
        expect(restored.skippedSecrets).toEqual(['environmentVariables.TOKEN'])
        expect(restored.keys).toContainEqual({ key: 'name', kind: 'changed' })
        expect(restored.changes.length).toBeGreaterThan(0)
    })
})

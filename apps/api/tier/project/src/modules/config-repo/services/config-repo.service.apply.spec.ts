import { Effect } from 'effect'
import { describe, expect, it, vi } from 'vitest'

import { ApiEnvironment } from '@deployer/shared/config/env/env.module'

import { ActivityStore } from '@/modules/activity/repositories/activity.repository'
import { ActivityRecorder } from '@/modules/activity/services/activity-recorder.service'

import { ConfigRepoStore } from '../repositories/config-revision.repository'

import { ConfigRepoGit } from './config-repo-git'
import { ConfigRepoService } from './config-repo.service'

const SHA = 'a'.repeat(40)
const ACME_ID = '11111111-1111-4111-8111-111111111111'
const BETA_ID = '22222222-2222-4222-8222-222222222222'
const REVISION_ID = '33333333-3333-4333-8333-333333333333'
const APPLIED_AT = new Date('2026-12-13T10:00:00.000Z')

// `config-repo-documents` uses Bun's YAML parser. The documents in this spec are
// JSON, which is valid YAML, so a JSON parser stands in when the vitest worker
// does not expose the Bun global (same shim as the publish spec).
const bunGlobal = globalThis as unknown as {
    Bun?: { YAML: { parse: (text: string) => unknown } }
}
bunGlobal.Bun ??= { YAML: { parse: (text: string) => JSON.parse(text) } }

const documentFor = (name: string) =>
    JSON.stringify({
        apiVersion: 'deployer/v1',
        kind: 'Project',
        ownerEmail: 'owner@example.com',
        manifest: {
            apiVersion: 'deployer/v1',
            kind: 'Project',
            project: { name },
        },
    })

const FILES: Record<string, string> = {
    'projects/acme/project.yaml': documentFor('acme'),
    'projects/beta/project.yaml': documentFor('beta'),
}

function fakeGit() {
    return {
        root: '/tmp/config',
        remoteUrl: null,
        branch: 'main',
        ensure: () => Effect.void,
        head: () => Effect.succeed(SHA),
        isDirty: () => Effect.succeed(false),
        commitInfo: (sha: string) =>
            Effect.succeed({
                sha,
                parents: [],
                authorName: 'Operator',
                authorEmail: 'op@example.com',
                authoredAt: '2026-12-13T09:00:00.000Z',
                subject: 'config',
                signatureStatus: 'N',
                signerFingerprint: '',
            }),
        listFiles: () => Effect.succeed(Object.keys(FILES)),
        readFile: (_sha: string, path: string) =>
            Effect.succeed(FILES[path] ?? ''),
        resolveCommit: () => Effect.succeed(SHA),
    }
}

/**
 * A store whose apply reports `acme` changed and `beta` lock-only (a `noop`
 * besides the manifest lock), exactly the shapes `applyProject` returns.
 */
function world() {
    const recorder = {
        record: vi.fn((): Effect.Effect<{ id: string }, unknown, unknown> =>
            Effect.succeed({ id: 'activity-1' })
        ),
    }
    const store = {
        snapshot: () =>
            Effect.succeed({
                projects: [],
                environments: [],
                services: [],
                groups: [],
            }),
        findUserByEmail: () => Effect.succeed({ id: 'owner-1' }),
        findRevision: vi.fn(
            (): Effect.Effect<
                {
                    id: string
                    commitSha: string | null
                    actualPlanHash: string | null
                    appliedAt: Date
                } | null,
                never,
                never
            > => Effect.succeed(null)
        ),
        applyProjects: vi.fn(() =>
            Effect.succeed({
                projects: [
                    {
                        project: 'acme',
                        projectId: ACME_ID,
                        applied: [
                            {
                                entity: 'project',
                                name: 'acme',
                                action: 'create',
                            },
                            {
                                entity: 'lock',
                                name: 'project',
                                action: 'create',
                            },
                        ],
                        skipped: [],
                    },
                    {
                        project: 'beta',
                        projectId: BETA_ID,
                        applied: [
                            {
                                entity: 'lock',
                                name: 'project',
                                action: 'update',
                            },
                        ],
                        skipped: [],
                    },
                ],
                revision: { id: REVISION_ID, appliedAt: APPLIED_AT },
            })
        ),
    }
    const git = fakeGit()
    const env = {
        get: (key: string) =>
            key === 'CONFIG_REPO_ALLOW_UNTRUSTED' ? true : '',
    }

    const provide = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
        effect.pipe(
            Effect.provideService(ConfigRepoGit, git as never),
            Effect.provideService(ConfigRepoStore, store as never),
            Effect.provideService(ApiEnvironment, env as never),
            Effect.provideService(ActivityRecorder, recorder as never),
            Effect.provideService(ActivityStore, {} as never)
        ) as Effect.Effect<A, E, never>

    const run = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
        Effect.runPromise(provide(effect))

    /** Plan against the same fakes, so the apply hash is the real one. */
    const planHash = async () => {
        const plan = await run(ConfigRepoService.live.plan())
        expect(plan.errors).toEqual([])
        return plan.planHash
    }

    return {
        git,
        store,
        recorder,
        run,
        planHash,
        service: ConfigRepoService.live,
    }
}

const actor = { userId: 'admin-1', role: 'admin' }

describe('ConfigRepoService.apply activity (D05 §(g))', () => {
    it('records config_applied once per actually-changed project, naming the applier', async () => {
        const w = world()
        const hash = await w.planHash()

        const result = await w.run(
            w.service.apply({ commit: SHA, planHash: hash, actor })
        )

        expect(result.applied).toBe(true)
        // `beta` was lock-only (noop): the feed must not claim it changed.
        expect(w.recorder.record).toHaveBeenCalledTimes(1)
        expect(w.recorder.record).toHaveBeenCalledWith({
            projectId: ACME_ID,
            actorId: 'admin-1',
            actorKind: 'user',
            kind: 'config_applied',
            resourceKind: 'project',
            resourceId: ACME_ID,
            href: `/projects/${ACME_ID}`,
            detail: `Config applied from commit ${SHA.slice(0, 12)}`,
            metadata: {
                commit: SHA,
                planHash: hash,
                revisionId: REVISION_ID,
            },
        })
    })

    it('records nothing when the same commit+plan was already applied', async () => {
        const w = world()
        const hash = await w.planHash()
        w.store.findRevision.mockReturnValue(
            Effect.succeed({
                id: REVISION_ID,
                commitSha: SHA,
                actualPlanHash: hash,
                appliedAt: APPLIED_AT,
            })
        )

        const result = await w.run(
            w.service.apply({ commit: SHA, planHash: hash, actor })
        )

        expect(result.applied).toBe(false)
        expect(w.store.applyProjects).not.toHaveBeenCalled()
        expect(w.recorder.record).not.toHaveBeenCalled()
    })

    it('still applies when recording config_applied fails', async () => {
        const w = world()
        const hash = await w.planHash()
        w.recorder.record.mockReturnValue(
            Effect.fail(new Error('feed unavailable'))
        )

        const result = await w.run(
            w.service.apply({ commit: SHA, planHash: hash, actor })
        )

        expect(result.applied).toBe(true)
        expect(result.revisionId).toBe(REVISION_ID)
        expect(w.recorder.record).toHaveBeenCalledTimes(1)
    })
})

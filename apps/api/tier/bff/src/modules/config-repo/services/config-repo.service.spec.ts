import { Effect } from 'effect'
import { describe, expect, it, vi } from 'vitest'

import { ProjectReadsPort } from '@/clients/service-clients.clients.port'

import { ConfigRepoService } from './config-repo.service'

function world(overrides: Record<string, unknown> = {}) {
    const repo = {
        connections: vi.fn(() => Effect.succeed({ connections: [] })),
        connect: vi.fn(() => Effect.succeed({ connection: {} })),
        disconnect: vi.fn(() =>
            Effect.succeed({
                disconnected: true,
                connectionId: '11111111-1111-4111-8111-111111111111',
            })
        ),
        status: vi.fn(() => Effect.succeed({ dirty: false })),
        drift: vi.fn(() => Effect.succeed({ drifted: false })),
        plan: vi.fn(() => Effect.succeed({ planHash: 'hash' })),
        apply: vi.fn(() => Effect.succeed({ applied: true })),
        rollback: vi.fn(() => Effect.succeed({ rolledBackTo: 'abc1234' })),
        history: vi.fn(() => Effect.succeed({ revisions: [] })),
        managed: vi.fn(() => Effect.succeed({ resources: [] })),
        sync: vi.fn(() => Effect.succeed({ updated: false })),
        publishPreview: vi.fn(() =>
            Effect.succeed({ previewHash: 'p', canPublish: true })
        ),
        publish: vi.fn(() => Effect.succeed({ pushed: true })),
        ...overrides,
    }
    const reads = { effect: { configRepo: repo } }
    const run = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
        Effect.runPromise(
            effect.pipe(
                Effect.provideService(ProjectReadsPort, reads as never)
            ) as Effect.Effect<A, E>
        )
    return { repo, run, service: new ConfigRepoService.live() }
}

describe('bff ConfigRepoService forwarding', () => {
    it('forwards status with the empty body and returns the project answer unchanged', async () => {
        const w = world({
            status: vi.fn(() =>
                Effect.succeed({
                    dirty: false,
                    remoteUrl: 'https://github.com/acme/config.git',
                    revisionCount: 2,
                })
            ),
        })
        const answer = await w.run(w.service.status())
        expect(w.repo.status).toHaveBeenCalledWith({})
        expect(answer).toEqual({
            dirty: false,
            remoteUrl: 'https://github.com/acme/config.git',
            revisionCount: 2,
        })
    })

    it('forwards exact connection, drift, apply, rollback, sync and publish inputs', async () => {
        const w = world()
        const connectInput = {
            name: 'platform',
            provider: 'github' as const,
            remoteUrl: 'https://github.com/acme/config.git',
            branch: 'main',
            accessToken: 'tok-write-only',
        }
        const applyInput = { commit: 'a'.repeat(40), planHash: 'plan-1' }
        const rollbackInput = { toCommit: 'b'.repeat(40), planHash: 'plan-2' }
        const files = [
            { path: 'projects/acme/project.yaml', content: 'kind: Project' },
        ]
        const publishInput = {
            files,
            mode: 'pull-request' as const,
            branch: 'config/publish-abc',
            message: 'Update config',
            previewHash: 'preview-1',
            baseCommit: 'a'.repeat(40),
        }

        await w.run(w.service.connections())
        await w.run(w.service.connect(connectInput))
        await w.run(
            w.service.disconnect({
                connectionId: '11111111-1111-4111-8111-111111111111',
            })
        )
        await w.run(w.service.drift({ commit: 'a'.repeat(40) }))
        await w.run(w.service.plan({}))
        await w.run(w.service.apply(applyInput))
        await w.run(w.service.rollback(rollbackInput))
        await w.run(w.service.history({ limit: 10 }))
        await w.run(w.service.managed({ project: 'acme' }))
        await w.run(w.service.sync({ branch: 'main' }))
        await w.run(
            w.service.publishPreview({
                files,
                mode: 'push',
                message: 'Update config',
            })
        )
        await w.run(w.service.publish(publishInput))

        expect(w.repo.connections).toHaveBeenCalledWith({})
        expect(w.repo.connect).toHaveBeenCalledWith(connectInput)
        expect(w.repo.disconnect).toHaveBeenCalledWith({
            connectionId: '11111111-1111-4111-8111-111111111111',
        })
        expect(w.repo.drift).toHaveBeenCalledWith({ commit: 'a'.repeat(40) })
        expect(w.repo.plan).toHaveBeenCalledWith({})
        expect(w.repo.apply).toHaveBeenCalledWith(applyInput)
        expect(w.repo.rollback).toHaveBeenCalledWith(rollbackInput)
        expect(w.repo.history).toHaveBeenCalledWith({ limit: 10 })
        expect(w.repo.managed).toHaveBeenCalledWith({ project: 'acme' })
        expect(w.repo.sync).toHaveBeenCalledWith({ branch: 'main' })
        expect(w.repo.publishPreview).toHaveBeenCalledWith({
            files,
            mode: 'push',
            message: 'Update config',
        })
        expect(w.repo.publish).toHaveBeenCalledWith(publishInput)
    })

    it('propagates typed project errors untouched instead of faking clean drift or success', async () => {
        const conflict = {
            _tag: 'ConfigRepoConflict',
            code: 'CONFLICT',
            reason: 'the plan changed; re-plan',
        }
        const unavailable = {
            _tag: 'ConfigRepoUnavailable',
            code: 'BAD_GATEWAY',
            reason: 'GitHub repository could not be reached',
        }
        const w = world({
            drift: vi.fn(() => Effect.fail(conflict)),
            apply: vi.fn(() => Effect.fail(conflict)),
            connect: vi.fn(() => Effect.fail(unavailable)),
            disconnect: vi.fn(() =>
                Effect.fail({ _tag: 'ConfigRepoConnectionNotFound' })
            ),
        })

        await expect(w.run(w.service.drift({}))).rejects.toBe(conflict)
        await expect(
            w.run(w.service.apply({ commit: 'a'.repeat(40), planHash: 'p' }))
        ).rejects.toBe(conflict)
        await expect(
            w.run(
                w.service.connect({
                    name: 'platform',
                    remoteUrl: 'https://github.com/acme/config.git',
                })
            )
        ).rejects.toBe(unavailable)
        await expect(
            w.run(
                w.service.disconnect({
                    connectionId: '11111111-1111-4111-8111-111111111111',
                })
            )
        ).rejects.toMatchObject({ _tag: 'ConfigRepoConnectionNotFound' })
    })
})

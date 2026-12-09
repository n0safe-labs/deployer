import { Effect } from 'effect'
import { describe, expect, it, vi } from 'vitest'

import { ConfigRepoGit } from './config-repo-git'
import { ConfigRepoService } from './config-repo.service'

// `config-repo-documents` uses Bun's YAML parser. The documents in this spec are
// JSON, which is valid YAML, so a JSON parser stands in when the vitest worker
// does not expose the Bun global.
const bunGlobal = globalThis as unknown as {
    Bun?: { YAML: { parse: (text: string) => unknown } }
}
bunGlobal.Bun ??= { YAML: { parse: (text: string) => JSON.parse(text) } }

const PROJECT_DOCUMENT = JSON.stringify({
    apiVersion: 'deployer/v1',
    kind: 'Project',
    ownerEmail: 'owner@example.com',
    manifest: {
        apiVersion: 'deployer/v1',
        kind: 'Project',
        project: { name: 'acme' },
    },
})

function fakeGit(over: Partial<Record<string, unknown>> = {}) {
    return {
        root: '/tmp/config',
        remoteUrl: 'https://github.com/acme/config.git',
        branch: 'main',
        ensure: () => Effect.void,
        head: () => Effect.succeed('a'.repeat(40)),
        isDirty: () => Effect.succeed(false),
        currentBranch: () => Effect.succeed('main'),
        writeAndCommit: vi.fn(() => Effect.succeed('b'.repeat(40))),
        push: vi.fn(() => Effect.void),
        createBranch: vi.fn(() => Effect.void),
        switchBranch: vi.fn(() => Effect.void),
        ...over,
    }
}

const files = [
    {
        path: 'projects/acme/project.yaml',
        content: PROJECT_DOCUMENT,
    },
]

function preview(
    git: ReturnType<typeof fakeGit>,
    input: Partial<{
        files: typeof files
        mode: 'push' | 'pull-request'
        branch: string
    }> = {}
) {
    return Effect.runPromise(
        ConfigRepoService.live
            .publishPreview({
                files: input.files ?? files,
                mode: input.mode ?? 'push',
                ...(input.branch === undefined ? {} : { branch: input.branch }),
            })
            .pipe(Effect.provideService(ConfigRepoGit, git as never))
    )
}

describe('ConfigRepoService.publishPreview', () => {
    it('hashes the path and content of the approved files', async () => {
        const result = await preview(fakeGit())
        expect(result.previewHash).toMatch(/^[0-9a-f]{64}$/)
        expect(result.canPublish).toBe(true)
        expect(result.blockers).toEqual([])
        expect(result.branch).toBe('main')
        expect(result.baseCommit).toBe('a'.repeat(40))
    })

    it('blocks a dirty tree, a missing remote and an invalid document', async () => {
        const dirty = await preview(
            fakeGit({ isDirty: () => Effect.succeed(true) })
        )
        expect(dirty.canPublish).toBe(false)
        expect(dirty.blockers.join(' ')).toContain('uncommitted changes')

        const noRemote = await preview(fakeGit({ remoteUrl: null }), { files })
        expect(noRemote.blockers.join(' ')).toContain('no remote URL')

        const invalid = await preview(fakeGit(), {
            files: [{ path: 'projects/acme/project.yaml', content: 'nope' }],
        })
        expect(invalid.canPublish).toBe(false)
        expect(invalid.blockers.length).toBeGreaterThan(0)
    })

    it('derives a distinct pull-request branch from the hash', async () => {
        const result = await preview(fakeGit(), { mode: 'pull-request' })
        expect(result.branch).toMatch(/^config\/publish-[0-9a-f]{12}$/)
        expect(result.branch).not.toBe('main')
    })
})

describe('ConfigRepoService.publish', () => {
    it('refuses a file set the caller did not preview', async () => {
        const git = fakeGit()
        const outcome = await Effect.runPromise(
            Effect.exit(
                ConfigRepoService.live
                    .publish(
                        {
                            files,
                            mode: 'push',
                            message: 'update',
                            previewHash: 'not-the-preview',
                        },
                        { userId: 'user-1', role: 'admin' }
                    )
                    .pipe(Effect.provideService(ConfigRepoGit, git as never))
            )
        )
        expect(outcome._tag).toBe('Failure')
        expect(git.writeAndCommit).not.toHaveBeenCalled()
    })

    it('commits and pushes the approved files', async () => {
        const git = fakeGit()
        const approved = await preview(git)
        const result = await Effect.runPromise(
            ConfigRepoService.live
                .publish(
                    {
                        files,
                        mode: 'push',
                        message: 'update',
                        previewHash: approved.previewHash,
                        baseCommit: approved.baseCommit,
                    },
                    { userId: 'user-1', role: 'admin' }
                )
                .pipe(Effect.provideService(ConfigRepoGit, git as never))
        )
        expect(git.writeAndCommit).toHaveBeenCalledOnce()
        expect(git.push).toHaveBeenCalledWith('main')
        expect(result.pushed).toBe(true)
        expect(result.commit).toBe('b'.repeat(40))
    })
})

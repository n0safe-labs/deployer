import { Effect } from 'effect'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { ConfigRepoGit } from './config-repo-git'
import { ConfigRepoService } from './config-repo.service'

const PROVIDER_TOKEN_ENV = [
    'CONFIG_REPO_PROVIDER_TOKEN',
    'GITHUB_TOKEN',
    'GITLAB_TOKEN',
    'GITEA_TOKEN',
    'BITBUCKET_TOKEN',
] as const

afterEach(() => {
    vi.unstubAllEnvs()
    vi.unstubAllGlobals()
})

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
        listFiles: () => Effect.succeed([] as string[]),
        readFile: () => Effect.succeed(''),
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

    it('reports added, modified and unchanged files against the base commit', async () => {
        const path = files[0]!.path
        const unchanged = await preview(
            fakeGit({
                listFiles: () => Effect.succeed([path]),
                readFile: () => Effect.succeed(files[0]!.content),
            })
        )
        expect(unchanged.fileDiff).toEqual([{ path, status: 'unchanged' }])

        const modified = await preview(
            fakeGit({
                listFiles: () => Effect.succeed([path]),
                readFile: () => Effect.succeed('old content'),
            })
        )
        expect(modified.fileDiff).toEqual([{ path, status: 'modified' }])

        const added = await preview(fakeGit())
        expect(added.fileDiff).toEqual([{ path, status: 'added' }])

        const empty = await preview(
            fakeGit({ head: () => Effect.succeed(null) })
        )
        expect(empty.baseCommit).toBeNull()
        expect(empty.fileDiff).toEqual([{ path, status: 'added' }])
    })

    it('keeps the preview hash stable for the same files and moves it with content or mode', async () => {
        const first = await preview(fakeGit())
        const second = await preview(fakeGit())
        expect(first.previewHash).toBe(second.previewHash)
        expect(first.fileDiff).toEqual(second.fileDiff)

        const changed = await preview(fakeGit(), {
            files: [{ ...files[0]!, content: `${files[0]!.content} ` }],
        })
        expect(changed.previewHash).not.toBe(first.previewHash)

        const pullRequest = await preview(fakeGit(), {
            mode: 'pull-request',
        })
        expect(pullRequest.previewHash).not.toBe(first.previewHash)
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
        expect(result.pullRequestUrl).toBeNull()
        expect(result.pullRequestCreated).toBe(false)
    })

    it('creates a real pull request when a provider token exists', async () => {
        vi.stubEnv('CONFIG_REPO_PROVIDER_TOKEN', 'tok-secret')
        const fetchMock = vi.fn(
            (_url: string, _init?: { body?: string; method?: string }) =>
                Promise.resolve(
                    new Response(
                        JSON.stringify({
                            html_url: 'https://github.com/acme/config/pull/7',
                            number: 7,
                        }),
                        { status: 201 }
                    )
                )
        )
        vi.stubGlobal('fetch', fetchMock)

        const git = fakeGit()
        const approved = await preview(git, { mode: 'pull-request' })
        const result = await Effect.runPromise(
            ConfigRepoService.live
                .publish(
                    {
                        files,
                        mode: 'pull-request',
                        message: 'Update config\n\nmore detail',
                        previewHash: approved.previewHash,
                        baseCommit: approved.baseCommit,
                    },
                    { userId: 'user-1', role: 'admin' }
                )
                .pipe(Effect.provideService(ConfigRepoGit, git as never))
        )

        expect(result.pullRequestCreated).toBe(true)
        expect(result.pullRequestUrl).toBe(
            'https://github.com/acme/config/pull/7'
        )
        expect(result.compareUrl).toContain('/compare/main...')
        expect(fetchMock).toHaveBeenCalledOnce()
        const [url, init] = fetchMock.mock.calls[0]!
        expect(url).toBe('https://api.github.com/repos/acme/config/pulls')
        expect(init).toMatchObject({ method: 'POST' })
        expect(JSON.parse(String(init?.body))).toMatchObject({
            title: 'Update config',
            head: approved.branch,
            base: 'main',
        })
    })

    it('returns the compare URL when no provider token exists', async () => {
        for (const name of PROVIDER_TOKEN_ENV) vi.stubEnv(name, '')
        const fetchMock = vi.fn()
        vi.stubGlobal('fetch', fetchMock)

        const git = fakeGit()
        const approved = await preview(git, { mode: 'pull-request' })
        const result = await Effect.runPromise(
            ConfigRepoService.live
                .publish(
                    {
                        files,
                        mode: 'pull-request',
                        message: 'Update config',
                        previewHash: approved.previewHash,
                        baseCommit: approved.baseCommit,
                    },
                    { userId: 'user-1', role: 'admin' }
                )
                .pipe(Effect.provideService(ConfigRepoGit, git as never))
        )

        expect(result.pullRequestCreated).toBe(false)
        expect(result.pullRequestUrl).toBe(result.compareUrl)
        expect(result.pullRequestUrl).toContain('/compare/main...')
        expect(fetchMock).not.toHaveBeenCalled()
    })

    it('fails typed instead of falling back when the provider refuses the request', async () => {
        vi.stubEnv('CONFIG_REPO_PROVIDER_TOKEN', 'tok-secret')
        vi.stubGlobal(
            'fetch',
            vi.fn(() =>
                Promise.resolve(
                    new Response(
                        JSON.stringify({ message: 'no pull requests here' }),
                        { status: 500 }
                    )
                )
            )
        )

        const git = fakeGit()
        const approved = await preview(git, { mode: 'pull-request' })
        const error = await Effect.runPromise(
            Effect.flip(
                ConfigRepoService.live
                    .publish(
                        {
                            files,
                            mode: 'pull-request',
                            message: 'Update config',
                            previewHash: approved.previewHash,
                            baseCommit: approved.baseCommit,
                        },
                        { userId: 'user-1', role: 'admin' }
                    )
                    .pipe(Effect.provideService(ConfigRepoGit, git as never))
            )
        )

        expect(error._tag).toBe('ConfigRepoUnavailable')
        expect((error as { reason: string }).reason).toContain(
            'no pull requests here'
        )
        expect((error as { reason: string }).reason).not.toContain('tok-secret')
    })
})

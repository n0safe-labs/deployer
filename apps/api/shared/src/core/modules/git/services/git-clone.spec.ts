import { execFileSync } from 'node:child_process'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { Effect, Logger } from 'effect'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

/**
 * DEPLOY-028 / DEPLOY-029 against a real local fixture repository: a token clone that must not leak
 * the token, a non-tip commit, a `refs/pull/N/head` ref, and default-branch detection.
 *
 * The URL trust boundary (`repositoryUrlProblem`) is covered by `git-input.spec.ts`; here it is
 * bypassed so the clone strategy can run against `file://` fixtures instead of the network.
 */
vi.mock('./git-input/git-input', async (importOriginal) => {
    const actual =
        await importOriginal<typeof import('./git-input/git-input')>()
    return { ...actual, repositoryUrlProblem: () => undefined }
})

const { GitService } = await import('./git.service')

type GitServiceType = InstanceType<typeof GitService.live>

const git = (cwd: string, ...args: string[]): string =>
    execFileSync('git', args, {
        cwd,
        encoding: 'utf8',
        env: {
            ...process.env,
            GIT_AUTHOR_NAME: 'fixture',
            GIT_AUTHOR_EMAIL: 'fixture@example.test',
            GIT_COMMITTER_NAME: 'fixture',
            GIT_COMMITTER_EMAIL: 'fixture@example.test',
        },
    })

describe('GitService.cloneRepository (local fixture)', () => {
    let root: string
    let workspace: string
    let origin: string
    let service: GitServiceType
    let olderSha: string
    let tipSha: string

    beforeEach(() => {
        root = mkdtempSync(join(tmpdir(), 'git-clone-'))
        workspace = join(root, 'workspace')
        service = new GitService.live(workspace)

        const work = join(root, 'work')
        git(root, 'init', '-b', 'main', work)
        writeFileSync(join(work, 'app.txt'), 'first')
        git(work, 'add', 'app.txt')
        git(work, 'commit', '-m', 'first')
        olderSha = git(work, 'rev-parse', 'HEAD').trim()
        writeFileSync(join(work, 'app.txt'), 'second')
        git(work, 'commit', '-am', 'second')
        tipSha = git(work, 'rev-parse', 'HEAD').trim()

        origin = join(root, 'origin.git')
        git(root, 'clone', '--bare', work, origin)
        // A server that allows fetching a non-tip sha by id (what `git fetch origin <sha>` needs).
        git(
            root,
            '--git-dir',
            origin,
            'config',
            'uploadpack.allowReachableSHA1InWant',
            'true'
        )
        // A PR head is a ref, not a branch: `clone --branch` cannot name it.
        git(
            root,
            '--git-dir',
            origin,
            'update-ref',
            'refs/pull/7/head',
            olderSha
        )
    })

    afterEach(() => {
        rmSync(root, { recursive: true, force: true })
    })

    const url = (): string => `file://${origin}`

    it('clones a commit that is older than the tip', async () => {
        const path = await Effect.runPromise(
            service.cloneRepository({
                url: url(),
                commit: olderSha,
                deploymentId: 'd1',
            })
        )
        expect(await Bun.file(join(path, 'app.txt')).text()).toBe('first')
        const commit = await Effect.runPromise(service.getCommitInfo(path))
        expect(commit.sha).toBe(olderSha)
    })

    it('clones a PR head by ref', async () => {
        const path = await Effect.runPromise(
            service.cloneRepository({
                url: url(),
                branch: 'refs/pull/7/head',
                deploymentId: 'd2',
            })
        )
        expect(await Bun.file(join(path, 'app.txt')).text()).toBe('first')
    })

    it('detects the default branch when no ref is named', async () => {
        expect(
            await Effect.runPromise(service.resolveDefaultBranch(url()))
        ).toBe('main')

        const path = await Effect.runPromise(
            service.cloneRepository({ url: url(), deploymentId: 'd3' })
        )
        expect(await Bun.file(join(path, 'app.txt')).text()).toBe('second')
        const commit = await Effect.runPromise(service.getCommitInfo(path))
        expect(commit.sha).toBe(tipSha)
    })

    it('never writes the token into a log line', async () => {
        const token = 'ghs_fixtureinstallationtoken'
        const lines: string[] = []
        const capture = Logger.layer([
            Logger.make(({ message }) => {
                lines.push(String(message))
            }),
        ])

        await Effect.runPromise(
            service
                .cloneRepository({
                    url: url(),
                    commit: olderSha,
                    deploymentId: 'd4',
                    credential: { kind: 'token', token },
                })
                .pipe(Effect.provide(capture))
        )
        expect(lines.join('\n')).toContain('Cloning repository')
        expect(lines.join('\n')).not.toContain(token)

        await Effect.runPromise(
            Effect.flip(
                service
                    .cloneRepository({
                        url: url(),
                        commit: 'does-not-exist',
                        deploymentId: 'd5',
                        credential: { kind: 'token', token },
                    })
                    .pipe(Effect.provide(capture))
            )
        )
        expect(lines.join('\n')).toContain('Failed to clone repository')
        expect(lines.join('\n')).not.toContain(token)
    })
})

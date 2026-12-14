import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { Effect } from 'effect'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { BadRequestError } from '@n0safe-labs/errors'

import { GitInputInvalid } from '../../errors'

import { assertGitRef, assertRepositoryUrl } from './git-input'

import type { GitServiceShape } from '../git.service'

const { raw, env, simpleGit } = vi.hoisted(() => {
    const raw = vi.fn((_args: string[]) => Promise.resolve(''))
    const env = vi.fn()
    const simpleGit = vi.fn(() => {
        const session: {
            raw: typeof raw
            env: (value: unknown) => unknown
        } = { raw, env: () => session }
        session.env = (value: unknown) => {
            env(value)
            return session
        }
        return session
    })
    return { raw, env, simpleGit }
})

vi.mock('simple-git', () => ({ simpleGit }))

const { GitService } = await import('../git.service')

/**
 * DEPLOY-028/030: branch/commit and repository URL reach a `git` argv. A value starting with `-`
 * becomes an OPTION (`--upload-pack=<program>` runs it), so both are rejected at the module
 * boundary; the credential travels in the child environment (never an argument) and a commit or
 * `refs/pull/N/head` is FETCHED rather than handed to `clone --branch` (DEPLOY-029).
 */
describe('git input validation', () => {
    let root: string
    let service: GitServiceShape

    beforeEach(() => {
        vi.clearAllMocks()
        root = mkdtempSync(join(tmpdir(), 'git-input-'))
        service = new GitService.live(join(root, 'workspace'))
    })

    afterEach(() => {
        vi.unstubAllEnvs()
        rmSync(root, { recursive: true, force: true })
    })

    const rejection = (run: () => unknown): BadRequestError => {
        try {
            run()
        } catch (error) {
            expect(error).toBeInstanceOf(BadRequestError)
            expect((error as BadRequestError).code).toBe('BAD_REQUEST')
            return error as BadRequestError
        }
        throw new Error('expected a rejection')
    }

    it.each([
        ['--upload-pack=evil', 'option injection'],
        ['-c core.sshCommand=evil', 'option injection with a config override'],
        ['HEAD; rm -rf /', 'shell metacharacters'],
        ['feature/../../etc', 'path traversal'],
        ['feature/x.lock', 'reserved .lock suffix'],
        ['feature/x/', 'trailing slash'],
    ])('rejects the ref %j (%s)', (ref) => {
        const error = rejection(() => assertGitRef(ref, 'branch'))
        expect(error.message).toContain('branch')
        expect(error.context).toEqual({ field: 'branch' })
    })

    it.each([
        'feature/x',
        'v1.2.3',
        'release-1.0',
        'main',
        'f8fa83f',
        'abc1234def',
    ])('accepts the ref %j', (ref) => {
        expect(assertGitRef(ref, 'branch')).toBe(ref)
    })

    it.each([
        ['http://github.com/org/repo.git', 'plaintext scheme'],
        ['https://github.com/org/repo.git ', 'trailing whitespace'],
        ['https://github.com/ org/repo.git', 'embedded whitespace'],
        ['-https://github.com/org/repo.git', 'leading dash'],
        ['ext::sh -c touch% /tmp/pwned', 'transport helper'],
        ['file:///etc/passwd', 'local file'],
    ])('rejects the repository URL %j (%s)', (url) => {
        const error = rejection(() => assertRepositoryUrl(url))
        expect(error.message).toContain('repository URL')
        // The URL is never echoed: a remote may legitimately carry credentials.
        expect(error.message).not.toContain(url.trim())
    })

    it.each([
        'https://github.com/org/repo.git',
        'https://gitlab.example.com:8443/group/sub/repo',
        'git@github.com:org/repo.git',
        'ssh://git@github.com:22/org/repo.git',
    ])('accepts the repository URL %j', (url) => {
        expect(assertRepositoryUrl(url)).toBe(url)
    })

    it('rejects before spawning git and fetches the named commit instead of a branch tip', async () => {
        await Effect.runPromise(
            service.cloneRepository({
                url: 'https://github.com/org/repo.git',
                branch: 'feature/x',
                commit: 'v1.2.3',
                deploymentId: 'd1',
            })
        )
        const argv = raw.mock.calls.map((call) => call[0])
        expect(argv[0]).toEqual(['init'])
        expect(argv[1]).toEqual([
            'remote',
            'add',
            'origin',
            'https://github.com/org/repo.git',
        ])
        // DEPLOY-029: `clone --branch` cannot reach a commit; the sha is the ref that is fetched.
        expect(argv[2]).toEqual(['fetch', '--depth', '1', 'origin', 'v1.2.3'])
        expect(argv[3]).toEqual(['checkout', '--detach', 'FETCH_HEAD'])
        expect(argv.join(' ')).not.toContain('--branch')

        raw.mockClear()
        await expect(
            Effect.runPromise(
                Effect.flip(
                    service.cloneRepository({
                        url: 'https://github.com/org/repo.git',
                        branch: '--upload-pack=evil',
                        deploymentId: 'd2',
                    })
                )
            )
        ).resolves.toBeInstanceOf(GitInputInvalid)
        expect(raw).not.toHaveBeenCalled()
    })

    it('fetches a PR head as a ref, and detects the default branch when no ref is named', async () => {
        await Effect.runPromise(
            service.cloneRepository({
                url: 'https://github.com/org/repo.git',
                branch: 'refs/pull/42/head',
                deploymentId: 'd3',
            })
        )
        // A PR ref is a fetchable ref, not a `--branch` name.
        expect(raw.mock.calls.map((call) => call[0])).toEqual([
            ['init'],
            ['remote', 'add', 'origin', 'https://github.com/org/repo.git'],
            ['fetch', '--depth', '1', 'origin', 'refs/pull/42/head'],
            ['checkout', '--detach', 'FETCH_HEAD'],
        ])

        raw.mockClear()
        raw.mockResolvedValue('ref: refs/heads/trunk\tHEAD\nabc123\tHEAD\n')
        await Effect.runPromise(
            service.cloneRepository({
                url: 'https://github.com/org/repo.git',
                deploymentId: 'd4',
            })
        )
        expect(raw.mock.calls[0]?.[0]).toEqual([
            'ls-remote',
            '--symref',
            '--',
            'https://github.com/org/repo.git',
        ])
        expect(raw.mock.calls[3]?.[0]).toEqual([
            'fetch',
            '--depth',
            '1',
            'origin',
            'trunk',
        ])
    })

    it('passes the credential in the environment, never in the argv or the URL', async () => {
        const token = 'ghs_supersecretinstallationtoken'
        await Effect.runPromise(
            service.cloneRepository({
                url: 'https://github.com/org/repo.git',
                branch: 'main',
                deploymentId: 'd5',
                credential: { kind: 'token', token },
            })
        )
        const argv = raw.mock.calls.map((call) => call[0].join(' ')).join(' ')
        expect(argv).not.toContain(token)
        expect(argv).not.toContain('http.extraHeader')

        expect(env).toHaveBeenCalledWith(
            expect.objectContaining({
                GIT_CONFIG_COUNT: '1',
                GIT_CONFIG_KEY_0: 'http.extraHeader',
                GIT_CONFIG_VALUE_0: expect.stringContaining(
                    'AUTHORIZATION: basic '
                ),
            })
        )
        expect(JSON.stringify(env.mock.calls)).not.toContain(token)
    })

    it('reports an unsupported URL as "not reachable" from validateRepository', async () => {
        await expect(
            Effect.runPromise(
                service.validateRepository('http://github.com/org/repo.git')
            )
        ).resolves.toBe(false)
        expect(raw).not.toHaveBeenCalled()

        await expect(
            Effect.runPromise(
                service.validateRepository('https://github.com/org/repo.git')
            )
        ).resolves.toBe(true)
        expect(raw.mock.calls[0]).toEqual([
            ['ls-remote', '--', 'https://github.com/org/repo.git'],
        ])
    })
})

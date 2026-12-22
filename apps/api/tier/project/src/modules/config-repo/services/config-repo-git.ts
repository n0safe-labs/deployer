import { execFile } from 'node:child_process'
import { mkdir, stat, writeFile } from 'node:fs/promises'
import { dirname } from 'node:path'
import { promisify } from 'node:util'

import { Context, Effect } from 'effect'

import { fromAbortable } from '@n0safe-labs/effect-core'

import {
    redactConfigRepoRemoteUrl,
    redactSecretText,
} from '../domain/config-repo-connection'
import {
    ConfigRepoConflict,
    ConfigRepoInvalid,
    ConfigRepoUnavailable,
} from '../domain/config-repo.errors'

const run = promisify(execFile)

const GIT_ENV = {
    ...process.env,
    // A config repository is read by a server: never block on a credential prompt.
    GIT_TERMINAL_PROMPT: '0',
    // Keep the volume's git output deterministic and free of colour codes.
    GIT_CONFIG_NOSYSTEM: '1',
}

export type ConfigRepoCommitInfo = {
    sha: string
    parents: string[]
    authorName: string
    authorEmail: string
    authoredAt: string
    subject: string
    /** `%G?` from git: `G` good, `N` none, anything else a failed/unknown signature. */
    signatureStatus: string
    /** `%GK`: the signing key fingerprint (empty when unsigned). */
    signerFingerprint: string
}

/**
 * The local git repository on its volume.
 *
 * Deliberately the `git` binary, not a library: the volume is the source of
 * truth for signatures (`git verify-commit`, `%G?`), and a JS git library would
 * need its own crypto/trust store. Nothing here writes to git except `ensure`
 * (init/clone) and `fetchFastForward` — `apply` never commits.
 */
export type ConfigRepoGitShape = {
    readonly root: string
    readonly remoteUrl: string | null
    readonly branch: string
    /** Write-only connection token, absent on env fallback / legacy fakes. */
    readonly accessToken?: string | null
    readonly provider?: string | null
    readonly connectionId?: string | null
    /** Create or clone the repository. Idempotent. */
    readonly ensure: () => Effect.Effect<void, ConfigRepoUnavailable>
    /** Current HEAD, or null for a repository with no commits. */
    readonly head: () => Effect.Effect<string | null, ConfigRepoUnavailable>
    readonly resolveCommit: (
        ref: string
    ) => Effect.Effect<string, ConfigRepoInvalid | ConfigRepoUnavailable>
    readonly hasCommit: (
        sha: string
    ) => Effect.Effect<boolean, ConfigRepoUnavailable>
    readonly commitInfo: (
        sha: string
    ) => Effect.Effect<
        ConfigRepoCommitInfo,
        ConfigRepoInvalid | ConfigRepoUnavailable
    >
    /** Every file in the commit, repository-relative. */
    readonly listFiles: (
        sha: string
    ) => Effect.Effect<string[], ConfigRepoUnavailable>
    readonly readFile: (
        sha: string,
        path: string
    ) => Effect.Effect<string, ConfigRepoUnavailable>
    /** Uncommitted or untracked changes in the working tree. */
    readonly isDirty: () => Effect.Effect<boolean, ConfigRepoUnavailable>
    readonly isAncestor: (
        ancestor: string,
        descendant: string
    ) => Effect.Effect<boolean, ConfigRepoUnavailable>
    /** Fetch the branch; returns the commit it points at WITHOUT moving HEAD. */
    readonly fetch: (
        branch: string
    ) => Effect.Effect<
        { from: string | null; incoming: string | null },
        ConfigRepoUnavailable
    >
    /** Move HEAD to `sha` only when it is a fast-forward. */
    readonly mergeFastForward: (
        sha: string
    ) => Effect.Effect<void, ConfigRepoConflict | ConfigRepoUnavailable>
    /**
     * The explicit WRITE path: write these files, stage everything, and commit.
     * `apply` never calls it; only `publish` does, after the caller approved a
     * preview hash. Answers the new commit sha.
     */
    readonly writeAndCommit: (
        files: readonly { readonly path: string; readonly content: string }[],
        message: string
    ) => Effect.Effect<string, ConfigRepoInvalid | ConfigRepoUnavailable>
    /** The branch HEAD is on, or the configured branch on a detached HEAD. */
    readonly currentBranch: () => Effect.Effect<string, ConfigRepoUnavailable>
    /** Create and switch to a new branch; fails when it already exists. */
    readonly createBranch: (
        branch: string
    ) => Effect.Effect<void, ConfigRepoConflict | ConfigRepoUnavailable>
    /** Push HEAD to `refs/heads/<branch>` on `origin`. */
    readonly push: (
        branch: string
    ) => Effect.Effect<void, ConfigRepoConflict | ConfigRepoUnavailable>
    /** Switch back to an existing local branch. */
    readonly switchBranch: (
        branch: string
    ) => Effect.Effect<void, ConfigRepoUnavailable>
}

export class ConfigRepoGit extends Context.Service<
    ConfigRepoGit,
    ConfigRepoGitShape
>()('project/ConfigRepoGit') {
    static readonly live = class ConfigRepoGitImpl implements ConfigRepoGitShape {
        constructor(
            readonly root: string,
            readonly remoteUrl: string | null,
            readonly branch = 'main',
            readonly accessToken: string | null = null,
            readonly provider: string | null = null,
            readonly connectionId: string | null = null
        ) {}

        /** Strip credentials/token from any git diagnostic before it reaches a caller or log. */
        private redact(message: string): string {
            const safeRemote = redactConfigRepoRemoteUrl(this.remoteUrl)
            let out = message
            if (this.remoteUrl !== null && safeRemote !== null) {
                out = out.split(this.remoteUrl).join(safeRemote)
            }
            out = redactSecretText(out, this.accessToken)
            return out.replace(/(https?:\/\/)[^\s/@'"]+@/gi, '$1')
        }

        private unavailable(reason: string): ConfigRepoUnavailable {
            return new ConfigRepoUnavailable({ reason: this.redact(reason) })
        }

        private git(args: readonly string[]) {
            return Effect.tryPromise({
                try: async (signal) => {
                    signal.throwIfAborted()
                    const { stdout } = await run('git', [...args], {
                        cwd: this.root,
                        env: GIT_ENV,
                        maxBuffer: 16 * 1024 * 1024,
                    })
                    return stdout
                },
                catch: (error) =>
                    this.unavailable(
                        `git ${args.join(' ')} failed: ${
                            error instanceof Error
                                ? error.message
                                : String(error)
                        }`
                    ),
            })
        }

        /** A command whose non-zero exit is a normal answer (`rev-parse` on an empty repo). */
        private gitOrNull(args: readonly string[]) {
            return Effect.tryPromise({
                try: async (signal) => {
                    signal.throwIfAborted()
                    try {
                        const { stdout } = await run('git', [...args], {
                            cwd: this.root,
                            env: GIT_ENV,
                        })
                        return stdout.trim()
                    } catch {
                        return null
                    }
                },
                catch: (error) =>
                    this.unavailable(
                        error instanceof Error ? error.message : String(error)
                    ),
            })
        }

        ensure(): Effect.Effect<void, ConfigRepoUnavailable> {
            return Effect.gen({ self: this }, function* () {
                yield* Effect.tryPromise({
                    try: async (signal) => {
                        signal.throwIfAborted()
                        const result = await mkdir(this.root, {
                            recursive: true,
                        })
                        signal.throwIfAborted()
                        return result
                    },
                    catch: (error) =>
                        new ConfigRepoUnavailable({
                            reason: `cannot create ${this.root}: ${
                                error instanceof Error
                                    ? error.message
                                    : String(error)
                            }`,
                        }),
                })
                if (yield* this.hasGitDir()) return
                const remoteUrl = this.remoteUrl
                if (remoteUrl !== null) {
                    yield* fromAbortable(
                        (signal) =>
                            run(
                                'git',
                                [
                                    'clone',
                                    '--branch',
                                    this.branch,
                                    remoteUrl,
                                    this.root,
                                ],
                                { env: GIT_ENV, signal }
                            ),
                        (error) =>
                            new ConfigRepoUnavailable({
                                reason: this.redact(
                                    `git clone ${redactConfigRepoRemoteUrl(remoteUrl) ?? remoteUrl} failed: ${
                                        error instanceof Error
                                            ? error.message
                                            : String(error)
                                    }`
                                ),
                            })
                    )
                    return
                }
                yield* this.git(['init', '-b', this.branch, this.root])
            })
        }

        private hasGitDir(): Effect.Effect<boolean, ConfigRepoUnavailable> {
            return Effect.tryPromise({
                try: async (signal) => {
                    signal.throwIfAborted()
                    try {
                        await stat(`${this.root}/.git`)
                        return true
                    } catch {
                        return false
                    }
                },
                catch: (error) =>
                    new ConfigRepoUnavailable({
                        reason:
                            error instanceof Error
                                ? error.message
                                : String(error),
                    }),
            })
        }

        head(): Effect.Effect<string | null, ConfigRepoUnavailable> {
            return Effect.map(
                this.gitOrNull(['rev-parse', '--verify', '-q', 'HEAD']),
                (sha) => (sha === null || sha === '' ? null : sha)
            )
        }

        resolveCommit(
            ref: string
        ): Effect.Effect<string, ConfigRepoInvalid | ConfigRepoUnavailable> {
            return Effect.gen({ self: this }, function* () {
                const sha = yield* this.gitOrNull([
                    'rev-parse',
                    '--verify',
                    '-q',
                    `${ref}^{commit}`,
                ])
                if (sha === null || sha === '') {
                    return yield* Effect.fail(
                        new ConfigRepoInvalid({
                            reason: `"${ref}" is not a commit in the config repository`,
                        })
                    )
                }
                return sha
            })
        }

        hasCommit(sha: string): Effect.Effect<boolean, ConfigRepoUnavailable> {
            return Effect.map(
                this.gitOrNull(['cat-file', '-e', `${sha}^{commit}`]),
                (value) => value !== null
            )
        }

        commitInfo(
            sha: string
        ): Effect.Effect<
            ConfigRepoCommitInfo,
            ConfigRepoInvalid | ConfigRepoUnavailable
        > {
            return Effect.gen({ self: this }, function* () {
                const raw = yield* this.gitOrNull([
                    'show',
                    '-s',
                    '--format=%H%x00%P%x00%an%x00%ae%x00%aI%x00%s%x00%G?%x00%GK',
                    sha,
                ])
                if (raw === null || raw === '') {
                    return yield* Effect.fail(
                        new ConfigRepoInvalid({
                            reason: `commit "${sha}" is not readable`,
                        })
                    )
                }
                const [
                    resolved,
                    parents,
                    authorName,
                    authorEmail,
                    authoredAt,
                    subject,
                    signatureStatus,
                    signerFingerprint,
                ] = raw.split('\u0000')
                return {
                    sha: resolved ?? sha,
                    parents: (parents ?? '').split(' ').filter(Boolean),
                    authorName: authorName ?? '',
                    authorEmail: authorEmail ?? '',
                    authoredAt: authoredAt ?? '',
                    subject: subject ?? '',
                    signatureStatus: signatureStatus ?? 'N',
                    signerFingerprint: signerFingerprint ?? '',
                }
            })
        }

        listFiles(sha: string): Effect.Effect<string[], ConfigRepoUnavailable> {
            return Effect.map(
                this.git(['ls-tree', '-r', '--name-only', sha]),
                (stdout) => stdout.split('\n').filter(Boolean)
            )
        }

        readFile(
            sha: string,
            path: string
        ): Effect.Effect<string, ConfigRepoUnavailable> {
            return this.git(['show', `${sha}:${path}`])
        }

        isDirty(): Effect.Effect<boolean, ConfigRepoUnavailable> {
            return Effect.map(
                this.git(['status', '--porcelain']),
                (stdout) => stdout.trim() !== ''
            )
        }

        isAncestor(
            ancestor: string,
            descendant: string
        ): Effect.Effect<boolean, ConfigRepoUnavailable> {
            return Effect.tryPromise({
                try: async (signal) => {
                    signal.throwIfAborted()
                    try {
                        await run(
                            'git',
                            [
                                'merge-base',
                                '--is-ancestor',
                                ancestor,
                                descendant,
                            ],
                            { cwd: this.root, env: GIT_ENV }
                        )
                        return true
                    } catch {
                        return false
                    }
                },
                catch: (error) =>
                    new ConfigRepoUnavailable({
                        reason:
                            error instanceof Error
                                ? error.message
                                : String(error),
                    }),
            })
        }

        fetch(
            branch: string
        ): Effect.Effect<
            { from: string | null; incoming: string | null },
            ConfigRepoUnavailable
        > {
            return Effect.gen({ self: this }, function* () {
                const from = yield* this.head()
                yield* this.git(['fetch', '--prune', 'origin', branch])
                const incoming = yield* this.gitOrNull([
                    'rev-parse',
                    '--verify',
                    '-q',
                    `origin/${branch}^{commit}`,
                ])
                return {
                    from,
                    incoming:
                        incoming === null || incoming === '' ? null : incoming,
                }
            })
        }

        mergeFastForward(
            sha: string
        ): Effect.Effect<void, ConfigRepoConflict | ConfigRepoUnavailable> {
            return Effect.gen({ self: this }, function* () {
                const fastForward = yield* Effect.tryPromise({
                    try: async (signal) => {
                        signal.throwIfAborted()
                        try {
                            await run('git', ['merge', '--ff-only', sha], {
                                cwd: this.root,
                                env: GIT_ENV,
                            })
                            return true
                        } catch {
                            return false
                        }
                    },
                    catch: (error) =>
                        new ConfigRepoUnavailable({
                            reason:
                                error instanceof Error
                                    ? error.message
                                    : String(error),
                        }),
                })
                if (!fastForward) {
                    return yield* Effect.fail(
                        new ConfigRepoConflict({
                            reason: 'the remote head is not a fast-forward of HEAD; refusing to merge. Resolve it in git, then sync again.',
                        })
                    )
                }
            })
        }

        writeAndCommit(
            files: readonly {
                readonly path: string
                readonly content: string
            }[],
            message: string
        ): ReturnType<ConfigRepoGitShape['writeAndCommit']> {
            return Effect.gen({ self: this }, function* () {
                const root = this.root
                for (const file of files) {
                    if (
                        file.path.startsWith('/') ||
                        file.path.split('/').includes('..') ||
                        file.path.trim() === ''
                    ) {
                        return yield* Effect.fail(
                            new ConfigRepoInvalid({
                                reason: `"${file.path}" is not a repository-relative path`,
                            })
                        )
                    }
                }
                yield* fromAbortable(
                    async () => {
                        for (const file of files) {
                            const full = `${root}/${file.path}`
                            await mkdir(dirname(full), { recursive: true })
                            await writeFile(full, file.content, 'utf8')
                        }
                    },
                    (error) =>
                        new ConfigRepoUnavailable({
                            reason:
                                error instanceof Error
                                    ? error.message
                                    : String(error),
                        })
                )
                yield* this.git(['add', '--all'])
                yield* this.git([
                    '-c',
                    'user.name=Deployer',
                    '-c',
                    'user.email=config@deployer.local',
                    'commit',
                    '-m',
                    message,
                ])
                const sha = yield* this.head()
                if (sha === null) {
                    return yield* Effect.fail(
                        new ConfigRepoInvalid({
                            reason: 'the commit was created but HEAD is unreadable',
                        })
                    )
                }
                return sha
            })
        }

        currentBranch(): Effect.Effect<string, ConfigRepoUnavailable> {
            return Effect.map(
                this.gitOrNull(['branch', '--show-current']),
                (branch) =>
                    branch === null || branch === '' ? this.branch : branch
            )
        }

        createBranch(
            branch: string
        ): Effect.Effect<void, ConfigRepoConflict | ConfigRepoUnavailable> {
            return Effect.gen({ self: this }, function* () {
                const exists = yield* this.gitOrNull([
                    'rev-parse',
                    '--verify',
                    '--quiet',
                    `refs/heads/${branch}`,
                ])
                if (exists !== null && exists !== '') {
                    return yield* Effect.fail(
                        new ConfigRepoConflict({
                            reason: `Branch "${branch}" already exists in the config repository`,
                        })
                    )
                }
                yield* this.git(['switch', '-c', branch])
            })
        }

        push(
            branch: string
        ): Effect.Effect<void, ConfigRepoConflict | ConfigRepoUnavailable> {
            return Effect.gen({ self: this }, function* () {
                if (this.remoteUrl === null) {
                    return yield* Effect.fail(
                        new ConfigRepoConflict({
                            reason: 'the config repository has no remote to push to',
                        })
                    )
                }
                yield* this.git([
                    'push',
                    '--set-upstream',
                    'origin',
                    `HEAD:refs/heads/${branch}`,
                ])
            })
        }

        switchBranch(
            branch: string
        ): Effect.Effect<void, ConfigRepoUnavailable> {
            return Effect.asVoid(this.git(['switch', branch]))
        }
    }
}

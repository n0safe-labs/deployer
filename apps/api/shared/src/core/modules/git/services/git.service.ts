import * as fs from 'fs'
import * as path from 'path'

import { Cause, Context, Effect, Layer } from 'effect'
import { simpleGit, type SimpleGit } from 'simple-git'

import { FileSystem, type FsError } from '@deployer/effect-infra'
import { ArchiveExtractor, type ArchiveError } from '@deployer/effect-platform'
import type { ServiceLifecycleShape } from '@deployer/nest-effect'

import {
    ArchiveExtractionFailure,
    ArchiveRejected,
    GitCommandFailure,
    GitInputInvalid,
    GitNoCommits,
} from '../errors'

import {
    gitCredentialEnv,
    redactCredential,
    type GitCredential,
} from './git-credential/git-credential'
import {
    gitRefProblem,
    repositoryUrlProblem,
    type GitRefField,
} from './git-input/git-input'

export type CommitInfo = {
    sha: string
    message: string
    author: string
    date: Date
}

/**
 * Local git operations over a per-deployment workspace directory: clone, extract an upload, describe the head commit,
 * clean up, and probe a remote. Every input that reaches a `git` argv is validated first.
 *
 * It owns one resource (the workspace directory), so it is built once over its path and declares `onModuleInit` to create it.
 */
export type GitServiceShape = ServiceLifecycleShape & {
    /**
     * Shallow-clone a repository into the deployment's workspace; the path.
     *
     * `commit` wins over `branch` (a specific commit may be older than any tip); with neither, the
     * remote's own default branch is fetched. `refs/pull/N/head` is a fetchable ref, not a branch.
     * `credential` is server-resolved and never enters the URL, the argv or a log line.
     */
    readonly cloneRepository: (options: {
        url: string
        branch?: string
        commit?: string
        deploymentId: string
        credential?: GitCredential
    }) => Effect.Effect<string, GitInputInvalid | GitCommandFailure>
    /** The remote's default branch (`ls-remote --symref HEAD`), or `null` when it is unreachable. */
    readonly resolveDefaultBranch: (
        url: string,
        credential?: GitCredential
    ) => Effect.Effect<string | null>
    /** Extract an uploaded zip/tar/tar.gz (format sniffed from content) into the workspace; the path. */
    readonly extractUploadedFile: (options: {
        filePath: string
        deploymentId: string
    }) => Effect.Effect<string, ArchiveRejected | ArchiveExtractionFailure>
    readonly getCommitInfo: (
        repoPath: string
    ) => Effect.Effect<CommitInfo, GitNoCommits | GitCommandFailure>
    /** Remove the deployment's workspace. */
    readonly cleanupDeployment: (deploymentId: string) => Effect.Effect<void>
    /** Whether the remote answers `ls-remote`. Never fails: a rejected URL or an unreachable remote is `false`. */
    readonly validateRepository: (url: string) => Effect.Effect<boolean>
    readonly onModuleInit: () => Effect.Effect<void>
}

const extractorLayer = ArchiveExtractor.layer.pipe(
    Layer.provide(FileSystem.layer)
)

const removeDir = (dir: string): Effect.Effect<void> =>
    Effect.sync(() => {
        if (fs.existsSync(dir)) fs.rmSync(dir, { recursive: true, force: true })
    })

const checked = (
    value: string,
    field: GitRefField
): Effect.Effect<string, GitInputInvalid> => {
    const problem = gitRefProblem(value)
    return problem === undefined
        ? Effect.succeed(value)
        : Effect.fail(
              new GitInputInvalid({ field, reason: `"${value}": ${problem}` })
          )
}

/** Hostile or malformed uploads are the caller's fault (400); our own filesystem failing is not. */
function toExtractionError(
    error: ArchiveError | FsError
): ArchiveRejected | ArchiveExtractionFailure {
    switch (error._tag) {
        case 'UnsafePath':
            return new ArchiveRejected({
                reason: `Invalid archive: unsafe path "${error.entry}" (${error.reason})`,
            })
        case 'SymlinkEscape':
            return new ArchiveRejected({
                reason: `Invalid archive: ${error.kind} entries are not allowed ("${error.entry}")`,
            })
        case 'TooManyEntries':
            return new ArchiveRejected({
                reason: `Invalid archive: more than ${String(error.limit)} entries`,
            })
        case 'TooLarge':
            return new ArchiveRejected({
                reason: `Invalid archive: ${error.what} exceeds the size limit`,
            })
        case 'NestingTooDeep':
            return new ArchiveRejected({
                reason: `Invalid archive: path nested deeper than ${String(error.limit)} levels`,
            })
        case 'UnsupportedFormat':
            return new ArchiveRejected({
                reason: `Unsupported archive: ${error.reason}`,
            })
        case 'Corrupt':
            return new ArchiveRejected({
                reason: `Invalid archive: ${error.reason}`,
            })
        case 'DestinationNotEmpty':
            return new ArchiveExtractionFailure({
                reason: 'destination is not empty',
            })
        case 'FsError':
            return new ArchiveExtractionFailure({ reason: error.message })
    }
}

/** A credential can only surface in an error text if git echoes a config value; scrub it anyway. */
function redactCause(
    cause: unknown,
    credential: GitCredential | undefined
): unknown {
    if (credential?.kind !== 'token') return cause
    const message = cause instanceof Error ? cause.message : String(cause)
    const redacted = redactCredential(message, credential)
    return redacted === message ? cause : new Error(redacted)
}

export class GitService extends Context.Service<GitService, GitServiceShape>()(
    'shared/GitService'
) {
    /** The workspace root is a constructor argument: it is this process's filesystem choice, not a tag. */
    static readonly live = class GitServiceImpl implements GitServiceShape {
        constructor(private readonly workspaceDir: string) {}

        private workspaceOf(deploymentId: string): string {
            return path.join(this.workspaceDir, `deployment-${deploymentId}`)
        }

        /** One git call; the cause is scrubbed of the credential before it can reach a log. */
        private runCommand<A>(
            operation: string,
            run: () => Promise<A>,
            credential?: GitCredential
        ): Effect.Effect<A, GitCommandFailure> {
            return Effect.tryPromise({
                try: run,
                catch: (cause) =>
                    new GitCommandFailure({
                        operation,
                        cause: redactCause(cause, credential),
                    }),
            })
        }

        private git(
            operation: string,
            run: () => Promise<unknown>,
            credential?: GitCredential
        ): Effect.Effect<void, GitCommandFailure> {
            return this.runCommand(operation, run, credential).pipe(
                Effect.asVoid
            )
        }

        /**
         * A git session whose child process carries the credential in its ENVIRONMENT: the secret is
         * never an argument (DEPLOY-028), so it cannot be read from `/proc/<pid>/cmdline`.
         */
        private session(
            repoPath: string | undefined,
            credential: GitCredential | undefined
        ): SimpleGit {
            const session = simpleGit(repoPath, {
                // The environment guard (simple-git >= 4.2) drops every `GIT_*` key unless it is
                // named here. These are EXACTLY the keys `gitCredentialEnv` sets: the config pair
                // that carries a token, and the command that selects a deploy key. Nothing else
                // is forwarded, so the whitelist cannot widen what the child process sees.
                allowEnvironment: [
                    'GIT_CONFIG_COUNT',
                    'GIT_CONFIG_KEY_0',
                    'GIT_CONFIG_VALUE_0',
                    'GIT_SSH_COMMAND',
                ],
                unsafe: {
                    allowUnsafePager: true,
                    allowUnsafeConfigEnvCount: true,
                },
            })
            const env = gitCredentialEnv(credential)
            // Never forward a pager to the child: simple-git refuses it, and a pager has no
            // meaning for a non-interactive clone anyway.
            const {
                PAGER: _pager,
                GIT_PAGER: _gitPager,
                ...inherit
            } = process.env
            return Object.keys(env).length === 0
                ? session
                : session.env({ ...inherit, ...env })
        }

        onModuleInit(): Effect.Effect<void> {
            return Effect.sync(() => {
                fs.mkdirSync(this.workspaceDir, { recursive: true })
            })
        }

        cloneRepository({
            url: rawUrl,
            branch: rawBranch,
            commit,
            deploymentId,
            credential,
        }: Parameters<GitServiceShape['cloneRepository']>[0]): ReturnType<
            GitServiceShape['cloneRepository']
        > {
            return Effect.gen({ self: this }, function* () {
                // Every value below reaches a `git` argv; validate before any filesystem work.
                const urlProblem = repositoryUrlProblem(rawUrl)
                if (urlProblem !== undefined) {
                    return yield* new GitInputInvalid({
                        field: 'repositoryUrl',
                        reason: `${urlProblem}. Use https://host/path, ssh://git@host/path or git@host:path.`,
                    })
                }
                const branch =
                    rawBranch === undefined
                        ? undefined
                        : yield* checked(rawBranch, 'branch')
                const commitRef =
                    commit === undefined
                        ? undefined
                        : yield* checked(commit, 'commit')
                // An explicit commit wins: it may be older than any tip, and `--branch` could not
                // name it. `refs/pull/N/head` is a ref, not a branch. With neither, ask the remote
                // for its default branch instead of guessing "main".
                const ref =
                    commitRef ??
                    branch ??
                    (yield* this.defaultBranch(rawUrl, credential))
                const repoPath = this.workspaceOf(deploymentId)

                yield* Effect.logInfo(
                    `Cloning repository ${rawUrl} to ${repoPath}`
                )
                yield* removeDir(repoPath)
                yield* Effect.sync(() => {
                    fs.mkdirSync(repoPath, { recursive: true })
                })

                const session = this.session(repoPath, credential)

                yield* Effect.gen({ self: this }, function* () {
                    yield* this.git('init', () => session.raw(['init']))
                    yield* this.git('remote', () =>
                        session.raw(['remote', 'add', 'origin', rawUrl])
                    )
                    // `git fetch <ref>` reaches a commit, a tag and `refs/pull/N/head`;
                    // `clone --branch` reaches none of the first two shapes.
                    const fetchRef = this.git(
                        'fetch',
                        () =>
                            session.raw([
                                'fetch',
                                '--depth',
                                '1',
                                'origin',
                                ref,
                            ]),
                        credential
                    )
                    // FETCH_HEAD is what the ref fetch installed. A tag only exists as
                    // FETCH_HEAD in a bare init (`git checkout --detach v1.1.0` treats it
                    // as a path and fails), so the checkout targets the fetched ref, never
                    // the name. A sha the remote refuses by id needs a full fetch first,
                    // after which the sha itself is local.
                    let checkoutRef = 'FETCH_HEAD'
                    if (commitRef === undefined) {
                        yield* fetchRef
                    } else {
                        const fetchedByRef = yield* fetchRef.pipe(
                            Effect.as(true as const),
                            Effect.catch(() => Effect.succeed(false as const))
                        )
                        if (!fetchedByRef) {
                            yield* this.git(
                                'fetch',
                                () => session.raw(['fetch', 'origin']),
                                credential
                            )
                            checkoutRef = commitRef
                        }
                    }
                    yield* this.git(
                        'checkout',
                        () =>
                            session.raw(['checkout', '--detach', checkoutRef]),
                        credential
                    )
                }).pipe(
                    // A failed clone leaves nothing behind, and the log never carries the credential.
                    Effect.tapError((error) =>
                        Effect.logError(
                            `Failed to clone repository ${rawUrl}: ${redactCredential(error.message, credential)}`
                        ).pipe(Effect.andThen(removeDir(repoPath)))
                    )
                )

                yield* Effect.logInfo(
                    `Repository cloned successfully to ${repoPath}`
                )
                return repoPath
            })
        }

        resolveDefaultBranch(
            url: string,
            credential?: GitCredential
        ): ReturnType<GitServiceShape['resolveDefaultBranch']> {
            return Effect.gen({ self: this }, function* () {
                if (repositoryUrlProblem(url) !== undefined) return null
                const output = yield* this.runCommand(
                    'ls-remote',
                    () =>
                        this.session(undefined, credential).raw([
                            'ls-remote',
                            '--symref',
                            '--',
                            url,
                        ]),
                    credential
                )
                // `ref: refs/heads/main\tHEAD` — the one line that names the default branch. A remote
                // names it, so it is validated like any other caller-supplied ref before reaching argv.
                const match = /^ref: refs\/heads\/([^\t]+)\tHEAD$/m.exec(output)
                const branch = match?.[1]
                return branch !== undefined &&
                    gitRefProblem(branch) === undefined
                    ? branch
                    : null
            }).pipe(Effect.catch(() => Effect.succeed(null)))
        }

        /** The remote's default branch, failing instead of guessing when it cannot be read. */
        private defaultBranch(
            url: string,
            credential?: GitCredential
        ): Effect.Effect<string, GitCommandFailure> {
            return this.resolveDefaultBranch(url, credential).pipe(
                Effect.flatMap((branch) =>
                    branch === null
                        ? Effect.fail(
                              new GitCommandFailure({ operation: 'ls-remote' })
                          )
                        : Effect.succeed(branch)
                )
            )
        }

        extractUploadedFile({
            filePath,
            deploymentId,
        }: Parameters<GitServiceShape['extractUploadedFile']>[0]): ReturnType<
            GitServiceShape['extractUploadedFile']
        > {
            return Effect.gen({ self: this }, function* () {
                const extractPath = this.workspaceOf(deploymentId)
                yield* Effect.logInfo(
                    `Extracting uploaded file ${filePath} to ${extractPath}`
                )
                yield* removeDir(extractPath)
                yield* Effect.sync(() => {
                    fs.mkdirSync(extractPath, { recursive: true })
                })

                yield* Effect.gen(function* () {
                    const extractor = yield* ArchiveExtractor
                    // The format is sniffed from the content, never trusted from the file name.
                    yield* extractor.extract(filePath, extractPath)
                }).pipe(
                    Effect.provide(extractorLayer),
                    Effect.catchCause((cause) => {
                        const failure = cause.reasons.find(
                            (reason) => reason._tag === 'Fail'
                        )
                        // A defect or an interruption is not an archive problem, so the upload is not blamed.
                        return Effect.fail(
                            failure === undefined
                                ? new ArchiveExtractionFailure({
                                      reason: Cause.pretty(cause),
                                  })
                                : toExtractionError(failure.error)
                        )
                    }),
                    Effect.tapError((error) =>
                        Effect.logError(
                            `Failed to extract file ${filePath}: ${error.message}`
                        ).pipe(Effect.andThen(removeDir(extractPath)))
                    )
                )

                yield* Effect.logInfo(
                    `File extracted successfully to ${extractPath}`
                )
                return extractPath
            })
        }

        getCommitInfo(
            repoPath: string
        ): ReturnType<GitServiceShape['getCommitInfo']> {
            return Effect.gen(function* () {
                const log = yield* Effect.tryPromise({
                    try: () =>
                        simpleGit(repoPath, {
                            unsafe: {
                                allowUnsafePager: true,
                                allowUnsafeConfigEnvCount: true,
                            },
                        }).log({ maxCount: 1 }),
                    catch: (cause) =>
                        new GitCommandFailure({ operation: 'log', cause }),
                })
                const latest = log.latest
                if (!latest) return yield* new GitNoCommits({})
                return {
                    sha: latest.hash,
                    message: latest.message,
                    author: latest.author_name,
                    date: new Date(latest.date),
                }
            }).pipe(
                Effect.tapError((error) =>
                    Effect.logError(
                        `Failed to get commit info from ${repoPath}: ${error.message}`
                    )
                )
            )
        }

        cleanupDeployment(deploymentId: string): Effect.Effect<void> {
            return Effect.suspend(() => {
                const repoPath = this.workspaceOf(deploymentId)
                return fs.existsSync(repoPath)
                    ? Effect.logInfo(
                          `Cleaning up deployment workspace: ${repoPath}`
                      ).pipe(Effect.andThen(removeDir(repoPath)))
                    : Effect.void
            })
        }

        validateRepository(url: string): Effect.Effect<boolean> {
            return Effect.gen({ self: this }, function* () {
                const problem = repositoryUrlProblem(url)
                if (problem !== undefined) {
                    // Callers turn `false` into "repository not reachable"; the reason is the log line.
                    yield* Effect.logWarning(
                        `Rejected repository URL (${problem})`
                    )
                    return false
                }
                return yield* this.git('ls-remote', () =>
                    simpleGit({
                        unsafe: {
                            allowUnsafePager: true,
                            allowUnsafeConfigEnvCount: true,
                        },
                    }).raw(['ls-remote', '--', url])
                ).pipe(
                    Effect.as(true),
                    Effect.catch((error) =>
                        Effect.logError(
                            `Repository validation failed for ${url}: ${error.message}`
                        ).pipe(Effect.as(false))
                    )
                )
            })
        }
    }
}

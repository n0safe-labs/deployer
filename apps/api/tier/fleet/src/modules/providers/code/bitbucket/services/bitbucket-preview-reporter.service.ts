/**
 * Report a preview outcome back to Bitbucket Cloud: a build status on the pull request's head
 * commit and one marked pull-request comment carrying the preview URL / outcome.
 *
 * The dispatcher calls this AFTER it has an answer and recovers a failure: a Bitbucket hiccup
 * must never turn a dispatched webhook into an error. The credential travels only in the
 * `Authorization` header — it is never put in a URL, a result, an error message or a log line.
 */
import { Context, Effect } from 'effect'
import z from 'zod/v4'

import type { RequirementsOf } from '@n0safe-labs/effect-core'

import {
    BitbucketAppsStore,
    normalizeBitbucketWorkspace,
    type BitbucketAppsStoreShape,
} from '../repositories/bitbucket-apps.repository'

import { bitbucketApiAuth } from './bitbucket-api.client'

/** The comment marker: the one comment the bot edits in place. */
export const BITBUCKET_COMMENT_MARKER = '<!-- deployer-preview -->'

/** The build-status key Bitbucket uses to overwrite the previous preview status. */
export const BITBUCKET_STATUS_KEY = 'deployer/preview'

/** The build-status name Bitbucket shows for the preview gate. */
export const BITBUCKET_STATUS_NAME = 'deployer/preview'

const DEFAULT_BASE_URL = 'https://api.bitbucket.org/2.0'
const DEFAULT_TIMEOUT_MS = 10_000
const USER_AGENT = 'deployer-bitbucket-provider/1.0'
/** Bitbucket caps a comment page at 100; a bounded scan finds the bot's own note. */
const COMMENT_PAGE_SIZE = 100
const COMMENT_PAGE_LIMIT = 3

export type BitbucketPreviewReportState = 'pending' | 'success' | 'failed'

/** `removed` only edits the note: a closed/merged PR gets no new commit status. */
export type BitbucketPreviewOutcome = BitbucketPreviewReportState | 'removed'

/** A typed Bitbucket failure. `status` is Bitbucket's HTTP status when there was one. */
export class BitbucketPreviewReporterError extends Error {
    constructor(
        message: string,
        readonly status: number | null = null
    ) {
        super(message)
        this.name = 'BitbucketPreviewReporterError'
    }
}

export type BitbucketPreviewReport = {
    /** The repository's web URL, as the webhook payload carries it. */
    repositoryUrl: string
    /** The repository-scoped pull request id. */
    pullRequestId: number
    /** The PR head the status attaches to. */
    commitSha: string
    outcome: BitbucketPreviewOutcome
    /** The PR source branch; Bitbucket needs it as `refname` to show the status on the PR. */
    sourceBranch?: string | null
    /** One line: what happened (`Preview ready`, `Preview removed (merge)`, …). */
    description: string
    /** The preview URL, when one exists. A scheme-less host gets `https://`. */
    previewUrl?: string | null
}

export type BitbucketCommitStatusInput = {
    repositoryUrl: string
    pullRequestId: number
    commitSha: string
    state: BitbucketPreviewReportState
    description: string
    targetUrl?: string | null
    /** The PR source branch, sent as Bitbucket's `refname`. */
    sourceBranch?: string | null
}

export type BitbucketPullRequestCommentInput = {
    repositoryUrl: string
    pullRequestId: number
    commitSha: string
    outcome: BitbucketPreviewOutcome
    description: string
    previewUrl?: string | null
}

export type BitbucketPreviewReporterShape = {
    readonly report: (
        input: BitbucketPreviewReport
    ) => Effect.Effect<
        { reported: boolean },
        BitbucketPreviewReporterError,
        BitbucketAppsStore | RequirementsOf<BitbucketAppsStoreShape>
    >
    readonly setCommitStatus: (
        input: BitbucketCommitStatusInput
    ) => Effect.Effect<
        void,
        BitbucketPreviewReporterError,
        BitbucketAppsStore | RequirementsOf<BitbucketAppsStoreShape>
    >
    readonly upsertPullRequestComment: (
        input: BitbucketPullRequestCommentInput
    ) => Effect.Effect<
        void,
        BitbucketPreviewReporterError,
        BitbucketAppsStore | RequirementsOf<BitbucketAppsStoreShape>
    >
}

export type BitbucketPreviewReporterConfig = {
    /** Test seam: a fake Bitbucket API root. Production leaves the default. */
    readonly baseUrl?: string
    /** Test seam: a fake Bitbucket API. Production leaves it undefined. */
    readonly fetchImpl?: typeof fetch
    readonly timeoutMs?: number
}

/** The resolved account plus the workspace/repo its API calls are addressed by. */
type ResolvedAccount = {
    readonly workspace: string
    readonly repo: string
    readonly authType: string
    readonly username: string | null
    readonly token: string
}

type RequestMethod = 'GET' | 'POST' | 'PUT'

type BitbucketRequest = {
    readonly method: RequestMethod
    readonly path: string
    readonly body?: unknown
}

const commentListSchema = z.object({
    values: z.array(
        z.object({
            id: z.number(),
            content: z
                .object({
                    raw: z.string().optional(),
                })
                .optional(),
        })
    ),
    next: z.string().optional(),
})

const ICON: Record<BitbucketPreviewOutcome, string> = {
    pending: '⏳',
    success: '✅',
    failed: '❌',
    removed: '🗑️',
}

const TITLE: Record<BitbucketPreviewOutcome, string> = {
    pending: 'Preview deploying',
    success: 'Preview ready',
    failed: 'Preview failed',
    removed: 'Preview removed',
}

/** Bitbucket build states are uppercase; `failed` maps to `FAILED`. */
const STATUS_STATE: Record<
    BitbucketPreviewReportState,
    'INPROGRESS' | 'SUCCESSFUL' | 'FAILED'
> = {
    pending: 'INPROGRESS',
    success: 'SUCCESSFUL',
    failed: 'FAILED',
}

function isHttpUrl(value: string): boolean {
    try {
        const url = new URL(value)
        return url.protocol === 'https:' || url.protocol === 'http:'
    } catch {
        return false
    }
}

/**
 * The workspace/repo pair a repository URL names, when it belongs to the account's workspace.
 * Path segments are decoded so `%20` in a web URL is not encoded twice when the API path is
 * built. Only Bitbucket Cloud (`bitbucket.org`) is supported by this provider.
 */
export function repositoryUnderWorkspace(
    repositoryUrl: string,
    accountWorkspace: string
): { workspace: string; repo: string } | null {
    let repository: URL
    try {
        repository = new URL(repositoryUrl.trim())
    } catch {
        return null
    }
    if (!isHttpUrl(repository.href)) return null
    if (repository.hostname.toLowerCase() !== 'bitbucket.org') return null

    let segments: string[]
    try {
        segments = repository.pathname
            .split('/')
            .filter((segment) => segment !== '')
            .map((segment) => decodeURIComponent(segment))
    } catch {
        return null
    }
    const [workspace, repo] = segments
    if (workspace === undefined || repo === undefined) return null
    const slug = repo.replace(/\.git$/i, '')
    if (slug.trim() === '') return null
    if (
        normalizeBitbucketWorkspace(workspace) !==
        normalizeBitbucketWorkspace(accountWorkspace)
    ) {
        return null
    }
    return {
        workspace: normalizeBitbucketWorkspace(workspace),
        repo: slug,
    }
}

/** A preview host without a scheme is still an https URL in Bitbucket. */
function previewUrlOf(value: string | null | undefined): string | null {
    if (!value) return null
    const trimmed = value.trim()
    if (trimmed === '') return null
    const candidate = /^https?:\/\//i.test(trimmed)
        ? trimmed
        : `https://${trimmed}`
    return isHttpUrl(candidate) ? candidate : null
}

/** The pull request page, the build status target when no preview URL exists. */
function pullRequestPage(
    account: ResolvedAccount,
    pullRequestId: number
): string {
    return `https://bitbucket.org/${encodeURIComponent(
        account.workspace
    )}/${encodeURIComponent(
        account.repo
    )}/pull-requests/${encodeURIComponent(String(pullRequestId))}`
}

function commentBody(input: BitbucketPullRequestCommentInput): string {
    const lines = [
        BITBUCKET_COMMENT_MARKER,
        `### ${ICON[input.outcome]} ${TITLE[input.outcome]}`,
        '',
        `- **Result:** ${input.description}`,
        `- **Commit:** \`${input.commitSha.slice(0, 7)}\``,
    ]
    const preview = previewUrlOf(input.previewUrl)
    if (preview !== null && input.outcome !== 'removed') {
        lines.push(`- **Preview:** ${preview}`)
    }
    return lines.join('\n')
}

/** Bitbucket Cloud's API root; no other instance is contacted. */
function apiBase(baseUrl: string | undefined): string {
    const value = (baseUrl ?? DEFAULT_BASE_URL).trim().replace(/\/+$/, '')
    if (!isHttpUrl(value)) {
        throw new BitbucketPreviewReporterError(
            'The Bitbucket API base URL is not an http(s) URL.'
        )
    }
    return value
}

/**
 * One bounded JSON request. The abort timer covers the body read as well as the headers, and
 * every failure becomes a `BitbucketPreviewReporterError` that carries a status but never the
 * credential.
 */
async function requestJson(
    fetchImpl: typeof fetch,
    timeoutMs: number,
    baseUrl: string,
    account: ResolvedAccount,
    request: BitbucketRequest
): Promise<unknown> {
    const url = `${apiBase(baseUrl)}${request.path}`
    const auth = bitbucketApiAuth({
        workspace: account.workspace,
        username: account.username,
        authType: account.authType,
        accessToken: account.token,
    })
    const authorization =
        auth.kind === 'bearer'
            ? `Bearer ${auth.token}`
            : `Basic ${Buffer.from(
                  `${auth.username}:${auth.password}`
              ).toString('base64')}`

    const controller = new AbortController()
    const timer = setTimeout(() => {
        controller.abort()
    }, timeoutMs)
    try {
        const response = await fetchImpl(url, {
            method: request.method,
            headers: {
                accept: 'application/json',
                authorization,
                'user-agent': USER_AGENT,
                ...(request.body === undefined
                    ? {}
                    : { 'content-type': 'application/json' }),
            },
            ...(request.body === undefined
                ? {}
                : { body: JSON.stringify(request.body) }),
            signal: controller.signal,
        })

        if (!response.ok) {
            throw new BitbucketPreviewReporterError(
                `Bitbucket answered HTTP ${String(response.status)}.`,
                response.status
            )
        }
        if (response.status === 204) return null

        const text = await response.text()
        if (text.trim() === '') return null
        try {
            return JSON.parse(text) as unknown
        } catch {
            throw new BitbucketPreviewReporterError(
                'Bitbucket returned a response that is not JSON.',
                response.status
            )
        }
    } catch (cause) {
        if (cause instanceof BitbucketPreviewReporterError) throw cause
        if (cause instanceof Error && cause.name === 'AbortError') {
            throw new BitbucketPreviewReporterError(
                `Bitbucket did not answer within ${String(timeoutMs)}ms.`
            )
        }
        throw new BitbucketPreviewReporterError(
            'Bitbucket could not be reached.'
        )
    } finally {
        clearTimeout(timer)
    }
}

/** Tag and implementation together: the tag is the contract, `live` the one implementation. */
export class BitbucketPreviewReporter extends Context.Service<
    BitbucketPreviewReporter,
    BitbucketPreviewReporterShape
>()('fleet/BitbucketPreviewReporter') {
    static readonly live = class BitbucketPreviewReporterImpl implements BitbucketPreviewReporterShape {
        private readonly baseUrl: string
        private readonly fetchImpl: typeof fetch
        private readonly timeoutMs: number

        constructor(config: BitbucketPreviewReporterConfig = {}) {
            this.baseUrl = config.baseUrl ?? DEFAULT_BASE_URL
            this.fetchImpl = config.fetchImpl ?? fetch
            this.timeoutMs = config.timeoutMs ?? DEFAULT_TIMEOUT_MS
        }

        /** Resolve the account and the API workspace/repo, or null when none matches. */
        private resolvedAccountFor(
            repositoryUrl: string
        ): Effect.Effect<
            ResolvedAccount | null,
            BitbucketPreviewReporterError,
            BitbucketAppsStore | RequirementsOf<BitbucketAppsStoreShape>
        > {
            return Effect.gen(function* () {
                const store = yield* BitbucketAppsStore
                // A database failure must not surface its query/params (which include the
                // decrypted credential) to a log line; answer one stable message instead.
                const account = yield* store
                    .findAccountForRepositoryUrl(repositoryUrl)
                    .pipe(
                        Effect.catch(() =>
                            Effect.fail(
                                new BitbucketPreviewReporterError(
                                    'Could not read the Bitbucket account for this repository.'
                                )
                            )
                        )
                    )
                if (!account) return null
                const repository = repositoryUnderWorkspace(
                    repositoryUrl,
                    account.workspace
                )
                if (repository === null) return null
                return {
                    workspace: repository.workspace,
                    repo: repository.repo,
                    authType: account.authType,
                    username: account.username,
                    token: account.accessToken,
                }
            })
        }

        private call(
            account: ResolvedAccount,
            request: BitbucketRequest
        ): Effect.Effect<unknown, BitbucketPreviewReporterError> {
            return Effect.tryPromise({
                try: () =>
                    requestJson(
                        this.fetchImpl,
                        this.timeoutMs,
                        this.baseUrl,
                        account,
                        request
                    ),
                catch: (cause) =>
                    cause instanceof BitbucketPreviewReporterError
                        ? cause
                        : new BitbucketPreviewReporterError(
                              'Bitbucket could not be reached.'
                          ),
            })
        }

        private pushCommitStatus(
            account: ResolvedAccount,
            input: BitbucketCommitStatusInput
        ): Effect.Effect<void, BitbucketPreviewReporterError> {
            const targetUrl =
                previewUrlOf(input.targetUrl) ??
                pullRequestPage(account, input.pullRequestId)
            const sourceBranch = input.sourceBranch?.trim() ?? ''
            return this.call(account, {
                method: 'POST',
                path: `/repositories/${encodeURIComponent(
                    account.workspace
                )}/${encodeURIComponent(
                    account.repo
                )}/commit/${encodeURIComponent(
                    input.commitSha
                )}/statuses/build`,
                body: {
                    key: BITBUCKET_STATUS_KEY,
                    name: BITBUCKET_STATUS_NAME,
                    state: STATUS_STATE[input.state],
                    url: targetUrl,
                    description: input.description,
                    ...(sourceBranch === '' ? {} : { refname: sourceBranch }),
                },
            }).pipe(Effect.asVoid)
        }

        private upsertCommentFor(
            account: ResolvedAccount,
            input: BitbucketPullRequestCommentInput
        ): Effect.Effect<void, BitbucketPreviewReporterError> {
            return Effect.gen({ self: this }, function* () {
                const base = `/repositories/${encodeURIComponent(
                    account.workspace
                )}/${encodeURIComponent(
                    account.repo
                )}/pullrequests/${encodeURIComponent(
                    String(input.pullRequestId)
                )}/comments`
                let previous: { id: number } | undefined
                for (let page = 1; page <= COMMENT_PAGE_LIMIT; page += 1) {
                    const listed = yield* this.call(account, {
                        method: 'GET',
                        path: `${base}?pagelen=${String(
                            COMMENT_PAGE_SIZE
                        )}&page=${String(page)}`,
                    })
                    const comments = commentListSchema.safeParse(listed)
                    if (!comments.success) {
                        return yield* Effect.fail(
                            new BitbucketPreviewReporterError(
                                'Bitbucket returned an unexpected comments response.'
                            )
                        )
                    }
                    previous = comments.data.values.find((comment) =>
                        (comment.content?.raw ?? '').includes(
                            BITBUCKET_COMMENT_MARKER
                        )
                    )
                    if (
                        previous !== undefined ||
                        comments.data.next === undefined
                    ) {
                        break
                    }
                }

                const body = commentBody(input)
                if (previous !== undefined) {
                    yield* this.call(account, {
                        method: 'PUT',
                        path: `${base}/${encodeURIComponent(
                            String(previous.id)
                        )}`,
                        body: { content: { raw: body } },
                    })
                    return
                }
                yield* this.call(account, {
                    method: 'POST',
                    path: base,
                    body: { content: { raw: body } },
                })
            })
        }

        report(
            input: BitbucketPreviewReport
        ): ReturnType<BitbucketPreviewReporterShape['report']> {
            return Effect.gen({ self: this }, function* () {
                const account = yield* this.resolvedAccountFor(
                    input.repositoryUrl
                )
                if (account === null) {
                    yield* Effect.logWarning(
                        `Bitbucket preview report skipped for PR #${String(
                            input.pullRequestId
                        )}: no active account matches ${input.repositoryUrl}`
                    )
                    return { reported: false }
                }

                if (input.outcome !== 'removed') {
                    yield* this.pushCommitStatus(account, {
                        repositoryUrl: input.repositoryUrl,
                        pullRequestId: input.pullRequestId,
                        commitSha: input.commitSha,
                        state: input.outcome,
                        description: input.description,
                        targetUrl: input.previewUrl ?? null,
                        sourceBranch: input.sourceBranch ?? null,
                    })
                }
                yield* this.upsertCommentFor(account, {
                    repositoryUrl: input.repositoryUrl,
                    pullRequestId: input.pullRequestId,
                    commitSha: input.commitSha,
                    outcome: input.outcome,
                    description: input.description,
                    previewUrl: input.previewUrl ?? null,
                })
                return { reported: true }
            })
        }

        setCommitStatus(
            input: BitbucketCommitStatusInput
        ): ReturnType<BitbucketPreviewReporterShape['setCommitStatus']> {
            return Effect.gen({ self: this }, function* () {
                const account = yield* this.resolvedAccountFor(
                    input.repositoryUrl
                )
                if (account === null) {
                    return yield* Effect.fail(
                        new BitbucketPreviewReporterError(
                            'No active Bitbucket account matches the pull request repository URL.'
                        )
                    )
                }
                yield* this.pushCommitStatus(account, input)
            })
        }

        upsertPullRequestComment(
            input: BitbucketPullRequestCommentInput
        ): ReturnType<
            BitbucketPreviewReporterShape['upsertPullRequestComment']
        > {
            return Effect.gen({ self: this }, function* () {
                const account = yield* this.resolvedAccountFor(
                    input.repositoryUrl
                )
                if (account === null) {
                    return yield* Effect.fail(
                        new BitbucketPreviewReporterError(
                            'No active Bitbucket account matches the pull request repository URL.'
                        )
                    )
                }
                yield* this.upsertCommentFor(account, input)
            })
        }
    }
}

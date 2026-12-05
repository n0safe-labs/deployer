/**
 * Report a preview outcome back to Gitea: a commit status on the pull request's head commit
 * and one issue comment (a Gitea PR is an issue) carrying the preview URL / outcome.
 *
 * The dispatcher calls this AFTER it has an answer and recovers a failure: a Gitea hiccup must
 * never turn a dispatched webhook into an error. The token travels only in the `Authorization`
 * header — it is never put in a URL, a result, an error message or a log line.
 */
import { Context, Effect } from 'effect'
import z from 'zod/v4'

import type { RequirementsOf } from '@n0safe-labs/effect-core'

import {
    GiteaAppsStore,
    type GiteaAppsStoreShape,
} from '../repositories/gitea-apps.repository'

/** The comment marker: the one comment the bot edits in place. */
export const GITEA_NOTE_MARKER = '<!-- deployer-preview -->'

/** The context Gitea shows for the preview gate. */
export const GITEA_STATUS_NAME = 'deployer/preview'

const DEFAULT_TIMEOUT_MS = 10_000
const USER_AGENT = 'deployer-gitea-provider/1.0'
/** Gitea caps issue-comment pages at 50; a bounded scan finds the bot's own note. */
const NOTE_PAGE_SIZE = 50
const NOTE_PAGE_LIMIT = 3

export type GiteaPreviewReportState = 'pending' | 'success' | 'failed'

/** `removed` only edits the note: a closed/merged PR gets no new commit status. */
export type GiteaPreviewOutcome = GiteaPreviewReportState | 'removed'

/** A typed Gitea failure. `status` is Gitea's HTTP status when there was one. */
export class GiteaPreviewReporterError extends Error {
    constructor(
        message: string,
        readonly status: number | null = null
    ) {
        super(message)
        this.name = 'GiteaPreviewReporterError'
    }
}

export type GiteaPreviewReport = {
    /** The repository's web URL, as the webhook payload carries it. */
    repositoryUrl: string
    /** The repository-scoped pull request number. */
    prNumber: number
    /** The PR head the status attaches to. */
    commitSha: string
    outcome: GiteaPreviewOutcome
    /** One line: what happened (`Preview ready`, `Preview removed (merge)`, …). */
    description: string
    /** The preview URL, when one exists. A scheme-less host gets `https://`. */
    previewUrl?: string | null
}

export type GiteaCommitStatusInput = {
    repositoryUrl: string
    commitSha: string
    state: GiteaPreviewReportState
    description: string
    targetUrl?: string | null
}

export type GiteaPullRequestCommentInput = {
    repositoryUrl: string
    prNumber: number
    commitSha: string
    outcome: GiteaPreviewOutcome
    description: string
    previewUrl?: string | null
}

export type GiteaPreviewReporterShape = {
    readonly report: (
        input: GiteaPreviewReport
    ) => Effect.Effect<
        { reported: boolean },
        GiteaPreviewReporterError,
        GiteaAppsStore | RequirementsOf<GiteaAppsStoreShape>
    >
    readonly setCommitStatus: (
        input: GiteaCommitStatusInput
    ) => Effect.Effect<
        void,
        GiteaPreviewReporterError,
        GiteaAppsStore | RequirementsOf<GiteaAppsStoreShape>
    >
    readonly upsertPullRequestComment: (
        input: GiteaPullRequestCommentInput
    ) => Effect.Effect<
        void,
        GiteaPreviewReporterError,
        GiteaAppsStore | RequirementsOf<GiteaAppsStoreShape>
    >
}

export type GiteaPreviewReporterConfig = {
    /** Test seam: a fake Gitea API. Production leaves it undefined. */
    readonly fetchImpl?: typeof fetch
    readonly timeoutMs?: number
}

/** The resolved account plus the owner/repo its API calls are addressed by. */
type ResolvedAccount = {
    readonly url: string
    readonly token: string
    readonly owner: string
    readonly repo: string
}

type RequestMethod = 'GET' | 'POST' | 'PATCH'

type GiteaRequest = {
    readonly method: RequestMethod
    readonly path: string
    readonly body?: unknown
}

const noteListSchema = z.array(
    z.object({
        id: z.number(),
        body: z.string(),
    })
)

const ICON: Record<GiteaPreviewOutcome, string> = {
    pending: '⏳',
    success: '✅',
    failed: '❌',
    removed: '🗑️',
}

const TITLE: Record<GiteaPreviewOutcome, string> = {
    pending: 'Preview deploying',
    success: 'Preview ready',
    failed: 'Preview failed',
    removed: 'Preview removed',
}

/** Gitea has no `failed` commit-state; its equivalent is `failure`. */
const STATUS_STATE: Record<
    GiteaPreviewReportState,
    'pending' | 'success' | 'failure'
> = {
    pending: 'pending',
    success: 'success',
    failed: 'failure',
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
 * The owner/repo pair under the account's instance root. Segments are decoded so `%20` in a
 * web URL is not encoded twice when the API path is built. A repository outside the account's
 * origin/path (or anything other than the two Gitea path segments) answers null.
 */
export function repositoryUnderAccount(
    repositoryUrl: string,
    accountUrl: string
): { owner: string; repo: string } | null {
    let repository: URL
    let account: URL
    try {
        repository = new URL(repositoryUrl.trim())
        account = new URL(accountUrl.trim())
    } catch {
        return null
    }
    if (!isHttpUrl(repository.href) || !isHttpUrl(account.href)) return null
    if (repository.origin !== account.origin) return null

    const segmentsOf = (pathname: string): string[] | null => {
        try {
            return pathname
                .split('/')
                .filter((segment) => segment !== '')
                .map((segment) => decodeURIComponent(segment))
        } catch {
            return null
        }
    }
    const repositorySegments = segmentsOf(repository.pathname)
    const accountSegments = segmentsOf(account.pathname)
    if (repositorySegments === null || accountSegments === null) return null
    if (accountSegments.length > repositorySegments.length) return null
    for (let index = 0; index < accountSegments.length; index += 1) {
        if (repositorySegments[index] !== accountSegments[index]) return null
    }
    const relative = repositorySegments.slice(accountSegments.length)
    if (relative.length !== 2) return null
    const [owner, repo] = relative
    if (owner === undefined || repo === undefined) return null
    return { owner, repo }
}

/** A preview host without a scheme is still an https URL in Gitea. */
function previewUrlOf(value: string | null | undefined): string | null {
    if (!value) return null
    const trimmed = value.trim()
    if (trimmed === '') return null
    const candidate = /^https?:\/\//i.test(trimmed)
        ? trimmed
        : `https://${trimmed}`
    return isHttpUrl(candidate) ? candidate : null
}

function noteBody(input: GiteaPullRequestCommentInput): string {
    const lines = [
        GITEA_NOTE_MARKER,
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

/** Gitea's API base is the account URL; no other instance is contacted. */
function apiBase(accountUrl: string): string {
    if (!isHttpUrl(accountUrl)) {
        throw new GiteaPreviewReporterError(
            'The Gitea account URL is not an http(s) URL.'
        )
    }
    const url = new URL(accountUrl.trim())
    return `${url.origin}${url.pathname.replace(/\/+$/, '')}`
}

/**
 * One bounded JSON request. The abort timer covers the body read as well as the headers, and
 * every failure becomes a `GiteaPreviewReporterError` that carries a status but never the token.
 */
async function requestJson(
    fetchImpl: typeof fetch,
    timeoutMs: number,
    account: ResolvedAccount,
    request: GiteaRequest
): Promise<unknown> {
    const url = `${apiBase(account.url)}/api/v1${request.path}`
    const controller = new AbortController()
    const timer = setTimeout(() => {
        controller.abort()
    }, timeoutMs)
    try {
        const response = await fetchImpl(url, {
            method: request.method,
            headers: {
                accept: 'application/json',
                authorization: `token ${account.token}`,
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
            throw new GiteaPreviewReporterError(
                `Gitea answered HTTP ${String(response.status)}.`,
                response.status
            )
        }
        if (response.status === 204) return null

        const text = await response.text()
        if (text.trim() === '') return null
        try {
            return JSON.parse(text) as unknown
        } catch {
            throw new GiteaPreviewReporterError(
                'Gitea returned a response that is not JSON.',
                response.status
            )
        }
    } catch (cause) {
        if (cause instanceof GiteaPreviewReporterError) throw cause
        if (cause instanceof Error && cause.name === 'AbortError') {
            throw new GiteaPreviewReporterError(
                `Gitea did not answer within ${String(timeoutMs)}ms.`
            )
        }
        throw new GiteaPreviewReporterError('Gitea could not be reached.')
    } finally {
        clearTimeout(timer)
    }
}

/** Tag and implementation together: the tag is the contract, `live` the one implementation. */
export class GiteaPreviewReporter extends Context.Service<
    GiteaPreviewReporter,
    GiteaPreviewReporterShape
>()('fleet/GiteaPreviewReporter') {
    static readonly live = class GiteaPreviewReporterImpl implements GiteaPreviewReporterShape {
        private readonly fetchImpl: typeof fetch
        private readonly timeoutMs: number

        constructor(config: GiteaPreviewReporterConfig = {}) {
            this.fetchImpl = config.fetchImpl ?? fetch
            this.timeoutMs = config.timeoutMs ?? DEFAULT_TIMEOUT_MS
        }

        /** Resolve the account and the API owner/repo, or null when none matches. */
        private resolvedAccountFor(
            repositoryUrl: string
        ): Effect.Effect<
            ResolvedAccount | null,
            GiteaPreviewReporterError,
            GiteaAppsStore | RequirementsOf<GiteaAppsStoreShape>
        > {
            return Effect.gen(function* () {
                const store = yield* GiteaAppsStore
                // A database failure must not surface its query/params (which include the
                // decrypted token) to a log line; answer one stable message instead.
                const account = yield* store
                    .findAccountForRepositoryUrl(repositoryUrl)
                    .pipe(
                        Effect.catch(() =>
                            Effect.fail(
                                new GiteaPreviewReporterError(
                                    'Could not read the Gitea account for this repository.'
                                )
                            )
                        )
                    )
                if (!account) return null
                const repository = repositoryUnderAccount(
                    repositoryUrl,
                    account.url
                )
                if (repository === null) return null
                return {
                    url: account.url,
                    token: account.accessToken,
                    owner: repository.owner,
                    repo: repository.repo,
                }
            })
        }

        private call(
            account: ResolvedAccount,
            request: GiteaRequest
        ): Effect.Effect<unknown, GiteaPreviewReporterError> {
            return Effect.tryPromise({
                try: () =>
                    requestJson(
                        this.fetchImpl,
                        this.timeoutMs,
                        account,
                        request
                    ),
                catch: (cause) =>
                    cause instanceof GiteaPreviewReporterError
                        ? cause
                        : new GiteaPreviewReporterError(
                              'Gitea could not be reached.'
                          ),
            })
        }

        private pushCommitStatus(
            account: ResolvedAccount,
            input: GiteaCommitStatusInput
        ): Effect.Effect<void, GiteaPreviewReporterError> {
            const targetUrl = previewUrlOf(input.targetUrl)
            return this.call(account, {
                method: 'POST',
                path: `/repos/${encodeURIComponent(
                    account.owner
                )}/${encodeURIComponent(account.repo)}/statuses/${encodeURIComponent(
                    input.commitSha
                )}`,
                body: {
                    context: GITEA_STATUS_NAME,
                    state: STATUS_STATE[input.state],
                    description: input.description,
                    ...(targetUrl === null ? {} : { target_url: targetUrl }),
                },
            }).pipe(Effect.asVoid)
        }

        private upsertNoteFor(
            account: ResolvedAccount,
            input: GiteaPullRequestCommentInput
        ): Effect.Effect<void, GiteaPreviewReporterError> {
            return Effect.gen({ self: this }, function* () {
                const base = `/repos/${encodeURIComponent(
                    account.owner
                )}/${encodeURIComponent(account.repo)}/issues/${encodeURIComponent(
                    String(input.prNumber)
                )}`
                let previous: { id: number; body: string } | undefined
                for (let page = 1; page <= NOTE_PAGE_LIMIT; page += 1) {
                    const listed = yield* this.call(account, {
                        method: 'GET',
                        path: `${base}/comments?limit=${String(
                            NOTE_PAGE_SIZE
                        )}&page=${String(page)}`,
                    })
                    const notes = noteListSchema.safeParse(listed)
                    if (!notes.success) {
                        return yield* Effect.fail(
                            new GiteaPreviewReporterError(
                                'Gitea returned an unexpected comments response.'
                            )
                        )
                    }
                    previous = notes.data.find((note) =>
                        note.body.includes(GITEA_NOTE_MARKER)
                    )
                    if (
                        previous !== undefined ||
                        notes.data.length < NOTE_PAGE_SIZE
                    ) {
                        break
                    }
                }

                const body = noteBody(input)
                if (previous !== undefined) {
                    yield* this.call(account, {
                        method: 'PATCH',
                        path: `/repos/${encodeURIComponent(
                            account.owner
                        )}/${encodeURIComponent(
                            account.repo
                        )}/issues/comments/${encodeURIComponent(
                            String(previous.id)
                        )}`,
                        body: { body },
                    })
                    return
                }
                yield* this.call(account, {
                    method: 'POST',
                    path: `${base}/comments`,
                    body: { body },
                })
            })
        }

        report(
            input: GiteaPreviewReport
        ): ReturnType<GiteaPreviewReporterShape['report']> {
            return Effect.gen({ self: this }, function* () {
                const account = yield* this.resolvedAccountFor(
                    input.repositoryUrl
                )
                if (account === null) {
                    yield* Effect.logWarning(
                        `Gitea preview report skipped for PR #${String(
                            input.prNumber
                        )}: no active account matches ${input.repositoryUrl}`
                    )
                    return { reported: false }
                }

                if (input.outcome !== 'removed') {
                    yield* this.pushCommitStatus(account, {
                        repositoryUrl: input.repositoryUrl,
                        commitSha: input.commitSha,
                        state: input.outcome,
                        description: input.description,
                        targetUrl: input.previewUrl ?? null,
                    })
                }
                yield* this.upsertNoteFor(account, {
                    repositoryUrl: input.repositoryUrl,
                    prNumber: input.prNumber,
                    commitSha: input.commitSha,
                    outcome: input.outcome,
                    description: input.description,
                    previewUrl: input.previewUrl ?? null,
                })
                return { reported: true }
            })
        }

        setCommitStatus(
            input: GiteaCommitStatusInput
        ): ReturnType<GiteaPreviewReporterShape['setCommitStatus']> {
            return Effect.gen({ self: this }, function* () {
                const account = yield* this.resolvedAccountFor(
                    input.repositoryUrl
                )
                if (account === null) {
                    return yield* Effect.fail(
                        new GiteaPreviewReporterError(
                            'No active Gitea account matches the pull request repository URL.'
                        )
                    )
                }
                yield* this.pushCommitStatus(account, input)
            })
        }

        upsertPullRequestComment(
            input: GiteaPullRequestCommentInput
        ): ReturnType<GiteaPreviewReporterShape['upsertPullRequestComment']> {
            return Effect.gen({ self: this }, function* () {
                const account = yield* this.resolvedAccountFor(
                    input.repositoryUrl
                )
                if (account === null) {
                    return yield* Effect.fail(
                        new GiteaPreviewReporterError(
                            'No active Gitea account matches the pull request repository URL.'
                        )
                    )
                }
                yield* this.upsertNoteFor(account, input)
            })
        }
    }
}

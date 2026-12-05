/**
 * Report a preview outcome back to GitLab: a commit status on the merge request's head commit
 * and one note carrying the preview URL / outcome.
 *
 * The dispatcher calls this AFTER it has an answer and recovers a failure: a GitLab hiccup must
 * never turn a dispatched webhook into an error. The token travels only in the `PRIVATE-TOKEN`
 * header — it is never put in a URL, a result, an error message or a log line.
 */
import { Context, Effect } from 'effect'
import z from 'zod/v4'

import type { RequirementsOf } from '@n0safe-labs/effect-core'

import {
    GitlabAppsStore,
    type GitlabAppsStoreShape,
} from '../repositories/gitlab-apps.repository'

/** The note marker: the one note the bot edits in place. */
export const GITLAB_NOTE_MARKER = '<!-- deployer-preview -->'

/** The status name GitLab shows for the preview gate. */
export const GITLAB_STATUS_NAME = 'deployer/preview'

const DEFAULT_TIMEOUT_MS = 10_000
const USER_AGENT = 'deployer-gitlab-provider/1.0'
/** One page is enough to find the bot's own note; an MR thread is not enumerated. */
const NOTE_PAGE_SIZE = 100

export type GitlabPreviewReportState = 'pending' | 'success' | 'failed'

/** `removed` only edits the note: a closed/merged MR gets no new commit status. */
export type GitlabPreviewOutcome = GitlabPreviewReportState | 'removed'

/** A typed GitLab failure. `status` is GitLab's HTTP status when there was one. */
export class GitlabPreviewReporterError extends Error {
    constructor(
        message: string,
        readonly status: number | null = null
    ) {
        super(message)
        this.name = 'GitlabPreviewReporterError'
    }
}

export type GitlabPreviewReport = {
    /** The project's web URL, as the webhook payload carries it. */
    projectUrl: string
    /** The project-scoped merge request number (`object_attributes.iid`). */
    iid: number
    /** The MR head the status attaches to. */
    commitSha: string
    outcome: GitlabPreviewOutcome
    /** One line: what happened (`Preview ready`, `Preview removed (merge)`, …). */
    description: string
    /** The preview URL, when one exists. A scheme-less host gets `https://`. */
    previewUrl?: string | null
}

export type GitlabCommitStatusInput = {
    projectUrl: string
    commitSha: string
    state: GitlabPreviewReportState
    description: string
    targetUrl?: string | null
}

export type GitlabMergeRequestNoteInput = {
    projectUrl: string
    iid: number
    commitSha: string
    outcome: GitlabPreviewOutcome
    description: string
    previewUrl?: string | null
}

export type GitlabPreviewReporterShape = {
    readonly report: (
        input: GitlabPreviewReport
    ) => Effect.Effect<
        { reported: boolean },
        GitlabPreviewReporterError,
        GitlabAppsStore | RequirementsOf<GitlabAppsStoreShape>
    >
    readonly setCommitStatus: (
        input: GitlabCommitStatusInput
    ) => Effect.Effect<
        void,
        GitlabPreviewReporterError,
        GitlabAppsStore | RequirementsOf<GitlabAppsStoreShape>
    >
    readonly upsertMergeRequestNote: (
        input: GitlabMergeRequestNoteInput
    ) => Effect.Effect<
        void,
        GitlabPreviewReporterError,
        GitlabAppsStore | RequirementsOf<GitlabAppsStoreShape>
    >
}

export type GitlabPreviewReporterConfig = {
    /** Test seam: a fake GitLab API. Production leaves it undefined. */
    readonly fetchImpl?: typeof fetch
    readonly timeoutMs?: number
}

/** The resolved account plus the project path its API calls are addressed by. */
type ResolvedAccount = {
    readonly url: string
    readonly token: string
    readonly projectPath: string
}

type RequestMethod = 'GET' | 'POST' | 'PUT'

type GitlabRequest = {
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

const ICON: Record<GitlabPreviewOutcome, string> = {
    pending: '⏳',
    success: '✅',
    failed: '❌',
    removed: '🗑️',
}

const TITLE: Record<GitlabPreviewOutcome, string> = {
    pending: 'Preview deploying',
    success: 'Preview ready',
    failed: 'Preview failed',
    removed: 'Preview removed',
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
 * The project path relative to the account's instance root: `group/subgroup/project`.
 * Segments are decoded so `%20` in a web URL is not encoded twice when the API path is built.
 * A project outside the account's origin/path (or the account root itself) answers null.
 */
export function projectPathUnderAccount(
    projectUrl: string,
    accountUrl: string
): string | null {
    let project: URL
    let account: URL
    try {
        project = new URL(projectUrl.trim())
        account = new URL(accountUrl.trim())
    } catch {
        return null
    }
    if (!isHttpUrl(project.href) || !isHttpUrl(account.href)) return null
    if (project.origin !== account.origin) return null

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
    const projectSegments = segmentsOf(project.pathname)
    const accountSegments = segmentsOf(account.pathname)
    if (projectSegments === null || accountSegments === null) return null
    if (accountSegments.length > projectSegments.length) return null
    for (let index = 0; index < accountSegments.length; index += 1) {
        if (projectSegments[index] !== accountSegments[index]) return null
    }
    const relative = projectSegments.slice(accountSegments.length)
    return relative.length === 0 ? null : relative.join('/')
}

/** A preview host without a scheme is still an https URL in GitLab. */
function previewUrlOf(value: string | null | undefined): string | null {
    if (!value) return null
    const trimmed = value.trim()
    if (trimmed === '') return null
    const candidate = /^https?:\/\//i.test(trimmed)
        ? trimmed
        : `https://${trimmed}`
    return isHttpUrl(candidate) ? candidate : null
}

function noteBody(input: GitlabMergeRequestNoteInput): string {
    const lines = [
        GITLAB_NOTE_MARKER,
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

/** GitLab's API base is the account URL plus `/api/v4`; no other instance is contacted. */
function apiBase(accountUrl: string): string {
    if (!isHttpUrl(accountUrl)) {
        throw new GitlabPreviewReporterError(
            'The GitLab account URL is not an http(s) URL.'
        )
    }
    const url = new URL(accountUrl.trim())
    return `${url.origin}${url.pathname.replace(/\/+$/, '')}`
}

/**
 * One bounded JSON request. The abort timer covers the body read as well as the headers, and
 * every failure becomes a `GitlabPreviewReporterError` that carries a status but never the token.
 */
async function requestJson(
    fetchImpl: typeof fetch,
    timeoutMs: number,
    account: ResolvedAccount,
    request: GitlabRequest
): Promise<unknown> {
    const url = `${apiBase(account.url)}/api/v4${request.path}`
    const controller = new AbortController()
    const timer = setTimeout(() => {
        controller.abort()
    }, timeoutMs)
    try {
        const response = await fetchImpl(url, {
            method: request.method,
            headers: {
                accept: 'application/json',
                'PRIVATE-TOKEN': account.token,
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
            throw new GitlabPreviewReporterError(
                `GitLab answered HTTP ${String(response.status)}.`,
                response.status
            )
        }
        if (response.status === 204) return null

        const text = await response.text()
        if (text.trim() === '') return null
        try {
            return JSON.parse(text) as unknown
        } catch {
            throw new GitlabPreviewReporterError(
                'GitLab returned a response that is not JSON.',
                response.status
            )
        }
    } catch (cause) {
        if (cause instanceof GitlabPreviewReporterError) throw cause
        if (cause instanceof Error && cause.name === 'AbortError') {
            throw new GitlabPreviewReporterError(
                `GitLab did not answer within ${String(timeoutMs)}ms.`
            )
        }
        throw new GitlabPreviewReporterError('GitLab could not be reached.')
    } finally {
        clearTimeout(timer)
    }
}

/** Tag and implementation together: the tag is the contract, `live` the one implementation. */
export class GitlabPreviewReporter extends Context.Service<
    GitlabPreviewReporter,
    GitlabPreviewReporterShape
>()('fleet/GitlabPreviewReporter') {
    static readonly live = class GitlabPreviewReporterImpl implements GitlabPreviewReporterShape {
        private readonly fetchImpl: typeof fetch
        private readonly timeoutMs: number

        constructor(config: GitlabPreviewReporterConfig = {}) {
            this.fetchImpl = config.fetchImpl ?? fetch
            this.timeoutMs = config.timeoutMs ?? DEFAULT_TIMEOUT_MS
        }

        /** Resolve the account and the API project path, or null when none matches. */
        private resolvedAccountFor(
            projectUrl: string
        ): Effect.Effect<
            ResolvedAccount | null,
            GitlabPreviewReporterError,
            GitlabAppsStore | RequirementsOf<GitlabAppsStoreShape>
        > {
            return Effect.gen(function* () {
                const store = yield* GitlabAppsStore
                // A database failure must not surface its query/params (which include the
                // decrypted token) to a log line; answer one stable message instead.
                const account = yield* store
                    .findAccountForProjectUrl(projectUrl)
                    .pipe(
                        Effect.catch(() =>
                            Effect.fail(
                                new GitlabPreviewReporterError(
                                    'Could not read the GitLab account for this project.'
                                )
                            )
                        )
                    )
                if (!account) return null
                const projectPath = projectPathUnderAccount(
                    projectUrl,
                    account.url
                )
                if (projectPath === null) return null
                return {
                    url: account.url,
                    token: account.accessToken,
                    projectPath,
                }
            })
        }

        private call(
            account: ResolvedAccount,
            request: GitlabRequest
        ): Effect.Effect<unknown, GitlabPreviewReporterError> {
            return Effect.tryPromise({
                try: () =>
                    requestJson(
                        this.fetchImpl,
                        this.timeoutMs,
                        account,
                        request
                    ),
                catch: (cause) =>
                    cause instanceof GitlabPreviewReporterError
                        ? cause
                        : new GitlabPreviewReporterError(
                              'GitLab could not be reached.'
                          ),
            })
        }

        private pushCommitStatus(
            account: ResolvedAccount,
            input: GitlabCommitStatusInput
        ): Effect.Effect<void, GitlabPreviewReporterError> {
            const targetUrl = previewUrlOf(input.targetUrl)
            return this.call(account, {
                method: 'POST',
                path: `/projects/${encodeURIComponent(
                    account.projectPath
                )}/statuses/${encodeURIComponent(input.commitSha)}`,
                body: {
                    state: input.state,
                    name: GITLAB_STATUS_NAME,
                    description: input.description,
                    ...(targetUrl === null ? {} : { target_url: targetUrl }),
                },
            }).pipe(Effect.asVoid)
        }

        private upsertNoteFor(
            account: ResolvedAccount,
            input: GitlabMergeRequestNoteInput
        ): Effect.Effect<void, GitlabPreviewReporterError> {
            return Effect.gen({ self: this }, function* () {
                const base = `/projects/${encodeURIComponent(
                    account.projectPath
                )}/merge_requests/${encodeURIComponent(String(input.iid))}`
                const listed = yield* this.call(account, {
                    method: 'GET',
                    path: `${base}/notes?per_page=${String(
                        NOTE_PAGE_SIZE
                    )}&sort=desc`,
                })
                const notes = noteListSchema.safeParse(listed)
                if (!notes.success) {
                    return yield* Effect.fail(
                        new GitlabPreviewReporterError(
                            'GitLab returned an unexpected notes response.'
                        )
                    )
                }
                const previous = notes.data.find((note) =>
                    note.body.includes(GITLAB_NOTE_MARKER)
                )
                const body = noteBody(input)
                if (previous !== undefined) {
                    yield* this.call(account, {
                        method: 'PUT',
                        path: `${base}/notes/${encodeURIComponent(
                            String(previous.id)
                        )}`,
                        body: { body },
                    })
                    return
                }
                yield* this.call(account, {
                    method: 'POST',
                    path: `${base}/notes`,
                    body: { body },
                })
            })
        }

        report(
            input: GitlabPreviewReport
        ): ReturnType<GitlabPreviewReporterShape['report']> {
            return Effect.gen({ self: this }, function* () {
                const account = yield* this.resolvedAccountFor(input.projectUrl)
                if (account === null) {
                    yield* Effect.logWarning(
                        `GitLab preview report skipped for MR !${String(
                            input.iid
                        )}: no active account matches ${input.projectUrl}`
                    )
                    return { reported: false }
                }

                if (input.outcome !== 'removed') {
                    yield* this.pushCommitStatus(account, {
                        projectUrl: input.projectUrl,
                        commitSha: input.commitSha,
                        state: input.outcome,
                        description: input.description,
                        targetUrl: input.previewUrl ?? null,
                    })
                }
                yield* this.upsertNoteFor(account, {
                    projectUrl: input.projectUrl,
                    iid: input.iid,
                    commitSha: input.commitSha,
                    outcome: input.outcome,
                    description: input.description,
                    previewUrl: input.previewUrl ?? null,
                })
                return { reported: true }
            })
        }

        setCommitStatus(
            input: GitlabCommitStatusInput
        ): ReturnType<GitlabPreviewReporterShape['setCommitStatus']> {
            return Effect.gen({ self: this }, function* () {
                const account = yield* this.resolvedAccountFor(input.projectUrl)
                if (account === null) {
                    return yield* Effect.fail(
                        new GitlabPreviewReporterError(
                            'No active GitLab account matches the merge request project URL.'
                        )
                    )
                }
                yield* this.pushCommitStatus(account, input)
            })
        }

        upsertMergeRequestNote(
            input: GitlabMergeRequestNoteInput
        ): ReturnType<GitlabPreviewReporterShape['upsertMergeRequestNote']> {
            return Effect.gen({ self: this }, function* () {
                const account = yield* this.resolvedAccountFor(input.projectUrl)
                if (account === null) {
                    return yield* Effect.fail(
                        new GitlabPreviewReporterError(
                            'No active GitLab account matches the merge request project URL.'
                        )
                    )
                }
                yield* this.upsertNoteFor(account, input)
            })
        }
    }
}

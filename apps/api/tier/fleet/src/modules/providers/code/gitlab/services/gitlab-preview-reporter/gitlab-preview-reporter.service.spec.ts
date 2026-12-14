import { Effect } from 'effect'
import { describe, expect, it, vi } from 'vitest'

import type { RequirementsOf } from '@n0safe-labs/effect-core'

import {
    GitlabAppsStore,
    type GitlabAppsStoreShape,
} from '../../repositories/gitlab-apps.repository'

import {
    GITLAB_NOTE_MARKER,
    GITLAB_STATUS_NAME,
    GitlabPreviewReporter,
    GitlabPreviewReporterError,
    projectPathUnderAccount,
} from './gitlab-preview-reporter.service'

type FetchInput = Parameters<typeof fetch>[0]

/** The reporter's own collaborators; a spec provides the store and never reaches the database. */
type ReporterRequirements =
    GitlabAppsStore | RequirementsOf<GitlabAppsStoreShape>

type RecordedCall = {
    url: URL
    method: string
    headers: Record<string, string>
    body: string | null
}

const ACCOUNT = {
    id: 'acct-1',
    url: 'https://gitlab.example.com',
    accessToken: 'glpat-secret-token',
}

const PROJECT_URL = 'https://gitlab.example.com/acme/app'

const SHA = 'c5f3a1b2c3d4e5f60718293a4b5c6d7e8f901234'

function urlOf(input: FetchInput | undefined): string {
    if (typeof input === 'string') return input
    if (input instanceof URL) return input.href
    return input?.url ?? ''
}

function fakeFetch(
    respond: (call: RecordedCall) => Response | Promise<Response>
) {
    const calls: RecordedCall[] = []
    const impl = vi.fn((input: FetchInput, init?: RequestInit) => {
        const url = new URL(urlOf(input))
        const headers = Object.fromEntries(new Headers(init?.headers).entries())
        const call: RecordedCall = {
            url,
            method: init?.method ?? 'GET',
            headers,
            body: typeof init?.body === 'string' ? init.body : null,
        }
        calls.push(call)
        return Promise.resolve(respond(call))
    })
    return { fetchImpl: impl as unknown as typeof fetch, calls }
}

function json(body: unknown, status = 200): Response {
    return new Response(JSON.stringify(body), {
        status,
        headers: { 'content-type': 'application/json' },
    })
}

function makeReporter(
    fetchImpl: typeof fetch,
    timeoutMs = 100
): InstanceType<typeof GitlabPreviewReporter.live> {
    return new GitlabPreviewReporter.live({ fetchImpl, timeoutMs })
}

function storeWith(
    account: typeof ACCOUNT | null = ACCOUNT
): GitlabAppsStoreShape {
    return {
        findAccountForProjectUrl: vi.fn((_url: string) =>
            Effect.succeed(account)
        ),
    } as unknown as GitlabAppsStoreShape
}

function run<A, E>(
    effect: Effect.Effect<A, E, ReporterRequirements>,
    account: typeof ACCOUNT | null = ACCOUNT
): Promise<A> {
    return Effect.runPromise(
        effect.pipe(
            Effect.provideService(GitlabAppsStore, storeWith(account))
        ) as Effect.Effect<A, E>
    )
}

function runFailure<A>(
    effect: Effect.Effect<A, GitlabPreviewReporterError, ReporterRequirements>,
    account: typeof ACCOUNT | null = ACCOUNT
): Promise<GitlabPreviewReporterError> {
    return Effect.runPromise(
        Effect.flip(
            effect.pipe(
                Effect.provideService(GitlabAppsStore, storeWith(account))
            )
        ) as Effect.Effect<GitlabPreviewReporterError>
    )
}

describe('GitlabPreviewReporter', () => {
    it('creates the marked note when the merge request has none', async () => {
        const { fetchImpl, calls } = fakeFetch((call) =>
            call.method === 'GET' ? json([]) : json({ id: 11 }, 201)
        )
        const reporter = makeReporter(fetchImpl)

        const result = await run(
            reporter.report({
                projectUrl: PROJECT_URL,
                iid: 7,
                commitSha: SHA,
                outcome: 'success',
                description: 'Preview created',
                previewUrl: 'preview-pr-7.example.com',
            })
        )

        expect(result).toEqual({ reported: true })
        expect(
            calls.map((call) => `${call.method} ${call.url.pathname}`)
        ).toEqual([
            `POST /api/v4/projects/acme%2Fapp/statuses/${SHA}`,
            'GET /api/v4/projects/acme%2Fapp/merge_requests/7/notes',
            'POST /api/v4/projects/acme%2Fapp/merge_requests/7/notes',
        ])
        const note = JSON.parse(calls[2]?.body ?? '{}') as { body: string }
        expect(note.body).toContain(GITLAB_NOTE_MARKER)
        expect(note.body).toContain('Preview created')
        expect(note.body).toContain('https://preview-pr-7.example.com')
    })

    it('updates the existing marked note instead of creating another', async () => {
        const { fetchImpl, calls } = fakeFetch((call) =>
            call.method === 'GET'
                ? json([{ id: 42, body: `${GITLAB_NOTE_MARKER}\nold body` }])
                : json({ id: 42 })
        )
        const reporter = makeReporter(fetchImpl)

        await run(
            reporter.report({
                projectUrl: PROJECT_URL,
                iid: 7,
                commitSha: SHA,
                outcome: 'success',
                description: 'Preview updated',
                previewUrl: 'preview-pr-7.example.com',
            })
        )

        const noteCalls = calls.filter((call) =>
            call.url.pathname.includes('/notes')
        )
        expect(noteCalls.map((call) => call.method)).toEqual(['GET', 'PUT'])
        expect(noteCalls[1]?.url.pathname).toBe(
            '/api/v4/projects/acme%2Fapp/merge_requests/7/notes/42'
        )
    })

    it('encodes nested project paths and the merge request iid', async () => {
        const account = {
            ...ACCOUNT,
            url: 'https://gitlab.example.com/gitlab',
        }
        const projectUrl =
            'https://gitlab.example.com/gitlab/acme/platform/my%20app'
        const { fetchImpl, calls } = fakeFetch(() => json([]))
        const reporter = makeReporter(fetchImpl)

        await run(
            reporter.upsertMergeRequestNote({
                projectUrl,
                iid: 12,
                commitSha: SHA,
                outcome: 'success',
                description: 'Preview created',
            }),
            account
        )

        expect(projectPathUnderAccount(projectUrl, account.url)).toBe(
            'acme/platform/my app'
        )
        expect(calls[0]?.url.pathname).toBe(
            '/gitlab/api/v4/projects/acme%2Fplatform%2Fmy%20app/merge_requests/12/notes'
        )
    })

    it('posts pending, success and failed statuses for the MR head', async () => {
        for (const state of ['pending', 'success', 'failed'] as const) {
            const { fetchImpl, calls } = fakeFetch(() => json({ id: 1 }, 201))
            const reporter = makeReporter(fetchImpl)

            await run(
                reporter.setCommitStatus({
                    projectUrl: PROJECT_URL,
                    commitSha: SHA,
                    state,
                    description: `Deployer preview is ${state}`,
                    targetUrl: 'preview-pr-7.example.com',
                })
            )

            expect(calls[0]?.url.pathname).toBe(
                `/api/v4/projects/acme%2Fapp/statuses/${SHA}`
            )
            expect(JSON.parse(calls[0]?.body ?? '{}')).toEqual({
                state,
                name: GITLAB_STATUS_NAME,
                description: `Deployer preview is ${state}`,
                target_url: 'https://preview-pr-7.example.com',
            })
        }
    })

    it('sends the stored token only in the PRIVATE-TOKEN header', async () => {
        const { fetchImpl, calls } = fakeFetch(() => json({ id: 1 }, 201))
        const reporter = makeReporter(fetchImpl)

        await run(
            reporter.setCommitStatus({
                projectUrl: PROJECT_URL,
                commitSha: SHA,
                state: 'success',
                description: 'Preview created',
            })
        )

        expect(calls[0]?.headers['private-token']).toBe(ACCOUNT.accessToken)
        expect(calls[0]?.url.toString()).not.toContain(ACCOUNT.accessToken)
        expect(calls[0]?.body ?? '').not.toContain(ACCOUNT.accessToken)
    })

    it.each([401, 404, 500])(
        'fails with HTTP %i without leaking the token',
        async (status) => {
            const { fetchImpl } = fakeFetch(() => new Response('', { status }))
            const reporter = makeReporter(fetchImpl)

            const error = await runFailure(
                reporter.setCommitStatus({
                    projectUrl: PROJECT_URL,
                    commitSha: SHA,
                    state: 'failed',
                    description: 'Preview failed',
                })
            )

            expect(error).toBeInstanceOf(GitlabPreviewReporterError)
            expect(error.status).toBe(status)
            expect(error.message).toContain(`HTTP ${String(status)}`)
            expect(error.message).not.toContain(ACCOUNT.accessToken)
        }
    )

    it('does not hang when GitLab stops answering', async () => {
        const fetchImpl = vi.fn(
            (_input: FetchInput, init?: RequestInit) =>
                new Promise<Response>((_resolve, reject) => {
                    init?.signal?.addEventListener('abort', () => {
                        // The native timeout aborts with its own `TimeoutError`; the
                        // reporter must classify that, not a hand-made `AbortError`.
                        const reason: unknown = init.signal?.reason
                        reject(
                            reason instanceof Error
                                ? reason
                                : new Error('aborted')
                        )
                    })
                })
        )
        const reporter = makeReporter(fetchImpl as unknown as typeof fetch, 5)

        const error = await runFailure(
            reporter.setCommitStatus({
                projectUrl: PROJECT_URL,
                commitSha: SHA,
                state: 'pending',
                description: 'Preview deploying',
            })
        )

        expect(error.message).toContain('did not answer within 5ms')
    })

    it('edits the note to removed without posting a commit status', async () => {
        const { fetchImpl, calls } = fakeFetch((call) =>
            call.method === 'GET'
                ? json([{ id: 42, body: `${GITLAB_NOTE_MARKER}\nold body` }])
                : json({ id: 42 })
        )
        const reporter = makeReporter(fetchImpl)

        await run(
            reporter.report({
                projectUrl: PROJECT_URL,
                iid: 7,
                commitSha: SHA,
                outcome: 'removed',
                description: 'Preview removed (merge)',
            })
        )

        expect(
            calls.some((call) => call.url.pathname.includes('/statuses/'))
        ).toBe(false)
        const update = calls.find((call) => call.method === 'PUT')
        expect(update).toBeDefined()
        const body = JSON.parse(update?.body ?? '{}') as { body: string }
        expect(body.body).toContain('Preview removed')
        expect(body.body).not.toContain('**Preview:**')
    })

    it('skips reporting when no active account matches the project URL', async () => {
        const { fetchImpl, calls } = fakeFetch(() => json([]))
        const reporter = makeReporter(fetchImpl)

        const result = await run(
            reporter.report({
                projectUrl: PROJECT_URL,
                iid: 7,
                commitSha: SHA,
                outcome: 'success',
                description: 'Preview created',
            }),
            null
        )

        expect(result).toEqual({ reported: false })
        expect(calls).toHaveLength(0)
    })
})

import { Effect } from 'effect'
import { describe, expect, it, vi } from 'vitest'

import type { RequirementsOf } from '@n0safe-labs/effect-core'

import {
    GiteaAppsStore,
    type GiteaAppsStoreShape,
} from '../../repositories/gitea-apps.repository'

import {
    GITEA_NOTE_MARKER,
    GITEA_STATUS_NAME,
    GiteaPreviewReporter,
    GiteaPreviewReporterError,
    repositoryUnderAccount,
} from './gitea-preview-reporter.service'

type FetchInput = Parameters<typeof fetch>[0]

/** The reporter's own collaborators; a spec provides the store and never reaches the database. */
type ReporterRequirements = GiteaAppsStore | RequirementsOf<GiteaAppsStoreShape>

type RecordedCall = {
    url: URL
    method: string
    headers: Record<string, string>
    body: string | null
}

const ACCOUNT = {
    id: 'acct-1',
    url: 'https://gitea.example.com',
    accessToken: 'gitea-secret-token',
}

const REPOSITORY_URL = 'https://gitea.example.com/acme/app'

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
): InstanceType<typeof GiteaPreviewReporter.live> {
    return new GiteaPreviewReporter.live({ fetchImpl, timeoutMs })
}

function storeWith(
    account: typeof ACCOUNT | null = ACCOUNT
): GiteaAppsStoreShape {
    return {
        findAccountForRepositoryUrl: vi.fn((_url: string) =>
            Effect.succeed(account)
        ),
    } as unknown as GiteaAppsStoreShape
}

function run<A, E>(
    effect: Effect.Effect<A, E, ReporterRequirements>,
    account: typeof ACCOUNT | null = ACCOUNT
): Promise<A> {
    return Effect.runPromise(
        effect.pipe(
            Effect.provideService(GiteaAppsStore, storeWith(account))
        ) as Effect.Effect<A, E>
    )
}

function runFailure<A>(
    effect: Effect.Effect<A, GiteaPreviewReporterError, ReporterRequirements>,
    account: typeof ACCOUNT | null = ACCOUNT
): Promise<GiteaPreviewReporterError> {
    return Effect.runPromise(
        Effect.flip(
            effect.pipe(
                Effect.provideService(GiteaAppsStore, storeWith(account))
            )
        ) as Effect.Effect<GiteaPreviewReporterError>
    )
}

describe('GiteaPreviewReporter', () => {
    it('creates the marked note when the pull request has none', async () => {
        const { fetchImpl, calls } = fakeFetch((call) =>
            call.method === 'GET' ? json([]) : json({ id: 11 }, 201)
        )
        const reporter = makeReporter(fetchImpl)

        const result = await run(
            reporter.report({
                repositoryUrl: REPOSITORY_URL,
                prNumber: 7,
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
            `POST /api/v1/repos/acme/app/statuses/${SHA}`,
            'GET /api/v1/repos/acme/app/issues/7/comments',
            'POST /api/v1/repos/acme/app/issues/7/comments',
        ])
        const status = JSON.parse(calls[0]?.body ?? '{}') as {
            context: string
            state: string
            description: string
            target_url: string
        }
        expect(status).toEqual({
            context: GITEA_STATUS_NAME,
            state: 'success',
            description: 'Preview created',
            target_url: 'https://preview-pr-7.example.com',
        })
        const note = JSON.parse(calls[2]?.body ?? '{}') as { body: string }
        expect(note.body).toContain(GITEA_NOTE_MARKER)
        expect(note.body).toContain('Preview created')
        expect(note.body).toContain('https://preview-pr-7.example.com')
    })

    it('updates the existing marked note instead of creating another', async () => {
        const { fetchImpl, calls } = fakeFetch((call) =>
            call.method === 'GET'
                ? json([{ id: 42, body: `${GITEA_NOTE_MARKER}\nold body` }])
                : json({ id: 42 })
        )
        const reporter = makeReporter(fetchImpl)

        await run(
            reporter.report({
                repositoryUrl: REPOSITORY_URL,
                prNumber: 7,
                commitSha: SHA,
                outcome: 'success',
                description: 'Preview updated',
                previewUrl: 'preview-pr-7.example.com',
            })
        )

        const noteCalls = calls.filter((call) =>
            call.url.pathname.includes('/comments')
        )
        expect(noteCalls.map((call) => call.method)).toEqual(['GET', 'PATCH'])
        expect(noteCalls[1]?.url.pathname).toBe(
            '/api/v1/repos/acme/app/issues/comments/42'
        )
    })

    it('encodes nested paths and a repository name with a space', async () => {
        const account = {
            ...ACCOUNT,
            url: 'https://gitea.example.com/gitea',
        }
        const repositoryUrl = 'https://gitea.example.com/gitea/acme/my%20app'
        const { fetchImpl, calls } = fakeFetch(() => json([]))
        const reporter = makeReporter(fetchImpl)

        await run(
            reporter.upsertPullRequestComment({
                repositoryUrl,
                prNumber: 12,
                commitSha: SHA,
                outcome: 'success',
                description: 'Preview created',
            }),
            account
        )

        expect(repositoryUnderAccount(repositoryUrl, account.url)).toEqual({
            owner: 'acme',
            repo: 'my app',
        })
        expect(calls[0]?.url.pathname).toBe(
            '/gitea/api/v1/repos/acme/my%20app/issues/12/comments'
        )
    })

    it('encodes the commit sha in the status path', async () => {
        const { fetchImpl, calls } = fakeFetch(() => json({ id: 1 }, 201))
        const reporter = makeReporter(fetchImpl)

        await run(
            reporter.setCommitStatus({
                repositoryUrl: REPOSITORY_URL,
                commitSha: 'branch/with spaces',
                state: 'success',
                description: 'Preview created',
            })
        )

        expect(calls[0]?.url.pathname).toBe(
            '/api/v1/repos/acme/app/statuses/branch%2Fwith%20spaces'
        )
    })

    it('posts pending, success and failed statuses for the PR head', async () => {
        for (const state of ['pending', 'success', 'failed'] as const) {
            const { fetchImpl, calls } = fakeFetch(() => json({ id: 1 }, 201))
            const reporter = makeReporter(fetchImpl)

            await run(
                reporter.setCommitStatus({
                    repositoryUrl: REPOSITORY_URL,
                    commitSha: SHA,
                    state,
                    description: `Deployer preview is ${state}`,
                    targetUrl: 'preview-pr-7.example.com',
                })
            )

            expect(calls[0]?.url.pathname).toBe(
                `/api/v1/repos/acme/app/statuses/${SHA}`
            )
            expect(JSON.parse(calls[0]?.body ?? '{}')).toEqual({
                context: GITEA_STATUS_NAME,
                // Gitea's own state vocabulary: `failed` is called `failure`.
                state: state === 'failed' ? 'failure' : state,
                description: `Deployer preview is ${state}`,
                target_url: 'https://preview-pr-7.example.com',
            })
        }
    })

    it('omits target_url when a failure has no preview URL', async () => {
        const { fetchImpl, calls } = fakeFetch(() => json({ id: 1 }, 201))
        const reporter = makeReporter(fetchImpl)

        await run(
            reporter.setCommitStatus({
                repositoryUrl: REPOSITORY_URL,
                commitSha: SHA,
                state: 'failed',
                description: 'Preview failed',
            })
        )

        expect(JSON.parse(calls[0]?.body ?? '{}')).toEqual({
            context: GITEA_STATUS_NAME,
            state: 'failure',
            description: 'Preview failed',
        })
    })

    it('sends the stored token only in the Authorization header', async () => {
        const { fetchImpl, calls } = fakeFetch(() => json({ id: 1 }, 201))
        const reporter = makeReporter(fetchImpl)

        await run(
            reporter.setCommitStatus({
                repositoryUrl: REPOSITORY_URL,
                commitSha: SHA,
                state: 'success',
                description: 'Preview created',
            })
        )

        expect(calls[0]?.headers.authorization).toBe(
            `token ${ACCOUNT.accessToken}`
        )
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
                    repositoryUrl: REPOSITORY_URL,
                    commitSha: SHA,
                    state: 'failed',
                    description: 'Preview failed',
                })
            )

            expect(error).toBeInstanceOf(GiteaPreviewReporterError)
            expect(error.status).toBe(status)
            expect(error.message).toContain(`HTTP ${String(status)}`)
            expect(error.message).not.toContain(ACCOUNT.accessToken)
        }
    )

    it('does not hang when Gitea stops answering', async () => {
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
                repositoryUrl: REPOSITORY_URL,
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
                ? json([{ id: 42, body: `${GITEA_NOTE_MARKER}\nold body` }])
                : json({ id: 42 })
        )
        const reporter = makeReporter(fetchImpl)

        await run(
            reporter.report({
                repositoryUrl: REPOSITORY_URL,
                prNumber: 7,
                commitSha: SHA,
                outcome: 'removed',
                description: 'Preview removed (merge)',
            })
        )

        expect(
            calls.some((call) => call.url.pathname.includes('/statuses/'))
        ).toBe(false)
        const update = calls.find((call) => call.method === 'PATCH')
        expect(update).toBeDefined()
        const body = JSON.parse(update?.body ?? '{}') as { body: string }
        expect(body.body).toContain('Preview removed')
        expect(body.body).not.toContain('**Preview:**')
    })

    it('rejects a response that is not a comment list', async () => {
        const { fetchImpl } = fakeFetch(() => json({ not: 'an array' }))
        const reporter = makeReporter(fetchImpl)

        const error = await runFailure(
            reporter.upsertPullRequestComment({
                repositoryUrl: REPOSITORY_URL,
                prNumber: 7,
                commitSha: SHA,
                outcome: 'success',
                description: 'Preview created',
            })
        )

        expect(error.message).toContain('unexpected comments response')
    })

    it('skips reporting when no active account matches the repository URL', async () => {
        const { fetchImpl, calls } = fakeFetch(() => json([]))
        const reporter = makeReporter(fetchImpl)

        const result = await run(
            reporter.report({
                repositoryUrl: REPOSITORY_URL,
                prNumber: 7,
                commitSha: SHA,
                outcome: 'success',
                description: 'Preview created',
            }),
            null
        )

        expect(result).toEqual({ reported: false })
        expect(calls).toHaveLength(0)
    })

    it('fails a direct status call when no account matches', async () => {
        const { fetchImpl, calls } = fakeFetch(() => json([]))
        const reporter = makeReporter(fetchImpl)

        const error = await runFailure(
            reporter.setCommitStatus({
                repositoryUrl: REPOSITORY_URL,
                commitSha: SHA,
                state: 'success',
                description: 'Preview created',
            }),
            null
        )

        expect(error).toBeInstanceOf(GiteaPreviewReporterError)
        expect(error.message).toContain('No active Gitea account')
        expect(calls).toHaveLength(0)
    })
})

import { Effect } from 'effect'
import { describe, expect, it, vi } from 'vitest'

import type { RequirementsOf } from '@n0safe-labs/effect-core'

import {
    BitbucketAppsStore,
    type BitbucketAppsStoreShape,
} from '../../repositories/bitbucket-apps.repository'

import {
    BITBUCKET_COMMENT_MARKER,
    BITBUCKET_STATUS_KEY,
    BITBUCKET_STATUS_NAME,
    BitbucketPreviewReporter,
    BitbucketPreviewReporterError,
    repositoryUnderWorkspace,
} from './bitbucket-preview-reporter.service'

type FetchInput = Parameters<typeof fetch>[0]

/** The reporter's own collaborators; a spec provides the store and never reaches the database. */
type ReporterRequirements =
    BitbucketAppsStore | RequirementsOf<BitbucketAppsStoreShape>

type RecordedCall = {
    url: URL
    method: string
    headers: Record<string, string>
    body: string | null
}

type Account = {
    id: string
    workspace: string
    username: string | null
    authType: string
    accessToken: string
}

const ACCOUNT: Account = {
    id: 'acct-1',
    workspace: 'acme',
    username: 'bot-user',
    authType: 'app_password',
    accessToken: 'bb-secret-token',
}

const REPOSITORY_URL = 'https://bitbucket.org/acme/app'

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
): InstanceType<typeof BitbucketPreviewReporter.live> {
    return new BitbucketPreviewReporter.live({ fetchImpl, timeoutMs })
}

function storeWith(account: Account | null = ACCOUNT): BitbucketAppsStoreShape {
    return {
        findAccountForRepositoryUrl: vi.fn((_url: string) =>
            Effect.succeed(account)
        ),
    } as unknown as BitbucketAppsStoreShape
}

function run<A, E>(
    effect: Effect.Effect<A, E, ReporterRequirements>,
    account: Account | null = ACCOUNT
): Promise<A> {
    return Effect.runPromise(
        effect.pipe(
            Effect.provideService(BitbucketAppsStore, storeWith(account))
        ) as Effect.Effect<A, E>
    )
}

function runFailure<A>(
    effect: Effect.Effect<
        A,
        BitbucketPreviewReporterError,
        ReporterRequirements
    >,
    account: Account | null = ACCOUNT
): Promise<BitbucketPreviewReporterError> {
    return Effect.runPromise(
        Effect.flip(
            effect.pipe(
                Effect.provideService(BitbucketAppsStore, storeWith(account))
            )
        ) as Effect.Effect<BitbucketPreviewReporterError>
    )
}

describe('BitbucketPreviewReporter', () => {
    it('creates the marked note when the pull request has none', async () => {
        const { fetchImpl, calls } = fakeFetch((call) =>
            call.method === 'GET' ? json({ values: [] }) : json({ id: 11 }, 201)
        )
        const reporter = makeReporter(fetchImpl)

        const result = await run(
            reporter.report({
                repositoryUrl: REPOSITORY_URL,
                pullRequestId: 7,
                commitSha: SHA,
                outcome: 'success',
                sourceBranch: 'feature/checkout',
                description: 'Preview created',
                previewUrl: 'preview-pr-7.example.com',
            })
        )

        expect(result).toEqual({ reported: true })
        expect(
            calls.map((call) => `${call.method} ${call.url.pathname}`)
        ).toEqual([
            `POST /2.0/repositories/acme/app/commit/${SHA}/statuses/build`,
            'GET /2.0/repositories/acme/app/pullrequests/7/comments',
            'POST /2.0/repositories/acme/app/pullrequests/7/comments',
        ])
        expect(JSON.parse(calls[0]?.body ?? '{}')).toEqual({
            key: BITBUCKET_STATUS_KEY,
            name: BITBUCKET_STATUS_NAME,
            state: 'SUCCESSFUL',
            url: 'https://preview-pr-7.example.com',
            description: 'Preview created',
            refname: 'feature/checkout',
        })
        const note = JSON.parse(calls[2]?.body ?? '{}') as {
            content: { raw: string }
        }
        expect(note.content.raw).toContain(BITBUCKET_COMMENT_MARKER)
        expect(note.content.raw).toContain('Preview created')
        expect(note.content.raw).toContain('https://preview-pr-7.example.com')
    })

    it('updates the existing marked note instead of creating another', async () => {
        const { fetchImpl, calls } = fakeFetch((call) =>
            call.method === 'GET'
                ? json({
                      values: [
                          {
                              id: 42,
                              content: {
                                  raw: `${BITBUCKET_COMMENT_MARKER}\nold body`,
                              },
                          },
                      ],
                  })
                : json({ id: 42 })
        )
        const reporter = makeReporter(fetchImpl)

        await run(
            reporter.report({
                repositoryUrl: REPOSITORY_URL,
                pullRequestId: 7,
                commitSha: SHA,
                outcome: 'success',
                description: 'Preview updated',
                previewUrl: 'preview-pr-7.example.com',
            })
        )

        const noteCalls = calls.filter((call) =>
            call.url.pathname.includes('/comments')
        )
        expect(noteCalls.map((call) => call.method)).toEqual(['GET', 'PUT'])
        expect(noteCalls[1]?.url.pathname).toBe(
            '/2.0/repositories/acme/app/pullrequests/7/comments/42'
        )
    })

    it('encodes the workspace, repository id and a repository name with a space', async () => {
        const repositoryUrl = 'https://bitbucket.org/acme/my%20app'
        const { fetchImpl, calls } = fakeFetch(() => json({ values: [] }))
        const reporter = makeReporter(fetchImpl)

        await run(
            reporter.upsertPullRequestComment({
                repositoryUrl,
                pullRequestId: 12,
                commitSha: SHA,
                outcome: 'success',
                description: 'Preview created',
            })
        )

        expect(
            repositoryUnderWorkspace(repositoryUrl, ACCOUNT.workspace)
        ).toEqual({ workspace: 'acme', repo: 'my app' })
        expect(calls[0]?.url.pathname).toBe(
            '/2.0/repositories/acme/my%20app/pullrequests/12/comments'
        )
    })

    it('posts pending, success and failed build statuses for the PR head', async () => {
        for (const state of ['pending', 'success', 'failed'] as const) {
            const { fetchImpl, calls } = fakeFetch(() => json({ id: 1 }, 201))
            const reporter = makeReporter(fetchImpl)

            await run(
                reporter.setCommitStatus({
                    repositoryUrl: REPOSITORY_URL,
                    pullRequestId: 7,
                    commitSha: SHA,
                    state,
                    description: `Deployer preview is ${state}`,
                    targetUrl: 'preview-pr-7.example.com',
                    sourceBranch: 'feature/checkout',
                })
            )

            expect(calls[0]?.url.pathname).toBe(
                `/2.0/repositories/acme/app/commit/${SHA}/statuses/build`
            )
            expect(JSON.parse(calls[0]?.body ?? '{}')).toEqual({
                key: BITBUCKET_STATUS_KEY,
                name: BITBUCKET_STATUS_NAME,
                state:
                    state === 'pending'
                        ? 'INPROGRESS'
                        : state === 'success'
                          ? 'SUCCESSFUL'
                          : 'FAILED',
                url: 'https://preview-pr-7.example.com',
                description: `Deployer preview is ${state}`,
                refname: 'feature/checkout',
            })
        }
    })

    it('targets the pull request page when a failed status has no preview URL', async () => {
        const { fetchImpl, calls } = fakeFetch(() => json({ id: 1 }, 201))
        const reporter = makeReporter(fetchImpl)

        await run(
            reporter.setCommitStatus({
                repositoryUrl: REPOSITORY_URL,
                pullRequestId: 7,
                commitSha: SHA,
                state: 'failed',
                description: 'Preview failed',
            })
        )

        expect(JSON.parse(calls[0]?.body ?? '{}')).toEqual(
            expect.objectContaining({
                url: 'https://bitbucket.org/acme/app/pull-requests/7',
            })
        )
    })

    it('sends an app password only in the Basic Authorization header', async () => {
        const { fetchImpl, calls } = fakeFetch(() => json({ id: 1 }, 201))
        const reporter = makeReporter(fetchImpl)

        await run(
            reporter.setCommitStatus({
                repositoryUrl: REPOSITORY_URL,
                pullRequestId: 7,
                commitSha: SHA,
                state: 'success',
                description: 'Preview created',
            })
        )

        const authorization = calls[0]?.headers.authorization ?? ''
        expect(authorization.startsWith('Basic ')).toBe(true)
        expect(
            Buffer.from(
                authorization.slice('Basic '.length),
                'base64'
            ).toString()
        ).toBe(`bot-user:${ACCOUNT.accessToken}`)
        expect(calls[0]?.url.toString()).not.toContain(ACCOUNT.accessToken)
        expect(calls[0]?.body ?? '').not.toContain(ACCOUNT.accessToken)
    })

    it('uses a Bearer header for an access token account', async () => {
        const account = {
            ...ACCOUNT,
            username: null,
            authType: 'access_token',
        }
        const { fetchImpl, calls } = fakeFetch(() => json({ id: 1 }, 201))
        const reporter = makeReporter(fetchImpl)

        await run(
            reporter.setCommitStatus({
                repositoryUrl: REPOSITORY_URL,
                pullRequestId: 7,
                commitSha: SHA,
                state: 'success',
                description: 'Preview created',
            }),
            account
        )

        expect(calls[0]?.headers.authorization).toBe(
            `Bearer ${account.accessToken}`
        )
        expect(calls[0]?.url.toString()).not.toContain(account.accessToken)
    })

    it.each([401, 404, 500])(
        'fails with HTTP %i without leaking the token',
        async (status) => {
            const { fetchImpl } = fakeFetch(() => new Response('', { status }))
            const reporter = makeReporter(fetchImpl)

            const error = await runFailure(
                reporter.setCommitStatus({
                    repositoryUrl: REPOSITORY_URL,
                    pullRequestId: 7,
                    commitSha: SHA,
                    state: 'failed',
                    description: 'Preview failed',
                })
            )

            expect(error).toBeInstanceOf(BitbucketPreviewReporterError)
            expect(error.status).toBe(status)
            expect(error.message).toContain(`HTTP ${String(status)}`)
            expect(error.message).not.toContain(ACCOUNT.accessToken)
        }
    )

    it('does not hang when Bitbucket stops answering', async () => {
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
                pullRequestId: 7,
                commitSha: SHA,
                state: 'pending',
                description: 'Preview deploying',
            })
        )

        expect(error.message).toContain('did not answer within 5ms')
    })

    it('edits the note to removed without posting a build status', async () => {
        const { fetchImpl, calls } = fakeFetch((call) =>
            call.method === 'GET'
                ? json({
                      values: [
                          {
                              id: 42,
                              content: {
                                  raw: `${BITBUCKET_COMMENT_MARKER}\nold body`,
                              },
                          },
                      ],
                  })
                : json({ id: 42 })
        )
        const reporter = makeReporter(fetchImpl)

        await run(
            reporter.report({
                repositoryUrl: REPOSITORY_URL,
                pullRequestId: 7,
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
        const body = JSON.parse(update?.body ?? '{}') as {
            content: { raw: string }
        }
        expect(body.content.raw).toContain('Preview removed')
        expect(body.content.raw).not.toContain('**Preview:**')
    })

    it('rejects a response that is not a comment page', async () => {
        const { fetchImpl } = fakeFetch(() => json({ not: 'a page' }))
        const reporter = makeReporter(fetchImpl)

        const error = await runFailure(
            reporter.upsertPullRequestComment({
                repositoryUrl: REPOSITORY_URL,
                pullRequestId: 7,
                commitSha: SHA,
                outcome: 'success',
                description: 'Preview created',
            })
        )

        expect(error.message).toContain('unexpected comments response')
    })

    it('skips reporting when no active account matches the repository URL', async () => {
        const { fetchImpl, calls } = fakeFetch(() => json({ values: [] }))
        const reporter = makeReporter(fetchImpl)

        const result = await run(
            reporter.report({
                repositoryUrl: REPOSITORY_URL,
                pullRequestId: 7,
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
        const { fetchImpl, calls } = fakeFetch(() => json({ values: [] }))
        const reporter = makeReporter(fetchImpl)

        const error = await runFailure(
            reporter.setCommitStatus({
                repositoryUrl: REPOSITORY_URL,
                pullRequestId: 7,
                commitSha: SHA,
                state: 'success',
                description: 'Preview created',
            }),
            null
        )

        expect(error).toBeInstanceOf(BitbucketPreviewReporterError)
        expect(error.message).toContain('No active Bitbucket account')
        expect(calls).toHaveLength(0)
    })
})

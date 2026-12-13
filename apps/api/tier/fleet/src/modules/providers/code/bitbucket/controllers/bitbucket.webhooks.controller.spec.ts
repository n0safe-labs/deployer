import '@orpc/effect/extensions/effect'

import { createHmac } from 'node:crypto'

import { Context, Effect } from 'effect'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { effectContext } from '@deployer/nest-effect/testing'
import { callProcedure } from '@deployer/orpc-utils/testing'

import {
    DeploymentTriggerGateway,
    type DeploymentTriggerGatewayShape,
    type TriggerRelayResult,
} from '../../github/services/deployment-trigger/deployment-trigger.gateway'
import {
    BitbucketAppsStore,
    type BitbucketAppsStoreShape,
} from '../repositories/bitbucket-apps.repository'
import {
    BitbucketApi,
    type BitbucketApiShape,
} from '../services/bitbucket-api/bitbucket-api.service'
import {
    BitbucketWebhookDispatchService,
    type BitbucketWebhookDispatchServiceShape,
} from '../services/bitbucket-webhook-dispatch/bitbucket-webhook-dispatch.service'

import { BitbucketWebhooksController } from './bitbucket.webhooks.controller'

const SECRET = 'bitbucket-hook-secret'
const PROJECT_URL = 'https://bitbucket.org/acme/app'

/** Bitbucket signs the raw body; this is the exact string the controller receives. */
const rawBodyOf = (body: unknown) => Buffer.from(JSON.stringify(body), 'utf8')

const sign = (body: unknown, secret = SECRET) =>
    `sha256=${createHmac('sha256', secret).update(rawBodyOf(body)).digest('hex')}`

const repo = (over: Record<string, unknown> = {}) => ({
    type: 'repository',
    uuid: '{repo-uuid}',
    name: 'app',
    full_name: 'acme/app',
    workspace: { slug: 'acme', name: 'Acme' },
    mainbranch: { name: 'main' },
    links: { html: { href: PROJECT_URL } },
    ...over,
})

/** A realistic Bitbucket `repo:push`. */
const pushPayload = (over: Record<string, unknown> = {}) => ({
    push: {
        changes: [
            {
                old: {
                    type: 'branch',
                    name: 'main',
                    target: {
                        hash: '1111111111111111111111111111111111111111',
                    },
                },
                new: {
                    type: 'branch',
                    name: 'main',
                    target: {
                        type: 'commit',
                        hash: '2222222222222222222222222222222222222222',
                        message: 'feat: wire webhook',
                    },
                },
                created: false,
                closed: false,
                forced: false,
                commits: [
                    {
                        hash: '2222222222222222222222222222222222222222',
                        message: 'feat: wire webhook',
                    },
                ],
            },
        ],
    },
    repository: repo(),
    actor: { display_name: 'Deploy Bot' },
    ...over,
})

/** A realistic Bitbucket `pullrequest:*` payload. */
const pullRequestPayload = (
    eventKey: string,
    over: Record<string, unknown> = {}
) => ({
    pullrequest: {
        id: 7,
        title: 'Add checkout flow',
        description: 'Adds the new checkout.',
        state:
            eventKey === 'pullrequest:fulfilled'
                ? 'MERGED'
                : eventKey === 'pullrequest:rejected'
                  ? 'DECLINED'
                  : 'OPEN',
        draft: false,
        labels: [] as ({ name?: string } | string)[],
        source: {
            branch: { name: 'feature/checkout' },
            commit: { hash: 'c5f3a1b2c3d4e5f60718293a4b5c6d7e8f901234' },
            repository: {
                uuid: '{repo-uuid}',
                full_name: 'acme/app',
            },
        },
        destination: {
            branch: { name: 'main' },
            commit: { hash: 'd5f3a1b2c3d4e5f60718293a4b5c6d7e8f901234' },
            repository: {
                uuid: '{repo-uuid}',
                full_name: 'acme/app',
            },
        },
        links: {
            html: {
                href: 'https://bitbucket.org/acme/app/pull-requests/7',
            },
        },
        updated_on: '2026-12-05T10:00:00Z',
        ...over,
    },
    repository: repo(),
    actor: { display_name: 'Deploy Bot' },
})

const headers = (
    eventKey: string,
    body: unknown,
    over: Record<string, string> = {}
) => ({
    'x-event-key': eventKey,
    'x-hub-signature': sign(body),
    'x-request-uuid': '{request-uuid}',
    ...over,
})

type Ack = {
    received: true
    deliveryId: string
    action?: string
    reason?: string
}

const makeStore = () => {
    const claimed = new Set<string>()
    return {
        claimed,
        findActiveWebhookAccounts: vi.fn(() =>
            Effect.succeed([
                {
                    id: 'bb-1',
                    workspace: 'acme',
                    webhookSecret: SECRET,
                },
            ])
        ),
        claimWebhookDelivery: vi.fn((input: { deliveryId: string }) => {
            if (claimed.has(input.deliveryId)) return Effect.succeed(false)
            claimed.add(input.deliveryId)
            return Effect.succeed(true)
        }),
        findById: vi.fn((_id: string) =>
            Effect.succeed({
                id: 'bb-1',
                name: 'main',
                workspace: 'acme',
                username: 'deploy-bot',
                authType: 'app_password',
                accessToken: 'app-password',
                webhookSecret: SECRET,
                isActive: true,
                createdAt: new Date(0),
                updatedAt: new Date(0),
            })
        ),
        findServicesBySourceUrl: vi.fn(
            (
                _url: string
            ): Effect.Effect<{ id: string; projectId: string }[]> =>
                Effect.succeed([{ id: 'svc-1', projectId: 'proj-1' }])
        ),
    }
}

const makeApi = () => ({
    changedFiles: vi.fn((_input: unknown) =>
        Effect.succeed({ files: [] as string[], truncated: false })
    ),
})

const makeDispatch = () => ({
    dispatchPullRequest: vi.fn((_input: unknown) =>
        Effect.succeed({
            action: 'created' as const,
            reason: 'pr_opened',
            previewName: 'pr-7',
            resolvedUrl: 'preview-pr-7.example.com',
            deploymentId: 'dep-1',
        })
    ),
})

const makeGateway = () => ({
    relay: vi.fn((_event: unknown): Effect.Effect<TriggerRelayResult> =>
        Effect.succeed({
            dispatched: true,
            sourceId: 'bitbucket-push',
            deploymentId: 'dep-push',
            reason: null,
        })
    ),
})

describe('BitbucketWebhooksController', () => {
    let store: ReturnType<typeof makeStore>
    let api: ReturnType<typeof makeApi>
    let dispatch: ReturnType<typeof makeDispatch>
    let gateway: ReturnType<typeof makeGateway>
    let call: (input: {
        body: unknown
        headers?: Record<string, string>
    }) => Promise<Ack>

    beforeEach(() => {
        store = makeStore()
        api = makeApi()
        dispatch = makeDispatch()
        gateway = makeGateway()
        const context = effectContext(
            Context.make(
                BitbucketAppsStore,
                store as unknown as BitbucketAppsStoreShape
            ).pipe(
                Context.add(BitbucketApi, api as unknown as BitbucketApiShape),
                Context.add(
                    BitbucketWebhookDispatchService,
                    dispatch as unknown as BitbucketWebhookDispatchServiceShape
                ),
                Context.add(
                    DeploymentTriggerGateway,
                    gateway as unknown as DeploymentTriggerGatewayShape
                )
            )
        )
        const controller = new BitbucketWebhooksController()
        call = (input) =>
            callProcedure<Ack>(controller.receiveBitbucket(), input, {
                ...context,
                request: {
                    headers: { 'x-correlation-id': 'c-1' },
                    rawBody: rawBodyOf(input.body),
                },
            })
    })

    it('relays a verified push to the shared trigger registry', async () => {
        const body = pushPayload()
        const result = await call({
            body,
            headers: headers('repo:push', body),
        })

        expect(result.action).toBe('deployed')
        expect(result.reason).toBe('trigger:bitbucket-push:dep-push')
        expect(gateway.relay).toHaveBeenCalledWith({
            provider: 'bitbucket',
            eventName: 'push',
            deliveryId: result.deliveryId,
            payload: body,
        })
        expect(store.claimWebhookDelivery).toHaveBeenCalledWith(
            expect.objectContaining({
                appId: 'bb-1',
                event: 'push',
                deliveryId: result.deliveryId,
            })
        )
    })

    it('attaches changed files from the Bitbucket diffstat before relaying', async () => {
        api.changedFiles.mockReturnValue(
            Effect.succeed({
                files: ['apps/api/src/webhook.ts'],
                truncated: false,
            })
        )
        const body = pushPayload()
        await call({ body, headers: headers('repo:push', body) })

        expect(api.changedFiles).toHaveBeenCalledWith(
            expect.objectContaining({
                workspace: 'acme',
                repo: 'app',
                from: '1111111111111111111111111111111111111111',
                to: '2222222222222222222222222222222222222222',
            })
        )
        const relayed = gateway.relay.mock.calls[0]?.[0] as {
            payload: {
                push: { changes: { commits: { files?: string[] }[] }[] }
            }
        }
        expect(relayed.payload.push.changes[0]?.commits[0]?.files).toEqual([
            'apps/api/src/webhook.ts',
        ])
    })

    it('refuses a delivery with no signature before claiming or dispatching', async () => {
        const body = pushPayload()
        await expect(
            call({
                body,
                headers: { 'x-event-key': 'repo:push' },
            })
        ).rejects.toMatchObject({ code: 'UNAUTHORIZED' })
        expect(store.claimWebhookDelivery).not.toHaveBeenCalled()
        expect(gateway.relay).not.toHaveBeenCalled()
    })

    it('refuses a signature made with another secret', async () => {
        const body = pushPayload()
        await expect(
            call({
                body,
                headers: {
                    'x-event-key': 'repo:push',
                    'x-hub-signature': sign(body, 'wrong-secret'),
                },
            })
        ).rejects.toMatchObject({ code: 'UNAUTHORIZED' })
        expect(store.claimWebhookDelivery).not.toHaveBeenCalled()
    })

    it('fails closed when no account has a webhook secret', async () => {
        store.findActiveWebhookAccounts.mockReturnValue(Effect.succeed([]))
        const body = pushPayload()

        await expect(
            call({ body, headers: headers('repo:push', body) })
        ).rejects.toMatchObject({ code: 'UNAUTHORIZED' })
        expect(gateway.relay).not.toHaveBeenCalled()
    })

    it('refuses a signature that matched one account for a repository in another workspace', async () => {
        const body = pushPayload({
            repository: repo({
                full_name: 'other/app',
                workspace: { slug: 'other' },
            }),
        })
        await expect(
            call({ body, headers: headers('repo:push', body) })
        ).rejects.toMatchObject({
            code: 'UNAUTHORIZED',
            message: 'Invalid webhook signature for workspace',
        })
        expect(gateway.relay).not.toHaveBeenCalled()
    })

    it('does not deploy a replay: the durable claim short-circuits', async () => {
        const body = pushPayload()
        const first = await call({
            body,
            headers: headers('repo:push', body),
        })
        const second = await call({
            body,
            headers: headers('repo:push', body),
        })

        expect(second.action).toBe('skipped')
        expect(second.reason).toBe('duplicate_delivery')
        expect(second.deliveryId).toBe(first.deliveryId)
        expect(gateway.relay).toHaveBeenCalledTimes(1)
    })

    it('does not create a second preview when a pull request delivery is replayed', async () => {
        const body = pullRequestPayload('pullrequest:created')
        await call({ body, headers: headers('pullrequest:created', body) })
        const replay = await call({
            body,
            headers: headers('pullrequest:created', body),
        })

        expect(replay.action).toBe('skipped')
        expect(replay.reason).toBe('duplicate_delivery')
        expect(dispatch.dispatchPullRequest).toHaveBeenCalledTimes(1)
    })

    it('derives the same delivery id even when the per-request UUID changes', async () => {
        const body = pushPayload()
        const first = await call({
            body,
            headers: headers('repo:push', body, {
                'x-request-uuid': 'request-1',
            }),
        })
        const second = await call({
            body,
            headers: headers('repo:push', body, {
                'x-request-uuid': 'request-2',
            }),
        })

        expect(second.deliveryId).toBe(first.deliveryId)
        expect(second.reason).toBe('duplicate_delivery')
    })

    it('skips a push whose head commit has a skip marker', async () => {
        const body = pushPayload()
        const change = body.push.changes[0]!
        change.new.target.message = 'docs: update [skip ci]'
        change.commits[0]!.message = 'docs: update [skip ci]'
        const result = await call({
            body,
            headers: headers('repo:push', body),
        })

        expect(result.action).toBe('skipped')
        expect(result.reason).toBe('marker:[skip ci]')
        expect(gateway.relay).not.toHaveBeenCalled()
    })

    it('skips a tag push and a deleted branch before the registry', async () => {
        const tag = pushPayload()
        tag.push.changes[0]!.new.type = 'tag'
        const tagResult = await call({
            body: tag,
            headers: headers('repo:push', tag),
        })
        expect(tagResult.reason).toBe('not_a_branch')

        const deleted = pushPayload()
        deleted.push.changes[0]!.new = {
            type: 'branch',
            name: 'gone',
            target: { hash: '' },
        } as never
        deleted.push.changes[0]!.closed = true
        const deletedResult = await call({
            body: deleted,
            headers: headers('repo:push', deleted),
        })
        expect(deletedResult.reason).toBe('branch_deleted')
        expect(gateway.relay).not.toHaveBeenCalled()
    })

    it('dispatches a created pull request with the source commit facts', async () => {
        const body = pullRequestPayload('pullrequest:created')
        const result = await call({
            body,
            headers: headers('pullrequest:created', body),
        })

        expect(result.action).toBe('created')
        expect(dispatch.dispatchPullRequest).toHaveBeenCalledWith({
            action: 'open',
            repositoryUrl: PROJECT_URL,
            pullRequestId: 7,
            title: 'Add checkout flow',
            sourceBranch: 'feature/checkout',
            targetBranch: 'main',
            commitSha: 'c5f3a1b2c3d4e5f60718293a4b5c6d7e8f901234',
            pullRequestUrl: 'https://bitbucket.org/acme/app/pull-requests/7',
            serviceId: 'svc-1',
            deliveryId: result.deliveryId,
        })
    })

    it('dispatches update, fulfilled and rejected actions', async () => {
        const cases = [
            ['pullrequest:updated', 'update', 'updated'],
            ['pullrequest:fulfilled', 'merge', 'created'],
            ['pullrequest:rejected', 'close', 'created'],
        ] as const

        for (const [eventKey, action] of cases) {
            dispatch.dispatchPullRequest.mockClear()
            const body = pullRequestPayload(eventKey)
            await call({ body, headers: headers(eventKey, body) })
            expect(dispatch.dispatchPullRequest).toHaveBeenCalledWith(
                expect.objectContaining({ action })
            )
        }
    })

    it('refuses a fork pull request instead of building untrusted code', async () => {
        const body = pullRequestPayload('pullrequest:created')
        body.pullrequest.source.repository = {
            uuid: '{fork-uuid}',
            full_name: 'someone/app',
        }
        const result = await call({
            body,
            headers: headers('pullrequest:created', body),
        })

        expect(result.action).toBe('skipped')
        expect(result.reason).toBe('pr_fork_not_supported')
        expect(dispatch.dispatchPullRequest).not.toHaveBeenCalled()
    })

    it('skips a draft pull request', async () => {
        const body = pullRequestPayload('pullrequest:created', {
            title: 'Draft: Add checkout flow',
            draft: true,
        })
        const result = await call({
            body,
            headers: headers('pullrequest:created', body),
        })

        expect(result.action).toBe('skipped')
        expect(result.reason).toBe('pr_draft')
        expect(dispatch.dispatchPullRequest).not.toHaveBeenCalled()
    })

    it('skips a pull request labelled no-deploy', async () => {
        const body = pullRequestPayload('pullrequest:created', {
            labels: [{ name: 'no-deploy' }],
        })
        const result = await call({
            body,
            headers: headers('pullrequest:created', body),
        })

        expect(result.action).toBe('skipped')
        expect(result.reason).toBe('label:no-deploy')
        expect(dispatch.dispatchPullRequest).not.toHaveBeenCalled()
    })

    it('skips a pull request whose title has a skip marker', async () => {
        const body = pullRequestPayload('pullrequest:created', {
            title: 'Docs only [skip deploy]',
        })
        const result = await call({
            body,
            headers: headers('pullrequest:created', body),
        })

        expect(result.action).toBe('skipped')
        expect(result.reason).toBe('marker:[skip deploy]')
    })

    it('still tears down a closed draft pull request (gates only guard creation)', async () => {
        const body = pullRequestPayload('pullrequest:rejected', {
            draft: true,
        })
        await call({
            body,
            headers: headers('pullrequest:rejected', body),
        })

        expect(dispatch.dispatchPullRequest).toHaveBeenCalledWith(
            expect.objectContaining({ action: 'close' })
        )
    })

    it('ignores an approved-style event without dispatching', async () => {
        const body = pullRequestPayload('pullrequest:approved')
        const result = await call({
            body,
            headers: headers('pullrequest:approved', body),
        })

        expect(result.action).toBe('skipped')
        expect(result.reason).toBe('pullrequest:OPEN')
        expect(dispatch.dispatchPullRequest).not.toHaveBeenCalled()
    })

    it('answers BAD_REQUEST for a malformed pull request payload', async () => {
        const body = {
            pullrequest: { id: 7, title: 'broken' },
            repository: repo(),
        }
        await expect(
            call({
                body,
                headers: headers('pullrequest:created', body),
            })
        ).rejects.toMatchObject({
            code: 'BAD_REQUEST',
            message: 'Malformed pullrequest webhook payload',
        })
    })

    it('ignores a verified event no source handles', async () => {
        const body = { repository: repo(), issue: { id: 1 } }
        const result = await call({
            body,
            headers: headers('issue:created', body),
        })

        expect(result.action).toBe('skipped')
        expect(result.reason).toBe('unhandled_event:issue:created')
        expect(gateway.relay).not.toHaveBeenCalled()
    })
})

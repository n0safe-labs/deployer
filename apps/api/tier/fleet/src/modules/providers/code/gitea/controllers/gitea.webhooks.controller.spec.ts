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
    GiteaAppsStore,
    type GiteaAppsStoreShape,
} from '../repositories/gitea-apps.repository'
import {
    GiteaWebhookDispatchService,
    type GiteaWebhookDispatchServiceShape,
} from '../services/gitea-webhook-dispatch/gitea-webhook-dispatch.service'

import { GiteaWebhooksController } from './gitea.webhooks.controller'

const SECRET = 'gitea-hook-secret'
const REPOSITORY_URL = 'https://gitea.example.com/acme/app'

type Ack = {
    received: true
    deliveryId: string
    action?: string
    reason?: string
}

const sign = (body: unknown, secret = SECRET): string =>
    createHmac('sha256', secret).update(JSON.stringify(body)).digest('hex')

/** A realistic Gitea push payload (the fields this feature reads). */
const pushPayload = (over: Record<string, unknown> = {}) => ({
    ref: 'refs/heads/main',
    before: '95790bf891e76fee5e1747ab589903a6a1f80f22',
    after: 'da1560886d4f094c3e6c9ef40349f7d38b5d27d7',
    compare_url: `${REPOSITORY_URL}/compare/95790bf...da15608`,
    commits: [
        {
            id: 'da1560886d4f094c3e6c9ef40349f7d38b5d27d7',
            message: 'feat: wire webhook',
            added: ['src/webhook.ts'],
            modified: [],
            removed: [],
        },
    ],
    head_commit: {
        id: 'da1560886d4f094c3e6c9ef40349f7d38b5d27d7',
        message: 'feat: wire webhook',
        added: ['src/webhook.ts'],
        modified: [],
        removed: [],
    },
    repository: {
        id: 15,
        name: 'app',
        full_name: 'acme/app',
        html_url: REPOSITORY_URL,
        clone_url: `${REPOSITORY_URL}.git`,
        ssh_url: 'git@gitea.example.com:acme/app.git',
        default_branch: 'main',
        private: true,
        fork: false,
        owner: { login: 'acme' },
    },
    pusher: { id: 4, login: 'jsmith' },
    sender: { id: 4, login: 'jsmith' },
    ...over,
})

const ref = (over: Record<string, unknown> = {}) => ({
    label: 'acme:feature/checkout',
    ref: 'feature/checkout',
    sha: 'c5f3a1b2c3d4e5f60718293a4b5c6d7e8f901234',
    repo_id: 15,
    repo: {
        id: 15,
        name: 'app',
        full_name: 'acme/app',
        html_url: REPOSITORY_URL,
        fork: false,
    },
    ...over,
})

/** A realistic Gitea pull_request payload. */
const prPayload = (
    action: string,
    over: Record<string, unknown> = {},
    prOver: Record<string, unknown> = {}
) => ({
    action,
    number: 7,
    pull_request: {
        id: 99,
        number: 7,
        title: 'Add checkout flow',
        body: 'Adds the new checkout.',
        state: action === 'closed' ? 'closed' : 'open',
        draft: false,
        merged: false,
        merged_at: null,
        html_url: `${REPOSITORY_URL}/pulls/7`,
        labels: [] as ({ id?: number; name?: string } | string)[],
        head: ref(),
        base: ref({
            label: 'acme:main',
            ref: 'main',
            sha: 'b'.repeat(40),
        }),
        ...prOver,
    },
    repository: pushPayload().repository,
    sender: { id: 4, login: 'jsmith' },
    commit_id: 'c5f3a1b2c3d4e5f60718293a4b5c6d7e8f901234',
    ...over,
})

const makeStore = () => ({
    findActiveWebhookAccounts: vi.fn(() =>
        Effect.succeed([
            {
                id: 'app-1',
                url: 'https://gitea.example.com',
                webhookSecret: SECRET,
            },
        ])
    ),
    claimWebhookDelivery: vi.fn((_input: unknown) => Effect.succeed(true)),
    findServicesBySourceUrl: vi.fn(
        (_url: string): Effect.Effect<{ id: string; projectId: string }[]> =>
            Effect.succeed([{ id: 'svc-1', projectId: 'proj-1' }])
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
            sourceId: 'gitea-push',
            deploymentId: 'dep-push',
            reason: null,
        })
    ),
})

describe('GiteaWebhooksController', () => {
    let store: ReturnType<typeof makeStore>
    let dispatch: ReturnType<typeof makeDispatch>
    let gateway: ReturnType<typeof makeGateway>
    let call: (
        body: unknown,
        headers: Record<string, string | undefined>
    ) => Promise<Ack>

    beforeEach(() => {
        store = makeStore()
        dispatch = makeDispatch()
        gateway = makeGateway()
        const context = effectContext(
            Context.make(
                GiteaAppsStore,
                store as unknown as GiteaAppsStoreShape
            ).pipe(
                Context.add(
                    GiteaWebhookDispatchService,
                    dispatch as unknown as GiteaWebhookDispatchServiceShape
                ),
                Context.add(
                    DeploymentTriggerGateway,
                    gateway as unknown as DeploymentTriggerGatewayShape
                )
            )
        )
        const controller = new GiteaWebhooksController()
        call = (body, headers) =>
            callProcedure<Ack>(
                controller.receiveGitea(),
                { body, headers },
                {
                    ...context,
                    request: {
                        headers: { 'x-correlation-id': 'c-1' },
                        // The bytes Gitea signed: the compact JSON the helper built,
                        // NOT a re-serialization of the decoded input.
                        rawBody: Buffer.from(JSON.stringify(body)),
                    },
                }
            )
    })

    const pushHeaders = (
        body: unknown,
        over: Record<string, string | undefined> = {}
    ) => ({
        'x-gitea-event': 'push',
        'x-gitea-delivery': 'delivery-push-1',
        'x-gitea-signature': sign(body),
        ...over,
    })

    const prHeaders = (
        body: unknown,
        over: Record<string, string | undefined> = {}
    ) => ({
        'x-gitea-event': 'pull_request',
        'x-gitea-delivery': 'delivery-pr-1',
        'x-gitea-signature': sign(body),
        ...over,
    })

    it('relays a verified push to the shared trigger registry', async () => {
        const body = pushPayload()
        const result = await call(body, pushHeaders(body))

        expect(result).toEqual({
            received: true,
            deliveryId: 'delivery-push-1',
            action: 'deployed',
            reason: 'trigger:gitea-push:dep-push',
        })
        expect(gateway.relay).toHaveBeenCalledWith({
            provider: 'gitea',
            eventName: 'push',
            deliveryId: 'delivery-push-1',
            payload: body,
        })
        expect(store.claimWebhookDelivery).toHaveBeenCalledWith(
            expect.objectContaining({
                appId: 'app-1',
                event: 'push',
                deliveryId: 'delivery-push-1',
            })
        )
    })

    it('accepts the GitHub-compatible X-Hub-Signature-256 fallback', async () => {
        const body = pushPayload()
        const result = await call(body, {
            'x-gitea-event': 'push',
            'x-gitea-delivery': 'delivery-push-2',
            'x-hub-signature-256': `sha256=${sign(body)}`,
        })

        expect(result.action).toBe('deployed')
    })

    it('refuses a delivery with no signature, before claiming or dispatching', async () => {
        const body = pushPayload()

        await expect(
            call(body, {
                'x-gitea-event': 'push',
                'x-gitea-delivery': 'delivery-push-1',
            })
        ).rejects.toMatchObject({ code: 'UNAUTHORIZED' })
        expect(store.claimWebhookDelivery).not.toHaveBeenCalled()
        expect(gateway.relay).not.toHaveBeenCalled()
    })

    it('refuses a signature computed with another secret', async () => {
        const body = pushPayload()

        await expect(
            call(
                body,
                pushHeaders(body, {
                    'x-gitea-signature': sign(body, 'wrong-secret'),
                })
            )
        ).rejects.toMatchObject({ code: 'UNAUTHORIZED' })
        expect(store.claimWebhookDelivery).not.toHaveBeenCalled()
    })

    it('fails closed when no account has a webhook secret', async () => {
        store.findActiveWebhookAccounts.mockReturnValue(Effect.succeed([]))
        const body = pushPayload()

        await expect(call(body, pushHeaders(body))).rejects.toMatchObject({
            code: 'UNAUTHORIZED',
        })
        expect(gateway.relay).not.toHaveBeenCalled()
    })

    it('refuses a valid signature for a project under another instance', async () => {
        const body = pushPayload({
            repository: {
                ...pushPayload().repository,
                html_url: 'https://gitea.other.com/acme/app',
            },
        })

        await expect(call(body, pushHeaders(body))).rejects.toMatchObject({
            code: 'UNAUTHORIZED',
        })
        expect(gateway.relay).not.toHaveBeenCalled()
    })

    it('does not deploy a replay: a claimed delivery short-circuits', async () => {
        const body = pushPayload()
        store.claimWebhookDelivery.mockReturnValue(Effect.succeed(false))

        const result = await call(body, pushHeaders(body))

        expect(result.action).toBe('skipped')
        expect(result.reason).toBe('duplicate_delivery')
        expect(gateway.relay).not.toHaveBeenCalled()
    })

    it('derives the same delivery id when X-Gitea-Delivery is absent', async () => {
        const body = pushPayload()
        const headers = {
            'x-gitea-event': 'push',
            'x-gitea-signature': sign(body),
        }
        const first = await call(body, headers)
        const second = await call(body, headers)

        expect(first.deliveryId).toMatch(/^derived:[a-f0-9]{64}$/)
        expect(second.deliveryId).toBe(first.deliveryId)
    })

    it('deploys a push once even when the same delivery is replayed', async () => {
        const body = pushPayload()
        const first = await call(body, pushHeaders(body))
        expect(first.action).toBe('deployed')

        store.claimWebhookDelivery.mockReturnValue(Effect.succeed(false))
        const replay = await call(body, pushHeaders(body))
        expect(replay.reason).toBe('duplicate_delivery')
        expect(gateway.relay).toHaveBeenCalledTimes(1)
    })

    it('skips a push whose head commit has a skip marker', async () => {
        const body = pushPayload({
            head_commit: {
                ...pushPayload().head_commit,
                message: 'docs: update [skip ci]',
            },
        })
        const result = await call(body, pushHeaders(body))

        expect(result.action).toBe('skipped')
        expect(result.reason).toBe('marker:[skip ci]')
        expect(gateway.relay).not.toHaveBeenCalled()
    })

    it('skips a tag push and a deleted branch before the registry', async () => {
        const tag = pushPayload({ ref: 'refs/tags/v1.0.0' })
        expect((await call(tag, pushHeaders(tag))).reason).toBe('not_a_branch')

        const deleted = pushPayload({
            ref: 'refs/heads/gone',
            after: '0000000000000000000000000000000000000000',
        })
        expect((await call(deleted, pushHeaders(deleted))).reason).toBe(
            'branch_deleted'
        )
        expect(gateway.relay).not.toHaveBeenCalled()
    })

    it('dispatches an opened pull request with the PR head facts', async () => {
        const body = prPayload('opened')
        const result = await call(body, prHeaders(body))

        expect(result.action).toBe('created')
        expect(dispatch.dispatchPullRequest).toHaveBeenCalledWith({
            action: 'open',
            repositoryUrl: REPOSITORY_URL,
            prNumber: 7,
            title: 'Add checkout flow',
            sourceBranch: 'feature/checkout',
            targetBranch: 'main',
            commitSha: 'c5f3a1b2c3d4e5f60718293a4b5c6d7e8f901234',
            pullRequestUrl: `${REPOSITORY_URL}/pulls/7`,
            serviceId: 'svc-1',
            deliveryId: result.deliveryId,
        })
    })

    it('dispatches update, reopen, close and merge actions', async () => {
        const cases = [
            ['reopened', 'reopen'],
            ['synchronized', 'update'],
            ['edited', 'update'],
            ['closed', 'close'],
        ] as const

        for (const [action, expected] of cases) {
            dispatch.dispatchPullRequest.mockClear()
            const body = prPayload(action)
            await call(
                body,
                prHeaders(body, {
                    'x-gitea-delivery': `delivery-${action}`,
                })
            )
            expect(dispatch.dispatchPullRequest).toHaveBeenCalledWith(
                expect.objectContaining({ action: expected })
            )
        }

        const merged = prPayload('closed', {}, { merged: true })
        await call(
            merged,
            prHeaders(merged, { 'x-gitea-delivery': 'delivery-merged' })
        )
        expect(dispatch.dispatchPullRequest).toHaveBeenCalledWith(
            expect.objectContaining({ action: 'merge' })
        )
    })

    it('refuses a fork pull request instead of building untrusted code', async () => {
        const body = prPayload(
            'opened',
            {},
            {
                head: {
                    ...ref(),
                    repo_id: 99,
                    repo: {
                        id: 99,
                        name: 'app',
                        full_name: 'fork/app',
                        html_url: 'https://gitea.example.com/fork/app',
                        fork: true,
                    },
                },
            }
        )
        const result = await call(body, prHeaders(body))

        expect(result.action).toBe('skipped')
        expect(result.reason).toBe('pr_fork_not_supported')
        expect(dispatch.dispatchPullRequest).not.toHaveBeenCalled()
    })

    it('skips a draft pull request', async () => {
        const body = prPayload(
            'opened',
            {},
            { title: 'Draft: Add checkout flow', draft: true }
        )
        const result = await call(body, prHeaders(body))

        expect(result.action).toBe('skipped')
        expect(result.reason).toBe('pr_draft')
        expect(dispatch.dispatchPullRequest).not.toHaveBeenCalled()
    })

    it('skips a pull request labelled no-deploy', async () => {
        const body = prPayload(
            'opened',
            {},
            {
                labels: [{ id: 3, name: 'no-deploy' }],
            }
        )
        const result = await call(body, prHeaders(body))

        expect(result.action).toBe('skipped')
        expect(result.reason).toBe('label:no-deploy')
        expect(dispatch.dispatchPullRequest).not.toHaveBeenCalled()
    })

    it('skips a pull request whose title has a skip marker', async () => {
        const body = prPayload(
            'opened',
            {},
            { title: 'Docs only [skip deploy]' }
        )
        const result = await call(body, prHeaders(body))

        expect(result.action).toBe('skipped')
        expect(result.reason).toBe('marker:[skip deploy]')
    })

    it('still tears down a closed draft pull request (gates only guard creation)', async () => {
        const body = prPayload('closed', {}, { draft: true })
        await call(body, prHeaders(body))

        expect(dispatch.dispatchPullRequest).toHaveBeenCalledWith(
            expect.objectContaining({ action: 'close' })
        )
    })

    it('ignores a label action without dispatching', async () => {
        const body = prPayload('label_updated')
        const result = await call(body, prHeaders(body))

        expect(result.action).toBe('skipped')
        expect(result.reason).toBe('pull_request:label_updated')
        expect(dispatch.dispatchPullRequest).not.toHaveBeenCalled()
    })

    it('answers BAD_REQUEST for a malformed pull_request payload', async () => {
        const body = {
            action: 'opened',
            pull_request: { number: 7 },
            repository: { id: 15 },
        }

        await expect(call(body, prHeaders(body))).rejects.toMatchObject({
            code: 'BAD_REQUEST',
            message: 'Malformed pull_request webhook payload',
        })
    })

    it('answers BAD_REQUEST for a malformed push payload', async () => {
        const body = { ref: 'refs/heads/main' }

        await expect(call(body, pushHeaders(body))).rejects.toMatchObject({
            code: 'BAD_REQUEST',
            message: 'Malformed push webhook payload',
        })
    })

    it('ignores a verified event no source handles', async () => {
        const body = {
            action: 'opened',
            issue: { number: 1 },
            repository: { id: 15 },
        }
        const result = await call(body, {
            'x-gitea-event': 'issues',
            'x-gitea-delivery': 'delivery-issue-1',
            'x-gitea-signature': sign(body),
        })

        expect(result.action).toBe('skipped')
        expect(result.reason).toBe('unhandled_event:issues')
        expect(gateway.relay).not.toHaveBeenCalled()
    })
})

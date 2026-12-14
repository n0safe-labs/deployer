import '@orpc/effect/extensions/effect'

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
    GitlabAppsStore,
    type GitlabAppsStoreShape,
} from '../repositories/gitlab-apps.repository'
import {
    GitlabWebhookDispatchService,
    type GitlabWebhookDispatchServiceShape,
} from '../services/gitlab-webhook-dispatch/gitlab-webhook-dispatch.service'

import { GitlabWebhooksController } from './gitlab.webhooks.controller'

const SECRET = 'gitlab-hook-secret'
const PROJECT_URL = 'https://gitlab.example.com/acme/app'

/** Every delivery GitLab sends is a raw JSON body plus its headers. */
const headers = (over: Record<string, string> = {}) => ({
    'x-gitlab-event': 'Push Hook',
    'x-gitlab-token': SECRET,
    ...over,
})

type Ack = {
    received: true
    deliveryId: string
    action?: string
    reason?: string
}

/** A realistic GitLab `Push Hook` (the fields this feature reads). */
const pushPayload = (over: Record<string, unknown> = {}) => ({
    object_kind: 'push',
    event_name: 'push',
    before: '95790bf891e76fee5e1747ab589903a6a1f80f22',
    after: 'da1560886d4f094c3e6c9ef40349f7d38b5d27d7',
    ref: 'refs/heads/main',
    checkout_sha: 'da1560886d4f094c3e6c9ef40349f7d38b5d27d7',
    message: null,
    user_id: 4,
    user_name: 'John Smith',
    user_username: 'jsmith',
    project_id: 15,
    project: {
        id: 15,
        name: 'app',
        path_with_namespace: 'acme/app',
        web_url: PROJECT_URL,
        default_branch: 'main',
    },
    commits: [
        {
            id: 'da1560886d4f094c3e6c9ef40349f7d38b5d27d7',
            message: 'feat: wire webhook',
            title: 'feat: wire webhook',
            added: ['src/webhook.ts'],
            modified: [],
            removed: [],
        },
    ],
    total_commits_count: 1,
    repository: {
        name: 'app',
        url: 'git@gitlab.example.com:acme/app.git',
        homepage: PROJECT_URL,
    },
    ...over,
})

/** A realistic GitLab `Merge Request Hook`. */
const mrPayload = (
    action: string,
    state: string,
    over: Record<string, unknown> = {}
) => ({
    object_kind: 'merge_request',
    event_type: 'merge_request',
    user: { id: 51, name: 'Sidney Jones', username: 'sidney' },
    project: {
        id: 15,
        name: 'app',
        path_with_namespace: 'acme/app',
        web_url: PROJECT_URL,
        default_branch: 'main',
    },
    repository: {
        name: 'app',
        url: 'git@gitlab.example.com:acme/app.git',
        homepage: PROJECT_URL,
    },
    object_attributes: {
        id: 99,
        iid: 7,
        target_branch: 'main',
        source_branch: 'feature/checkout',
        source_project_id: 15,
        target_project_id: 15,
        title: 'Add checkout flow',
        description: 'Adds the new checkout.',
        state,
        action,
        url: 'https://gitlab.example.com/acme/app/-/merge_requests/7',
        draft: false,
        work_in_progress: false,
        last_commit: {
            id: 'c5f3a1b2c3d4e5f60718293a4b5c6d7e8f901234',
            message: 'feat: checkout',
        },
        labels: [] as ({ id?: number; title?: string } | string)[],
    },
    labels: [] as ({ id?: number; title?: string } | string)[],
    changes: {},
    ...over,
})

const makeStore = () => ({
    findActiveWebhookAccounts: vi.fn(() =>
        Effect.succeed([
            {
                id: 'app-1',
                url: 'https://gitlab.example.com',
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
    dispatchMergeRequest: vi.fn((_input: unknown) =>
        Effect.succeed({
            action: 'created' as const,
            reason: 'mr_opened',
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
            sourceId: 'gitlab-push',
            deploymentId: 'dep-push',
            reason: null,
        })
    ),
})

describe('GitlabWebhooksController', () => {
    let store: ReturnType<typeof makeStore>
    let dispatch: ReturnType<typeof makeDispatch>
    let gateway: ReturnType<typeof makeGateway>
    let call: (input: unknown) => Promise<Ack>

    beforeEach(() => {
        store = makeStore()
        dispatch = makeDispatch()
        gateway = makeGateway()
        const context = effectContext(
            Context.make(
                GitlabAppsStore,
                store as unknown as GitlabAppsStoreShape
            ).pipe(
                Context.add(
                    GitlabWebhookDispatchService,
                    dispatch as unknown as GitlabWebhookDispatchServiceShape
                ),
                Context.add(
                    DeploymentTriggerGateway,
                    gateway as unknown as DeploymentTriggerGatewayShape
                )
            )
        )
        const controller = new GitlabWebhooksController()
        call = (input: unknown) =>
            callProcedure<Ack>(controller.receiveGitlab(), input, {
                ...context,
                request: { headers: { 'x-correlation-id': 'c-1' } },
            })
    })

    it('relays a verified push to the shared trigger registry', async () => {
        const result = await call({
            body: pushPayload(),
            headers: headers({
                'x-gitlab-event-uuid': 'event-uuid-1',
            }),
        })

        expect(result).toEqual({
            received: true,
            deliveryId: 'event-uuid-1',
            action: 'deployed',
            reason: 'trigger:gitlab-push:dep-push',
        })
        expect(gateway.relay).toHaveBeenCalledWith({
            provider: 'gitlab',
            eventName: 'push',
            deliveryId: 'event-uuid-1',
            payload: pushPayload(),
        })
        expect(store.claimWebhookDelivery).toHaveBeenCalledWith(
            expect.objectContaining({
                appId: 'app-1',
                event: 'push',
                deliveryId: 'event-uuid-1',
            })
        )
    })

    it('refuses a delivery with no token, before claiming or dispatching', async () => {
        await expect(
            call({
                body: pushPayload(),
                headers: { 'x-gitlab-event': 'Push Hook' },
            })
        ).rejects.toMatchObject({ code: 'UNAUTHORIZED' })
        expect(store.claimWebhookDelivery).not.toHaveBeenCalled()
        expect(gateway.relay).not.toHaveBeenCalled()
    })

    it('refuses a token that matches no active account', async () => {
        await expect(
            call({
                body: pushPayload(),
                headers: headers({ 'x-gitlab-token': 'wrong-secret' }),
            })
        ).rejects.toMatchObject({ code: 'UNAUTHORIZED' })
        expect(store.claimWebhookDelivery).not.toHaveBeenCalled()
    })

    it('fails closed when no account has a webhook secret', async () => {
        store.findActiveWebhookAccounts.mockReturnValue(Effect.succeed([]))

        await expect(
            call({ body: pushPayload(), headers: headers() })
        ).rejects.toMatchObject({ code: 'UNAUTHORIZED' })
        expect(gateway.relay).not.toHaveBeenCalled()
    })

    it('refuses a token that matched one account for a project under another instance', async () => {
        const body = pushPayload()
        body.project.web_url = 'https://gitlab.other.com/acme/app'
        await expect(call({ body, headers: headers() })).rejects.toMatchObject({
            code: 'UNAUTHORIZED',
        })
        expect(gateway.relay).not.toHaveBeenCalled()
    })

    it('does not deploy a replay: a claimed delivery short-circuits', async () => {
        store.claimWebhookDelivery.mockReturnValue(Effect.succeed(false))

        const result = await call({
            body: pushPayload(),
            headers: headers({ 'x-gitlab-event-uuid': 'event-replay' }),
        })

        expect(result.action).toBe('skipped')
        expect(result.reason).toBe('duplicate_delivery')
        expect(gateway.relay).not.toHaveBeenCalled()
    })

    it('uses Idempotency-Key when GitLab sends no event UUID', async () => {
        const result = await call({
            body: pushPayload(),
            headers: headers({ 'idempotency-key': 'idem-1' }),
        })
        expect(result.deliveryId).toBe('idem-1')
        expect(store.claimWebhookDelivery).toHaveBeenCalledWith(
            expect.objectContaining({ deliveryId: 'idem-1' })
        )
    })

    it('derives a stable delivery id on older GitLab versions', async () => {
        const first = await call({
            body: pushPayload(),
            headers: headers(),
        })
        const second = await call({
            body: pushPayload(),
            headers: headers(),
        })
        expect(first.deliveryId).toMatch(/^derived:[a-f0-9]{64}$/)
        expect(second.deliveryId).toBe(first.deliveryId)
    })

    it('skips a push whose head commit has a skip marker', async () => {
        const result = await call({
            body: pushPayload({
                commits: [
                    {
                        id: 'da1560886d4f094c3e6c9ef40349f7d38b5d27d7',
                        message: 'docs: update [skip ci]',
                        title: 'docs: update [skip ci]',
                        added: ['README.md'],
                    },
                ],
            }),
            headers: headers(),
        })
        expect(result.action).toBe('skipped')
        expect(result.reason).toBe('marker:[skip ci]')
        expect(gateway.relay).not.toHaveBeenCalled()
    })

    it('skips a tag push and a deleted branch before the registry', async () => {
        const tag = await call({
            body: pushPayload({ ref: 'refs/tags/v1.0.0' }),
            headers: headers(),
        })
        expect(tag.reason).toBe('not_a_branch')

        const deleted = await call({
            body: pushPayload({
                ref: 'refs/heads/gone',
                after: '0000000000000000000000000000000000000000',
                checkout_sha: null,
            }),
            headers: headers(),
        })
        expect(deleted.reason).toBe('branch_deleted')
        expect(gateway.relay).not.toHaveBeenCalled()
    })

    it('dispatches an opened merge request with the MR ref facts', async () => {
        const result = await call({
            body: mrPayload('open', 'opened'),
            headers: headers({ 'x-gitlab-event': 'Merge Request Hook' }),
        })

        expect(result.action).toBe('created')
        expect(dispatch.dispatchMergeRequest).toHaveBeenCalledWith({
            action: 'open',
            repositoryUrl: PROJECT_URL,
            iid: 7,
            title: 'Add checkout flow',
            sourceBranch: 'feature/checkout',
            targetBranch: 'main',
            commitSha: 'c5f3a1b2c3d4e5f60718293a4b5c6d7e8f901234',
            mergeRequestUrl:
                'https://gitlab.example.com/acme/app/-/merge_requests/7',
            serviceId: 'svc-1',
            deliveryId: result.deliveryId,
        })
    })

    it('dispatches update, reopen, close and merge actions', async () => {
        const cases = [
            ['update', 'opened', 'updated'],
            ['reopen', 'opened', 'updated'],
            ['close', 'closed', 'created'],
            ['merge', 'merged', 'created'],
        ] as const

        for (const [action, state] of cases) {
            dispatch.dispatchMergeRequest.mockClear()
            await call({
                body: mrPayload(action, state),
                headers: headers({
                    'x-gitlab-event': 'Merge Request Hook',
                    'x-gitlab-event-uuid': `event-${action}`,
                }),
            })
            expect(dispatch.dispatchMergeRequest).toHaveBeenCalledWith(
                expect.objectContaining({ action })
            )
        }
    })

    it('refuses a fork merge request instead of building untrusted code', async () => {
        const body = mrPayload('open', 'opened')
        body.object_attributes.source_project_id = 99
        const result = await call({
            body,
            headers: headers({ 'x-gitlab-event': 'Merge Request Hook' }),
        })
        expect(result.action).toBe('skipped')
        expect(result.reason).toBe('mr_fork_not_supported')
        expect(dispatch.dispatchMergeRequest).not.toHaveBeenCalled()
    })

    it('skips a draft merge request', async () => {
        const body = mrPayload('open', 'opened')
        body.object_attributes.title = 'Draft: Add checkout flow'
        body.object_attributes.draft = true
        const result = await call({
            body,
            headers: headers({ 'x-gitlab-event': 'Merge Request Hook' }),
        })
        expect(result.action).toBe('skipped')
        expect(result.reason).toBe('mr_draft')
        expect(dispatch.dispatchMergeRequest).not.toHaveBeenCalled()
    })

    it('skips a merge request labelled no-deploy', async () => {
        const body = mrPayload('open', 'opened')
        body.labels = [{ id: 3, title: 'no-deploy' }]
        const result = await call({
            body,
            headers: headers({ 'x-gitlab-event': 'Merge Request Hook' }),
        })
        expect(result.action).toBe('skipped')
        expect(result.reason).toBe('label:no-deploy')
        expect(dispatch.dispatchMergeRequest).not.toHaveBeenCalled()
    })

    it('skips a merge request whose title has a skip marker', async () => {
        const body = mrPayload('open', 'opened')
        body.object_attributes.title = 'Docs only [skip deploy]'
        const result = await call({
            body,
            headers: headers({ 'x-gitlab-event': 'Merge Request Hook' }),
        })
        expect(result.action).toBe('skipped')
        expect(result.reason).toBe('marker:[skip deploy]')
    })

    it('still tears down a closed draft merge request (gates only guard creation)', async () => {
        const body = mrPayload('close', 'closed')
        body.object_attributes.draft = true
        await call({
            body,
            headers: headers({ 'x-gitlab-event': 'Merge Request Hook' }),
        })
        expect(dispatch.dispatchMergeRequest).toHaveBeenCalledWith(
            expect.objectContaining({ action: 'close' })
        )
    })

    it('ignores an approved action without dispatching', async () => {
        const result = await call({
            body: mrPayload('approved', 'opened'),
            headers: headers({ 'x-gitlab-event': 'Merge Request Hook' }),
        })
        expect(result.action).toBe('skipped')
        expect(result.reason).toBe('merge_request:approved')
        expect(dispatch.dispatchMergeRequest).not.toHaveBeenCalled()
    })

    it('answers BAD_REQUEST for a malformed merge request payload', async () => {
        await expect(
            call({
                body: {
                    object_kind: 'merge_request',
                    project: { id: 15 },
                    object_attributes: { iid: 7 },
                },
                headers: headers({ 'x-gitlab-event': 'Merge Request Hook' }),
            })
        ).rejects.toMatchObject({
            code: 'BAD_REQUEST',
            message: 'Malformed merge_request webhook payload',
        })
    })

    it('ignores a verified event no source handles', async () => {
        const result = await call({
            body: { object_kind: 'issue', project: { id: 1 } },
            headers: headers({ 'x-gitlab-event': 'Issue Hook' }),
        })
        expect(result.action).toBe('skipped')
        expect(result.reason).toBe('unhandled_event:issue')
        expect(gateway.relay).not.toHaveBeenCalled()
    })
})

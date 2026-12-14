/**
 * Bitbucket Cloud Webhooks Controller
 *
 * Receives Bitbucket Cloud webhook deliveries (POST /webhooks/bitbucket). The handler runs
 * `guardBitbucketWebhook` first — HMAC-SHA256 over the raw body (constant time, fail closed) plus
 * durable idempotency — so it only dispatches verified, first-seen events.
 *
 * Push events are offered to the runtime's trigger registry, the SAME path GitHub/GitLab pushes
 * use; the runtime owns branch filters, watch paths and auto-deploy toggles. Pull-request events
 * are orchestrated here because fleet owns the preview lifecycle (name, quota admission, DNS,
 * route, teardown), and the dispatch service reuses that machinery with the PR ref as the
 * deployment source.
 *
 * File naming follows the webhook standard: `<provider>.webhooks.controller.ts`.
 */
import { Controller } from '@nestjs/common'
import { Implement } from '@orpc/nest'
import { Effect } from 'effect'

import {
    bitbucketCodeProviderContract,
    bitbucketPullRequestAction,
    isBitbucketPullRequestEvent,
    isBitbucketPushEvent,
    type BitbucketPullRequestEvent as BitbucketPullRequestPayload,
    type BitbucketPushEvent,
} from '@deployer/fleet-contracts/modules/providers/code/bitbucket/contracts'
import { accessPublic, procedure } from '@deployer/nest-effect'

import { FleetInvalid } from '@/core/fleet.errors'
import { guardBitbucketWebhook } from '@/modules/providers/middleware/bitbucket-webhook-auth.middleware'

import { skipMarker } from '../../github/services/deployment-gate/deployment-gate'
import { DeploymentTriggerGateway } from '../../github/services/deployment-trigger/deployment-trigger.gateway'
import { BitbucketAppsStore } from '../repositories/bitbucket-apps.repository'
import { BitbucketApi } from '../services/bitbucket-api/bitbucket-api.service'
import {
    BitbucketWebhookDispatchService,
    type PreviewDispatchResult,
} from '../services/bitbucket-webhook-dispatch/bitbucket-webhook-dispatch.service'
import {
    bitbucketPullRequestUrl,
    bitbucketRepositoryUrl,
    bitbucketSkipLabel,
    isDraftBitbucketPullRequest,
    isForkBitbucketPullRequest,
} from '../services/bitbucket-webhook-gates/bitbucket-webhook-gates'

type WebhookAck = {
    received: true
    deliveryId: string
    action?: string
    reason?: string
}

/**
 * A push Bitbucket will not let us deploy: no branch change at all, a deleted
 * branch, or a delivery without a commit. The runtime source makes the same
 * checks; skipping here avoids a pointless peer call.
 */
function pushSkipReason(payload: BitbucketPushEvent): string | null {
    const changes = payload.push.changes
    const branchChanges = changes.filter(
        (change) =>
            change.new?.type === 'branch' &&
            typeof change.new.target?.hash === 'string' &&
            change.new.target.hash !== '' &&
            change.closed !== true
    )
    if (branchChanges.length > 0) return null
    return changes.some((change) => change.new?.type === 'tag')
        ? 'not_a_branch'
        : 'branch_deleted'
}

/** The marker that asks for no deployment, from the head commit of each change. */
function pushMarker(payload: BitbucketPushEvent): string | null {
    for (const change of payload.push.changes) {
        const head = change.commits?.at(-1)
        const marker = skipMarker(change.new?.target?.message, head?.message)
        if (marker !== null) return marker
    }
    return null
}

/**
 * Bitbucket's push payload carries no per-commit file list. Read the diffstat
 * for each branch change and attach the paths to the relayed payload, so the
 * runtime's push source can apply the same watch-path policy as GitHub/GitLab.
 * A failed diffstat is logged and the push still relays: a watch-path filter
 * must not turn a transient API failure into a silently dropped deployment.
 */
const enrichChangedFiles = Effect.fn(
    'BitbucketWebhooksController.enrichChangedFiles'
)(function* (
    payload: BitbucketPushEvent,
    appId: string | null,
    workspace: string
) {
    if (appId === null) return
    const apps = yield* BitbucketAppsStore
    const account = yield* apps.findById(appId)
    if (!account?.isActive) return
    const repository = payload.repository
    const repo = repository.full_name?.split('/')[1] ?? repository.name ?? ''
    if (repo === '') return
    const api = yield* BitbucketApi
    const credentials = {
        workspace: account.workspace,
        username: account.username,
        authType: account.authType,
        accessToken: account.accessToken,
    }

    for (const change of payload.push.changes) {
        if (change.new?.type !== 'branch') continue
        const from = change.old?.target?.hash
        const to = change.new.target?.hash
        if (typeof from !== 'string' || typeof to !== 'string') continue
        if (from === '' || to === '' || /^0+$/.test(from)) continue

        const changed = yield* api
            .changedFiles({
                account: credentials,
                workspace,
                repo,
                from,
                to,
            })
            .pipe(
                Effect.catch((error) =>
                    Effect.logWarning(
                        `Bitbucket diffstat unavailable for ${workspace}/${repo} ${from.slice(0, 7)}..${to.slice(0, 7)}: ${String(error)}`
                    ).pipe(Effect.as(null))
                )
            )
        if (changed === null || changed.files.length === 0) continue

        const commits = change.commits ?? []
        change.commits =
            commits.length > 0
                ? commits.map((commit, index) =>
                      index === 0 ? { ...commit, files: changed.files } : commit
                  )
                : [
                      {
                          hash: to,
                          message: change.new.target?.message,
                          files: changed.files,
                      },
                  ]
    }
})

const handlePush = Effect.fn('BitbucketWebhooksController.handlePush')(
    function* (
        payload: BitbucketPushEvent,
        deliveryId: string,
        appId: string | null,
        workspace: string
    ) {
        const early = pushSkipReason(payload)
        if (early !== null) {
            return {
                received: true,
                deliveryId,
                action: 'skipped',
                reason: early,
            } satisfies WebhookAck
        }

        const marker = pushMarker(payload)
        if (marker !== null) {
            return {
                received: true,
                deliveryId,
                action: 'skipped',
                reason: `marker:${marker}`,
            } satisfies WebhookAck
        }

        yield* enrichChangedFiles(payload, appId, workspace)

        // The runtime's `bitbucket-push` source owns repository→service resolution,
        // branch triggers, watch paths and the auto-deploy toggles; fleet only
        // authenticated the delivery.
        const gateway = yield* DeploymentTriggerGateway
        const relayed = yield* gateway.relay({
            provider: 'bitbucket',
            eventName: 'push',
            deliveryId,
            payload,
        })
        if (!relayed.dispatched) {
            return {
                received: true,
                deliveryId,
                action: 'skipped',
                reason: relayed.reason ?? 'not_deployable:bitbucket-push',
            } satisfies WebhookAck
        }
        return {
            received: true,
            deliveryId,
            action: 'deployed',
            reason: `trigger:${relayed.sourceId ?? 'unknown'}:${relayed.deploymentId ?? ''}`,
        } satisfies WebhookAck
    }
)

/** The title/body/label/draft/fork gates that apply to a pull request that wants a preview. */
function pullRequestPreviewGate(
    payload: BitbucketPullRequestPayload
): { skip: false } | { skip: true; reason: string } {
    const pullRequest = payload.pullrequest
    const marker = skipMarker(pullRequest.title, pullRequest.description)
    if (marker) return { skip: true, reason: `marker:${marker}` }

    const label = bitbucketSkipLabel(pullRequest.labels)
    if (label) return { skip: true, reason: `label:${label}` }

    if (isDraftBitbucketPullRequest(pullRequest.title, pullRequest.draft)) {
        return { skip: true, reason: 'pr_draft' }
    }
    if (isForkBitbucketPullRequest(pullRequest)) {
        // The runtime's preview fork gate is GitHub-provenance only today. Do not build an
        // untrusted fork under the target project's environment by accident.
        return { skip: true, reason: 'pr_fork_not_supported' }
    }
    return { skip: false }
}

const handlePullRequest = Effect.fn(
    'BitbucketWebhooksController.handlePullRequest'
)(function* (
    payload: BitbucketPullRequestPayload,
    eventKey: string,
    deliveryId: string
) {
    const pullRequest = payload.pullrequest
    const action = bitbucketPullRequestAction(eventKey)
    if (action === 'ignored') {
        return {
            received: true,
            deliveryId,
            action: 'skipped',
            reason: `pullrequest:${pullRequest.state ?? eventKey}`,
        } satisfies WebhookAck
    }

    const repositoryUrl = bitbucketRepositoryUrl(
        pullRequest,
        payload.repository
    )
    if (repositoryUrl === null) {
        return {
            received: true,
            deliveryId,
            action: 'skipped',
            reason: 'pullrequest:missing_repository_url',
        } satisfies WebhookAck
    }

    const commitSha = pullRequest.source?.commit?.hash ?? ''
    const wantsPreview = action === 'open' || action === 'update'
    if (wantsPreview) {
        if (commitSha === '') {
            return {
                received: true,
                deliveryId,
                action: 'skipped',
                reason: 'pullrequest:missing_commit',
            } satisfies WebhookAck
        }
        const gate = pullRequestPreviewGate(payload)
        if (gate.skip) {
            return {
                received: true,
                deliveryId,
                action: 'skipped',
                reason: gate.reason,
            } satisfies WebhookAck
        }
    }

    const apps = yield* BitbucketAppsStore
    const linked = yield* apps.findServicesBySourceUrl(repositoryUrl)
    if (linked.length === 0) {
        yield* Effect.logWarning(
            `pullrequest ${action} on ${repositoryUrl} ignored: no service is linked to it`
        )
        return {
            received: true,
            deliveryId,
            action: 'skipped',
            reason: 'pullrequest:no_linked_service',
        } satisfies WebhookAck
    }

    const dispatch = yield* BitbucketWebhookDispatchService
    const outcomes: PreviewDispatchResult[] = []
    for (const service of linked) {
        outcomes.push(
            yield* dispatch.dispatchPullRequest({
                action,
                repositoryUrl,
                pullRequestId: pullRequest.id,
                title: pullRequest.title,
                sourceBranch: pullRequest.source?.branch?.name ?? '',
                targetBranch: pullRequest.destination?.branch?.name ?? '',
                commitSha,
                pullRequestUrl: bitbucketPullRequestUrl(pullRequest),
                serviceId: service.id,
                deliveryId,
            })
        )
    }

    const first = outcomes[0]
    if (!first) {
        return {
            received: true,
            deliveryId,
            action: 'skipped',
            reason: 'pullrequest:no_outcome',
        } satisfies WebhookAck
    }
    return {
        received: true,
        deliveryId,
        action: first.action,
        reason: outcomes
            .map((outcome) =>
                outcome.deploymentId === undefined
                    ? outcome.reason
                    : `${outcome.reason}:deployment:${outcome.deploymentId}`
            )
            .join(','),
    } satisfies WebhookAck
})

@Controller()
export class BitbucketWebhooksController {
    @Implement(bitbucketCodeProviderContract.webhook)
    receiveBitbucket() {
        return procedure(bitbucketCodeProviderContract.webhook)
            .use(
                accessPublic(
                    'Bitbucket calls this route with no session; guardBitbucketWebhook verifies the X-Hub-Signature HMAC over the raw body and claims the delivery before anything is dispatched'
                )
            )
            .effect(function* ({ input, context }) {
                return yield* Effect.gen(function* () {
                    // The body parser kept the signed bytes on the request; the
                    // HMAC is computed over exactly those. The shared parser must
                    // retain them for `x-hub-signature` too (BITBUCKET-WIRING.md).
                    const rawBody = (
                        context.request as unknown as { rawBody?: Buffer }
                    ).rawBody
                    const webhook = yield* guardBitbucketWebhook(input, rawBody)

                    if (webhook.skippedReason) {
                        return {
                            received: true,
                            deliveryId: webhook.deliveryId,
                            action: 'skipped',
                            reason: webhook.skippedReason,
                        } satisfies WebhookAck
                    }

                    if (webhook.eventKey === 'repo:push') {
                        if (!isBitbucketPushEvent(input.body)) {
                            return yield* new FleetInvalid({
                                reason: 'Malformed repo:push webhook payload',
                            })
                        }
                        return yield* handlePush(
                            input.body,
                            webhook.deliveryId,
                            webhook.bitbucketAppId,
                            webhook.workspace
                        )
                    }

                    if (webhook.eventType === 'pullrequest') {
                        if (!isBitbucketPullRequestEvent(input.body)) {
                            return yield* new FleetInvalid({
                                reason: 'Malformed pullrequest webhook payload',
                            })
                        }
                        return yield* handlePullRequest(
                            input.body,
                            webhook.eventKey,
                            webhook.deliveryId
                        )
                    }

                    // Any other verified Bitbucket event is acknowledged; no source
                    // claims it and retrying would not change that.
                    return {
                        received: true,
                        deliveryId: webhook.deliveryId,
                        action: 'skipped',
                        reason: `unhandled_event:${webhook.eventKey}`,
                    } satisfies WebhookAck
                })
            })
    }
}

/**
 * Gitea Webhooks Controller
 *
 * Receives Gitea project webhook deliveries (POST /webhooks/gitea). The handler runs
 * `guardGiteaWebhook` first — HMAC-SHA256 over the raw body (constant time) + durable
 * idempotency — so it only dispatches verified, first-seen events.
 *
 * Push events are offered to the runtime's trigger registry, the SAME path GitHub and GitLab
 * pushes use; the runtime owns branch filters, watch paths and auto-deploy toggles.
 * Pull-request events are orchestrated here because fleet owns the preview lifecycle (name,
 * quota admission, DNS, route, teardown), and the dispatch service reuses that machinery with
 * the PR head `refs/pull/<number>/head` as the deployment source.
 */
import { Controller } from '@nestjs/common'
import { Implement } from '@orpc/nest'
import { Effect } from 'effect'

import {
    isGiteaPullRequestEvent,
    isGiteaPushEvent,
    providersContract,
    type GiteaPullRequestEvent as GiteaPullRequestPayload,
    type GiteaPullRequestAttributes,
    type GiteaPushEvent,
} from '@deployer/fleet-contracts'
import { accessPublic, procedure } from '@deployer/nest-effect'

import { FleetInvalid } from '@/core/fleet.errors'
import {
    guardGiteaWebhook,
    repositoryUrlFromPayload,
} from '@/modules/providers/middleware/gitea-webhook-auth.middleware'

import { skipMarker } from '../../github/services/deployment-gate/deployment-gate'
import { DeploymentTriggerGateway } from '../../github/services/deployment-trigger/deployment-trigger.gateway'
import { GiteaAppsStore } from '../repositories/gitea-apps.repository'
import {
    GiteaWebhookDispatchService,
    type PreviewDispatchResult,
} from '../services/gitea-webhook-dispatch/gitea-webhook-dispatch.service'
import {
    giteaPrLifecycleAction,
    giteaSkipLabel,
    isDraftPullRequest,
    isForkPullRequest,
} from '../services/gitea-webhook-gates/gitea-webhook-gates'

type WebhookAck = {
    received: true
    deliveryId: string
    action?: string
    reason?: string
}

/**
 * A push Gitea will not let us deploy: a tag, a deleted branch, or a delivery without a commit.
 * The runtime source makes the same checks; skipping here avoids a pointless peer call.
 */
function pushSkipReason(payload: GiteaPushEvent): string | null {
    if (!payload.ref.startsWith('refs/heads/')) return 'not_a_branch'
    if (payload.after === '0000000000000000000000000000000000000000') {
        return 'branch_deleted'
    }
    if (typeof payload.after !== 'string' || payload.after === '') {
        return 'missing_commit'
    }
    return null
}

/** The title/body/label/draft/fork gates that apply to a pull request that wants a preview. */
function pullRequestPreviewGate(
    title: string,
    body: string | null | undefined,
    attributes: GiteaPullRequestAttributes,
    labels: GiteaPullRequestPayload['pull_request']['labels']
): { skip: false } | { skip: true; reason: string } {
    const marker = skipMarker(title, body)
    if (marker) return { skip: true, reason: `marker:${marker}` }

    const label = giteaSkipLabel(attributes.labels, labels)
    if (label) return { skip: true, reason: `label:${label}` }

    if (isDraftPullRequest(title, attributes)) {
        return { skip: true, reason: 'pr_draft' }
    }
    if (isForkPullRequest(attributes)) {
        // The runtime's preview fork gate is GitHub-provenance only today. Do not build an
        // untrusted fork under the target project's environment by accident.
        return { skip: true, reason: 'pr_fork_not_supported' }
    }
    return { skip: false }
}

const handlePush = Effect.fn('GiteaWebhooksController.handlePush')(function* (
    payload: GiteaPushEvent,
    deliveryId: string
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

    const head = payload.head_commit
    const marker = skipMarker(
        head?.message,
        ...(payload.commits ?? []).map((commit) => commit.message)
    )
    if (marker) {
        return {
            received: true,
            deliveryId,
            action: 'skipped',
            reason: `marker:${marker}`,
        } satisfies WebhookAck
    }

    // The runtime's `gitea-push` source owns repository→service resolution, branch triggers,
    // watch paths and the auto-deploy toggles; fleet only authenticated the delivery.
    const gateway = yield* DeploymentTriggerGateway
    const relayed = yield* gateway.relay({
        provider: 'gitea',
        eventName: 'push',
        deliveryId,
        payload,
    })
    if (!relayed.dispatched) {
        return {
            received: true,
            deliveryId,
            action: 'skipped',
            reason: relayed.reason ?? 'not_deployable:gitea-push',
        } satisfies WebhookAck
    }
    return {
        received: true,
        deliveryId,
        action: 'deployed',
        reason: `trigger:${relayed.sourceId ?? 'unknown'}:${relayed.deploymentId ?? ''}`,
    } satisfies WebhookAck
})

const handlePullRequest = Effect.fn(
    'GiteaWebhooksController.handlePullRequest'
)(function* (
    payload: GiteaPullRequestPayload,
    deliveryId: string,
    projectUrl: string | null
) {
    const attributes = payload.pull_request
    const action = giteaPrLifecycleAction(attributes, payload.action)
    if (action === 'ignored') {
        return {
            received: true,
            deliveryId,
            action: 'skipped',
            reason: `pull_request:${payload.action}`,
        } satisfies WebhookAck
    }

    const repositoryUrl = projectUrl ?? repositoryUrlFromPayload(payload)
    if (repositoryUrl === null) {
        return {
            received: true,
            deliveryId,
            action: 'skipped',
            reason: 'pull_request:missing_repository_url',
        } satisfies WebhookAck
    }

    const wantsPreview =
        action === 'open' || action === 'update' || action === 'reopen'

    // A preview must build the PR HEAD. A teardown can fall back to the base
    // commit because it only needs the name the create path derived.
    const headSha = attributes.head.sha
    const commitSha = headSha || attributes.base.sha
    if (
        (wantsPreview && (typeof headSha !== 'string' || headSha === '')) ||
        typeof commitSha !== 'string' ||
        commitSha === ''
    ) {
        return {
            received: true,
            deliveryId,
            action: 'skipped',
            reason: 'pull_request:missing_commit',
        } satisfies WebhookAck
    }

    if (wantsPreview) {
        const gate = pullRequestPreviewGate(
            attributes.title,
            attributes.body,
            attributes,
            attributes.labels
        )
        if (gate.skip) {
            return {
                received: true,
                deliveryId,
                action: 'skipped',
                reason: gate.reason,
            } satisfies WebhookAck
        }
    }

    const apps = yield* GiteaAppsStore
    const linked = yield* apps.findServicesBySourceUrl(repositoryUrl)
    if (linked.length === 0) {
        yield* Effect.logWarning(
            `pull_request ${action} on ${repositoryUrl} ignored: no service is linked to it`
        )
        return {
            received: true,
            deliveryId,
            action: 'skipped',
            reason: 'pull_request:no_linked_service',
        } satisfies WebhookAck
    }

    const dispatch = yield* GiteaWebhookDispatchService
    const outcomes: PreviewDispatchResult[] = []
    for (const service of linked) {
        outcomes.push(
            yield* dispatch.dispatchPullRequest({
                action,
                repositoryUrl,
                prNumber: attributes.number,
                title: attributes.title,
                sourceBranch: attributes.head.ref,
                targetBranch: attributes.base.ref,
                commitSha,
                pullRequestUrl: attributes.html_url ?? null,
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
            reason: 'pull_request:no_outcome',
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
export class GiteaWebhooksController {
    @Implement(providersContract.code.gitea.webhook)
    receiveGitea() {
        return procedure(providersContract.code.gitea.webhook)
            .use(
                accessPublic(
                    'Gitea calls this route with no session; guardGiteaWebhook verifies the X-Gitea-Signature HMAC over the raw body before anything is dispatched'
                )
            )
            .effect(function* ({ input, context }) {
                return yield* Effect.gen(function* () {
                    // The body parser kept the signed bytes on the request; the
                    // HMAC is computed over exactly those.
                    const rawBody = (
                        context.request as unknown as { rawBody?: Buffer }
                    ).rawBody
                    const { eventType, deliveryId, projectUrl, skippedReason } =
                        yield* guardGiteaWebhook(input, rawBody)

                    if (skippedReason) {
                        return {
                            received: true,
                            deliveryId,
                            action: 'skipped',
                            reason: skippedReason,
                        } satisfies WebhookAck
                    }

                    if (eventType === 'push') {
                        if (!isGiteaPushEvent(eventType, input.body)) {
                            return yield* new FleetInvalid({
                                reason: 'Malformed push webhook payload',
                            })
                        }
                        return yield* handlePush(input.body, deliveryId)
                    }

                    if (eventType === 'pull_request') {
                        if (!isGiteaPullRequestEvent(eventType, input.body)) {
                            return yield* new FleetInvalid({
                                reason: 'Malformed pull_request webhook payload',
                            })
                        }
                        return yield* handlePullRequest(
                            input.body,
                            deliveryId,
                            projectUrl
                        )
                    }

                    // Any other verified Gitea event (issues, releases, repository, …) is
                    // acknowledged; no source claims it and retrying would not change that.
                    return {
                        received: true,
                        deliveryId,
                        action: 'skipped',
                        reason: `unhandled_event:${eventType}`,
                    } satisfies WebhookAck
                })
            })
    }
}

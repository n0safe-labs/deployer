/**
 * GitLab Webhooks Controller
 *
 * Receives GitLab project webhook deliveries (POST /webhooks/gitlab). The handler runs
 * `guardGitlabWebhook` first — token verification (constant time) + durable idempotency — so it
 * only dispatches verified, first-seen events.
 *
 * Push events are offered to the runtime's trigger registry, the SAME path GitHub pushes use;
 * the runtime owns branch filters, watch paths and auto-deploy toggles. Merge-request events are
 * orchestrated here because fleet owns the preview lifecycle (name, quota admission, DNS, route,
 * teardown), and the dispatch service reuses that machinery with the MR ref as the deployment
 * source.
 *
 * File naming follows the webhook standard: `<provider>.webhooks.controller.ts`.
 */
import { Controller } from '@nestjs/common'
import { Implement } from '@orpc/nest'
import { Effect } from 'effect'

import {
    isGitlabMergeRequestEvent,
    isGitlabPushEvent,
    providersContract,
    type GitlabMergeRequestAttributes,
    type GitlabMergeRequestEvent as GitlabMergeRequestPayload,
    type GitlabPushEvent,
} from '@deployer/fleet-contracts'
import { accessPublic, procedure } from '@deployer/nest-effect'

import { FleetInvalid } from '@/core/fleet.errors'
import { guardGitlabWebhook } from '@/modules/providers/middleware/gitlab-webhook-auth.middleware'

import { skipMarker } from '../../github/services/deployment-gate/deployment-gate'
import { DeploymentTriggerGateway } from '../../github/services/deployment-trigger/deployment-trigger.gateway'
import { GitlabAppsStore } from '../repositories/gitlab-apps.repository'
import {
    GitlabWebhookDispatchService,
    type PreviewDispatchResult,
} from '../services/gitlab-webhook-dispatch/gitlab-webhook-dispatch.service'
import {
    gitlabMrLifecycleAction,
    gitlabSkipLabel,
    isDraftMergeRequest,
    isForkMergeRequest,
} from '../services/gitlab-webhook-gates/gitlab-webhook-gates'

type WebhookAck = {
    received: true
    deliveryId: string
    action?: string
    reason?: string
}

/** The project's canonical web URL, whichever field this GitLab version sent. */
function projectUrlOf(payload: {
    project?: { web_url?: string; homepage?: string }
}): string | null {
    const url = payload.project?.web_url ?? payload.project?.homepage
    return typeof url === 'string' && url.trim() !== '' ? url.trim() : null
}

/**
 * A push GitLab will not let us deploy: a tag, a deleted branch, or a delivery without a commit.
 * The runtime source makes the same checks; skipping here avoids a pointless peer call.
 */
function pushSkipReason(payload: GitlabPushEvent): string | null {
    if (!payload.ref.startsWith('refs/heads/')) return 'not_a_branch'
    if (payload.after === '0000000000000000000000000000000000000000') {
        return 'branch_deleted'
    }
    const commitSha = payload.checkout_sha ?? payload.after
    if (typeof commitSha !== 'string' || commitSha === '') {
        return 'missing_commit'
    }
    return null
}

/** The title/body/label/draft/fork gates that apply to a merge request that wants a preview. */
function mergeRequestPreviewGate(
    title: string,
    description: string | null | undefined,
    attributes: GitlabMergeRequestAttributes,
    labels: GitlabMergeRequestPayload['labels']
): { skip: false } | { skip: true; reason: string } {
    const marker = skipMarker(title, description)
    if (marker) return { skip: true, reason: `marker:${marker}` }

    const label = gitlabSkipLabel(attributes.labels, labels)
    if (label) return { skip: true, reason: `label:${label}` }

    if (isDraftMergeRequest(title, attributes)) {
        return { skip: true, reason: 'mr_draft' }
    }
    if (isForkMergeRequest(attributes)) {
        // The runtime's preview fork gate is GitHub-provenance only today. Do not build an
        // untrusted fork under the target project's environment by accident.
        return { skip: true, reason: 'mr_fork_not_supported' }
    }
    return { skip: false }
}

const handlePush = Effect.fn('GitlabWebhooksController.handlePush')(function* (
    payload: GitlabPushEvent,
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

    const head = payload.commits?.at(-1)
    const marker = skipMarker(payload.message, head?.message, head?.title)
    if (marker) {
        return {
            received: true,
            deliveryId,
            action: 'skipped',
            reason: `marker:${marker}`,
        } satisfies WebhookAck
    }

    // The runtime's `gitlab-push` source owns repository→service resolution, branch triggers,
    // watch paths and the auto-deploy toggles; fleet only authenticated the delivery.
    const gateway = yield* DeploymentTriggerGateway
    const relayed = yield* gateway.relay({
        provider: 'gitlab',
        eventName: 'push',
        deliveryId,
        payload,
    })
    if (!relayed.dispatched) {
        return {
            received: true,
            deliveryId,
            action: 'skipped',
            reason: relayed.reason ?? 'not_deployable:gitlab-push',
        } satisfies WebhookAck
    }
    return {
        received: true,
        deliveryId,
        action: 'deployed',
        reason: `trigger:${relayed.sourceId ?? 'unknown'}:${relayed.deploymentId ?? ''}`,
    } satisfies WebhookAck
})

const handleMergeRequest = Effect.fn(
    'GitlabWebhooksController.handleMergeRequest'
)(function* (
    payload: GitlabMergeRequestPayload,
    deliveryId: string,
    projectUrl: string | null
) {
    const attributes = payload.object_attributes
    const action = gitlabMrLifecycleAction(attributes)
    if (action === 'ignored') {
        return {
            received: true,
            deliveryId,
            action: 'skipped',
            reason: `merge_request:${attributes.action ?? attributes.state ?? 'unknown'}`,
        } satisfies WebhookAck
    }

    const repositoryUrl = projectUrl ?? projectUrlOf(payload)
    if (repositoryUrl === null) {
        return {
            received: true,
            deliveryId,
            action: 'skipped',
            reason: 'merge_request:missing_project_url',
        } satisfies WebhookAck
    }

    const commitSha = attributes.last_commit?.id ?? ''
    const wantsPreview =
        action === 'open' || action === 'update' || action === 'reopen'
    if (wantsPreview) {
        if (commitSha === '') {
            return {
                received: true,
                deliveryId,
                action: 'skipped',
                reason: 'merge_request:missing_commit',
            } satisfies WebhookAck
        }
        const gate = mergeRequestPreviewGate(
            attributes.title,
            attributes.description,
            attributes,
            payload.labels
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

    const apps = yield* GitlabAppsStore
    const linked = yield* apps.findServicesBySourceUrl(repositoryUrl)
    if (linked.length === 0) {
        yield* Effect.logWarning(
            `merge_request ${action} on ${repositoryUrl} ignored: no service is linked to it`
        )
        return {
            received: true,
            deliveryId,
            action: 'skipped',
            reason: 'merge_request:no_linked_service',
        } satisfies WebhookAck
    }

    const dispatch = yield* GitlabWebhookDispatchService
    const outcomes: PreviewDispatchResult[] = []
    for (const service of linked) {
        outcomes.push(
            yield* dispatch.dispatchMergeRequest({
                action,
                repositoryUrl,
                iid: attributes.iid,
                title: attributes.title,
                sourceBranch: attributes.source_branch,
                targetBranch: attributes.target_branch,
                commitSha,
                mergeRequestUrl: attributes.url ?? null,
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
            reason: 'merge_request:no_outcome',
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
export class GitlabWebhooksController {
    @Implement(providersContract.code.gitlab.webhook)
    receiveGitlab() {
        return procedure(providersContract.code.gitlab.webhook)
            .use(
                accessPublic(
                    'GitLab calls this route with no session; guardGitlabWebhook verifies the X-Gitlab-Token (constant time) and claims the delivery before anything is dispatched'
                )
            )
            .effect(function* ({ input }) {
                return yield* Effect.gen(function* () {
                    const { eventType, deliveryId, projectUrl, skippedReason } =
                        yield* guardGitlabWebhook(input)

                    if (skippedReason) {
                        return {
                            received: true,
                            deliveryId,
                            action: 'skipped',
                            reason: skippedReason,
                        } satisfies WebhookAck
                    }

                    if (eventType === 'push') {
                        if (!isGitlabPushEvent(eventType, input.body)) {
                            return yield* new FleetInvalid({
                                reason: 'Malformed push webhook payload',
                            })
                        }
                        return yield* handlePush(input.body, deliveryId)
                    }

                    if (eventType === 'merge_request') {
                        if (!isGitlabMergeRequestEvent(eventType, input.body)) {
                            return yield* new FleetInvalid({
                                reason: 'Malformed merge_request webhook payload',
                            })
                        }
                        return yield* handleMergeRequest(
                            input.body,
                            deliveryId,
                            projectUrl
                        )
                    }

                    // C01: tags and releases used to be acknowledged and dropped.
                    // The runtime source owns the tag-pattern/release gates; fleet
                    // only authenticated the delivery and relays it, exactly like
                    // a push.
                    if (eventType === 'tag_push' || eventType === 'tag') {
                        const gateway = yield* DeploymentTriggerGateway
                        const relayed = yield* gateway.relay({
                            provider: 'gitlab',
                            eventName: 'tag',
                            deliveryId,
                            payload: input.body,
                        })
                        return {
                            received: true,
                            deliveryId,
                            action: relayed.dispatched ? 'deployed' : 'skipped',
                            reason: relayed.dispatched
                                ? `trigger:${relayed.sourceId ?? 'unknown'}:${relayed.deploymentId ?? ''}`
                                : (relayed.reason ??
                                  'not_deployable:gitlab-tag'),
                        } satisfies WebhookAck
                    }

                    if (eventType === 'release') {
                        const gateway = yield* DeploymentTriggerGateway
                        const relayed = yield* gateway.relay({
                            provider: 'gitlab',
                            eventName: 'release',
                            deliveryId,
                            payload: input.body,
                        })
                        return {
                            received: true,
                            deliveryId,
                            action: relayed.dispatched ? 'deployed' : 'skipped',
                            reason: relayed.dispatched
                                ? `trigger:${relayed.sourceId ?? 'unknown'}:${relayed.deploymentId ?? ''}`
                                : (relayed.reason ??
                                  'not_deployable:gitlab-release'),
                        } satisfies WebhookAck
                    }

                    // Any other verified GitLab event (issues, pipelines, system hooks) is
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

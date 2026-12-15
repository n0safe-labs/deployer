/**
 * GitHub Webhooks Controller
 *
 * Receives GitHub App webhook deliveries (POST /webhooks/github). The handler runs the
 * `guardGithubWebhook` route guard first — signature verification (the GitHub challenge) +
 * idempotency — so it only dispatches verified, first-seen events.
 *
 * File naming follows the webhook standard: `<provider>.webhooks.controller.ts`.
 * The guard lives in `providers/middleware/`, NOT next to the controllers.
 */
import { Controller } from '@nestjs/common'
import { Implement } from '@orpc/nest'
import { Effect } from 'effect'

import { changedFilesFromPush } from '@deployer/contracts-entities'
import {
    isPullRequestWebhook,
    isInstallationWebhook,
    isPushWebhook,
    providersContract,
} from '@deployer/fleet-contracts'
import {
    type PullRequestEvent,
    type InstallationEvent,
    type InstallationRepositoriesEvent,
    type PushEvent,
} from '@deployer/fleet-contracts'
import { accessPublic, procedure } from '@deployer/nest-effect'
import { describeFailure, recover } from '@deployer/shared/core/utils/effects'

import { FleetInvalid } from '@/core/fleet.errors'
import { guardGithubWebhook } from '@/modules/providers/middleware/github-webhook-auth.middleware'

import { GithubAppsStore } from '../repositories/github-apps.repository'
import {
    isTagRef,
    shortRef,
    skipMarker,
} from '../services/deployment-gate/deployment-gate'
import { DeploymentTriggerGateway } from '../services/deployment-trigger/deployment-trigger.gateway'
import {
    GithubDeploymentRuleService,
    globMatch,
} from '../services/github-deployment-rule/github-deployment-rule.service'
import {
    GithubPreviewReporter,
    type PreviewReportState,
} from '../services/github-preview-reporter.service'
import {
    GithubWebhookDispatchService,
    type PreviewDispatchResult,
} from '../services/github-webhook-dispatch/github-webhook-dispatch.service'

type WebhookAck = {
    received: true
    deliveryId: string
    action?: string
    reason?: string
}

/** The URL GitHub should show for a preview, with the scheme the URL pattern omits. */
function previewUrl(resolved: string | undefined): string | null {
    if (!resolved) return null
    return /^https?:\/\//.test(resolved) ? resolved : `https://${resolved}`
}

/**
 * DEPLOY-099: report the outcome on the PR (commit status + one comment). A GitHub
 * failure is logged and swallowed: the webhook already did its work.
 */
const reportPreview = Effect.fn('GithubWebhooksController.reportPreview')(
    function* (input: {
        owner: string
        repo: string
        commitSha: string
        prNumber: number
        state: PreviewReportState
        description: string
        previewUrl: string | null
    }) {
        const reporter = yield* GithubPreviewReporter
        yield* recover(reporter.report(input), (error) =>
            Effect.logWarning(
                `GitHub report failed for PR #${String(input.prNumber)}: ${describeFailure(error)}`
            )
        )
    }
)

/**
 * DEPLOY-098/097: is a push worth dispatching? A skip marker in the head commit
 * skips every linked service; otherwise the projects' rules decide, and the event
 * is skipped only when every linked service's rule says so.
 */
const pushSkipReason = Effect.fn('GithubWebhooksController.pushSkipReason')(
    function* (payload: PushEvent) {
        const marker = skipMarker(payload.head_commit?.message)
        if (marker) return `marker:${marker}`

        const apps = yield* GithubAppsStore
        const linked = yield* apps.findServicesBySourceUrl(
            payload.repository.html_url
        )
        if (linked.length === 0) return null

        const rules = yield* GithubDeploymentRuleService
        const tag = isTagRef(payload.ref)
        const refName = shortRef(payload.ref)
        const decisions = yield* Effect.forEach(
            linked,
            (service) =>
                rules.resolveAction({
                    projectId: service.projectId,
                    event: tag ? 'tag' : 'push',
                    ...(tag ? { tag: refName } : { branch: refName }),
                    changedFiles: changedFilesFromPush(payload),
                }),
            { concurrency: 1 }
        )
        const skipped = decisions.filter((d) => d.action === 'skip')
        return skipped.length === decisions.length
            ? (skipped[0]?.reason ?? 'rule:skip')
            : null
    }
)

/**
 * Handle GitHub `installation` / `installation_repositories` webhooks.
 *
 * When a user installs the GitHub App on their repos (or adds repos to an
 * existing install), GitHub POSTs an `installation` event with the
 * installation payload. We match the row by `app_id` and persist the
 * `installation_id` so repo listing / checkout can use the app's
 * installation credentials.
 *
 * The payload is already narrowed by `isInstallationWebhook` (header +
 * `installation.id`/`app_id` numeric check), so no runtime guards remain.
 */
const handleInstallation = Effect.fn(
    'GithubWebhooksController.handleInstallation'
)(function* (
    payload: InstallationEvent | InstallationRepositoriesEvent,
    deliveryId: string,
    eventType: string
) {
    const apps = yield* GithubAppsStore
    const action = payload.action
    const { id: installationId, app_id: appId } = payload.installation

    // Remove installation (app uninstalled / suspended).
    if (action === 'deleted' || action === 'suspend') {
        yield* apps.setInstallation(String(appId), null)
        yield* Effect.logInfo(
            `GitHub App ${String(appId)} installation ${action} — cleared installation id`
        )
        return {
            received: true,
            deliveryId,
            action,
            reason: `installation:${action}`,
        } satisfies WebhookAck
    }

    // Persist the installation id on the matching app row (action: created / added / unsuspend).
    const updated = yield* apps.setInstallation(
        String(appId),
        String(installationId)
    )

    if (updated) {
        yield* Effect.logInfo(
            `GitHub App ${String(appId)} installation recorded: ${String(installationId)} (action=${action}, event=${eventType})`
        )
        return {
            received: true,
            deliveryId,
            action,
            reason: `installation:${action}`,
        } satisfies WebhookAck
    }

    yield* Effect.logWarning(
        `GitHub App ${String(appId)} not found in DB — installation ${String(installationId)} not recorded`
    )
    return {
        received: true,
        deliveryId,
        action,
        reason: 'installation:app_not_found',
    } satisfies WebhookAck
})

/**
 * `preview*` means "any branch whose name starts with `preview`", which includes `preview/smoke`.
 * The shared glob treats `*` as within one path segment, so a prefix pattern (no `/`, ending in
 * `*`) is matched as a prefix here; anything else keeps the segment glob.
 */
function previewPatternMatches(pattern: string, branch: string): boolean {
    return !pattern.includes('/') && pattern.endsWith('*')
        ? branch.startsWith(pattern.slice(0, -1))
        : globMatch(pattern, branch)
}

/**
 * A push to a branch the service lists as a preview branch (`providerConfig.previewBranches`,
 * glob patterns). One repository can be linked to several services; each is checked against its
 * own patterns, and only a match provisions a preview. Returns null when no service matched, so
 * the caller relaying the push normally is unchanged.
 */
const handleBranchPreview = Effect.fn(
    'GithubWebhooksController.handleBranchPreview'
)(function* (payload: PushEvent, deliveryId: string) {
    const branch =
        typeof payload.ref === 'string'
            ? payload.ref.replace(/^refs\/heads\//, '')
            : ''
    const commitSha = payload.head_commit?.id ?? payload.after
    const repositoryUrl = payload.repository.html_url
    if (branch === '' || commitSha === '' || repositoryUrl === '') {
        yield* Effect.logWarning(
            `branch preview skipped: branch='${branch}' sha='${commitSha}' repo='${repositoryUrl}'`
        )
        return null
    }

    const apps = yield* GithubAppsStore
    const linked = yield* apps.findServicesBySourceUrl(repositoryUrl)
    yield* Effect.logInfo(
        `branch preview check: branch=${branch} repo=${repositoryUrl} linked=${String(linked.length)}`
    )
    if (linked.length === 0) return null

    const dispatch = yield* GithubWebhookDispatchService
    const outcomes: PreviewDispatchResult[] = []
    for (const service of linked) {
        const config = service.providerConfig as {
            previewBranches?: unknown
        } | null
        const patterns = Array.isArray(config?.previewBranches)
            ? config.previewBranches.filter(
                  (entry): entry is string =>
                      typeof entry === 'string' && entry.trim() !== ''
              )
            : []
        yield* Effect.logInfo(
            `branch preview candidate: service=${service.id} patterns=${JSON.stringify(patterns)} match=${String(patterns.some((pattern) => previewPatternMatches(pattern, branch)))}`
        )
        if (
            patterns.length === 0 ||
            !patterns.some((pattern) => previewPatternMatches(pattern, branch))
        ) {
            continue
        }
        outcomes.push(
            yield* dispatch.dispatchBranchEvent({
                branchName: branch,
                commitSha,
                serviceId: service.id,
                repositoryUrl,
                deliveryId,
                payload,
            })
        )
    }
    if (outcomes.length === 0) return null

    const reason = outcomes
        .map((entry) => `${entry.previewName ?? 'preview'}:${entry.reason}`)
        .join(',')
    const allSkipped = outcomes.every((entry) => entry.action === 'skipped')
    return {
        received: true,
        deliveryId,
        action: allSkipped ? 'skipped' : 'previewed',
        reason,
    } satisfies WebhookAck
})

const handlePullRequest = Effect.fn(
    'GithubWebhooksController.handlePullRequest'
)(function* (payload: PullRequestEvent, deliveryId: string) {
    const apps = yield* GithubAppsStore
    const dispatch = yield* GithubWebhookDispatchService
    const action = payload.action

    // Only dispatch lifecycle actions we orchestrate; acknowledge the rest
    // (edited, labeled, review_requested, ...) without side effects.
    if (
        action !== 'opened' &&
        action !== 'synchronize' &&
        action !== 'reopened' &&
        action !== 'closed'
    ) {
        return {
            received: true,
            deliveryId,
            action,
            reason: `pull_request:${action}`,
        } satisfies WebhookAck
    }

    const { number: prNumber, head, merged } = payload.pull_request
    const branchName = head.ref
    const commitSha = head.sha

    // Resolve the service(s) the repository is linked to. Without a link there is nothing to
    // provision a preview for: say so rather than pass the repository name as a service id.
    const repository = payload.repository as Partial<{
        owner: { login?: string }
        name: string
        full_name: string
        html_url: string
    }>
    const repositoryUrl = repository.html_url
    const linked =
        typeof repositoryUrl === 'string'
            ? yield* apps.findServicesBySourceUrl(repositoryUrl)
            : []
    if (linked.length === 0) {
        yield* Effect.logWarning(
            `pull_request ${action} on ${repository.full_name ?? 'unknown repository'} ignored: no service is linked to it`
        )
        return {
            received: true,
            deliveryId,
            action,
            reason: 'pull_request:no_linked_service',
        } satisfies WebhookAck
    }

    // One repository can be linked to several services; each PR preview (and its project's
    // `github_deployment_rules`) is per service, so dispatch once per link with its projectId.
    // A relayed or fixture payload may omit owner/name; the report is optional.
    const owner = repository.owner?.login ?? ''
    const repositoryName = repository.name ?? ''

    // DEPLOY-098: a `[skip deploy]` / `[skip ci]` marker in the PR title asks for no
    // preview. GitHub still gets the answer, so the PR does not look stuck.
    const marker = skipMarker(
        payload.pull_request.title,
        payload.pull_request.body
    )
    if (marker) {
        if (owner && repositoryName) {
            yield* reportPreview({
                owner,
                repo: repositoryName,
                commitSha,
                prNumber,
                state: 'success',
                description: `Skipped: ${marker}`,
                previewUrl: null,
            })
        }
        return {
            received: true,
            deliveryId,
            action: 'skipped',
            reason: `marker:${marker}`,
        } satisfies WebhookAck
    }

    const outcomes: PreviewDispatchResult[] = []
    for (const service of linked) {
        outcomes.push(
            yield* dispatch.dispatchPrEvent({
                // Narrowed by the equality checks above to GithubPrAction.
                action,
                prNumber,
                branchName,
                commitSha,
                merged: Boolean(merged),
                serviceId: service.id,
                projectId: service.projectId,
                deliveryId,
                // PROJ-164: the verified body, so the single-service fallback can be relayed when the
                // stored graph cannot produce a preview run plan.
                payload,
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
    // DEPLOY-099: one PR comment / one check for the PR, so the FIRST linked service
    // is the one reported (its preview is the one the developer opens).
    if (owner && repositoryName) {
        const skipped = first.action === 'skipped'
        yield* reportPreview({
            owner,
            repo: repositoryName,
            commitSha,
            prNumber,
            state: skipped
                ? 'success'
                : first.runId === undefined && first.action !== 'cleaned'
                  ? 'pending'
                  : 'success',
            description: skipped
                ? `Skipped: ${first.reason}`
                : first.action === 'cleaned'
                  ? `Preview removed (${first.reason})`
                  : first.runId === undefined
                    ? `Deploy triggered (${first.reason})`
                    : `Preview ready (${first.reason})`,
            previewUrl:
                first.action === 'cleaned'
                    ? null
                    : previewUrl(first.resolvedUrl),
        })
    }

    return {
        received: true,
        deliveryId,
        action: first.action,
        reason: outcomes
            .map((outcome) =>
                outcome.runId === undefined
                    ? outcome.reason
                    : `${outcome.reason}:run:${outcome.runId}`
            )
            .join(','),
    } satisfies WebhookAck
})

// T032: Webhook-driven preview create/update orchestration.
// T036: Webhook idempotency keys and duplicate-delivery handling.
@Controller()
export class GithubWebhooksController {
    @Implement(providersContract.code.github.webhook)
    receive() {
        return procedure(providersContract.code.github.webhook)
            .use(
                accessPublic(
                    'GitHub calls this route with no session; guardGithubWebhook verifies the HMAC over the raw body before anything is dispatched'
                )
            )
            .effect(function* ({ input, context }) {
                return yield* Effect.gen(function* () {
                    // The body parser kept the signed bytes on the request; the
                    // HMAC is computed over exactly those.
                    const rawBody = (
                        context.request as unknown as { rawBody?: Buffer }
                    ).rawBody
                    const { eventType, deliveryId, skippedReason } =
                        yield* guardGithubWebhook(input, rawBody)

                    // T036: duplicate delivery — the guard short-circuited
                    if (skippedReason) {
                        return {
                            received: true,
                            deliveryId,
                            action: 'skipped',
                            reason: skippedReason,
                        } satisfies WebhookAck
                    }

                    // `input` is the DETAILED webhook input:
                    //   { body: WebhookEvent, headers: { "x-github-event"?, ... } }
                    // `input.body` is typed as the SDK's `WebhookEvent` union via
                    // the contract's passthrough schema (z.custom<WebhookEvent>).
                    // The type guards narrow the union to the exact SDK payload
                    // for the event — no blind casts.
                    const payload = input.body

                    if (eventType === 'pull_request') {
                        if (!isPullRequestWebhook(eventType, payload)) {
                            return yield* new FleetInvalid({
                                reason: 'Malformed pull_request webhook payload',
                            })
                        }
                        return yield* handlePullRequest(payload, deliveryId)
                    }

                    if (
                        eventType === 'installation' ||
                        eventType === 'installation_repositories'
                    ) {
                        if (!isInstallationWebhook(eventType, payload)) {
                            return yield* new FleetInvalid({
                                reason: 'Malformed installation webhook payload',
                            })
                        }
                        return yield* handleInstallation(
                            payload,
                            deliveryId,
                            eventType
                        )
                    }

                    // DEPLOY-098: a `[skip deploy]` / `[skip ci]` marker or a project rule can
                    // gate a push before it reaches the trigger registry.
                    if (
                        eventType === 'push' &&
                        isPushWebhook(eventType, payload)
                    ) {
                        yield* Effect.logInfo(
                            `push block entered: ref=${payload.ref}`
                        )
                        // A branch the service lists as a preview branch gets a preview instead of
                        // a deploy of the tracked branch: same route/DNS machinery as a PR preview,
                        // named after the branch. Checked BEFORE the deploy rules — those govern a
                        // deploy, and their no-match fallback must not swallow a preview.
                        const previewed = yield* handleBranchPreview(
                            payload,
                            deliveryId
                        )
                        if (previewed !== null) return previewed
                        const skip = yield* pushSkipReason(payload)
                        yield* Effect.logInfo(
                            `push gate: skip=${skip ?? 'none'}`
                        )
                        if (skip) {
                            return {
                                received: true,
                                deliveryId,
                                action: 'skipped',
                                reason: skip,
                            } satisfies WebhookAck
                        }
                    }

                    // Everything else is offered to runtime's trigger registry: a `push` that
                    // matches a linked service deploys it, anything no source claims (issues,
                    // stars, releases…) is a normal skip.
                    const gateway = yield* DeploymentTriggerGateway
                    const relayed = yield* gateway.relay({
                        provider: 'github',
                        eventName: eventType,
                        deliveryId,
                        payload,
                    })
                    if (!relayed.dispatched) {
                        return {
                            received: true,
                            deliveryId,
                            action: 'skipped',
                            reason:
                                relayed.reason ??
                                `unhandled_event:${eventType}`,
                        } satisfies WebhookAck
                    }
                    return {
                        received: true,
                        deliveryId,
                        action: 'deployed',
                        reason: `trigger:${relayed.sourceId ?? 'unknown'}:${relayed.deploymentId ?? ''}`,
                    } satisfies WebhookAck
                })
            })
    }
}

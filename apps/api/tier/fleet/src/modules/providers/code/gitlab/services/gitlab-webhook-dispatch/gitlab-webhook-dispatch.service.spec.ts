import { Effect } from 'effect'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { provideTo } from '@n0safe-labs/effect-core'

import {
    DomainRouting,
    type DomainRoutingShape,
} from '@/core/ports/domain-routing.port'
import {
    PreviewCleanupPolicy,
    type PreviewCleanupPolicyShape,
    PreviewNaming,
    type PreviewNamingShape,
} from '@/core/ports/preview-policy.port'

import {
    PreviewLifecycleEventService,
    type PreviewLifecycleEventServiceShape,
} from '../../../github/events/preview-lifecycle-event.service'
import {
    PreviewEnvironmentStore,
    type PreviewEnvironmentStoreShape,
} from '../../../github/repositories/preview-environment.repository'
import {
    DeploymentTriggerGateway,
    type DeploymentTriggerGatewayShape,
} from '../../../github/services/deployment-trigger/deployment-trigger.gateway'
import {
    PreviewProvisioningService,
    type PreviewProvisioningServiceShape,
} from '../../../github/services/preview-provisioning/preview-provisioning.service'
import {
    GitlabPreviewReporter,
    type GitlabPreviewReporterShape,
} from '../gitlab-preview-reporter/gitlab-preview-reporter.service'

import {
    GitlabWebhookDispatchService,
    type GitlabMergeRequestEvent,
} from './gitlab-webhook-dispatch.service'

const event: GitlabMergeRequestEvent = {
    action: 'open',
    repositoryUrl: 'https://gitlab.example.com/acme/app',
    iid: 7,
    title: 'Add checkout flow',
    sourceBranch: 'feature/checkout',
    targetBranch: 'main',
    commitSha: 'c5f3a1b2c3d4e5f60718293a4b5c6d7e8f901234',
    mergeRequestUrl: 'https://gitlab.example.com/acme/app/-/merge_requests/7',
    serviceId: 'svc-1',
    deliveryId: 'event-uuid-1',
}

/** Let the detached provisioning/cleanup fiber run. */
const settle = () => new Promise((resolve) => setTimeout(resolve, 0))

function setup() {
    const naming = {
        buildPreviewName: vi.fn((_input: unknown) =>
            Effect.succeed({
                previewName: 'pr-7',
                resolvedUrl: 'preview-pr-7.example.com',
            })
        ),
    }
    const cleanupPolicy = {
        shouldCleanup: vi.fn(() => ({ cleanup: true, reason: 'pr_closed' })),
    }
    const lifecycle = { emitEffect: vi.fn(() => Effect.void) }
    const provisioning = {
        canProvisionPreview: vi.fn(() =>
            Effect.succeed({ allowed: true, reason: 'admitted' })
        ),
        enqueuePreview: vi.fn(() =>
            Effect.succeed({
                accepted: true,
                reason: 'preview_provisioning_queued',
            })
        ),
        cleanupPreview: vi.fn(() => Effect.succeed({})),
    }
    const routing = {
        resolveServiceUrls: vi.fn(() =>
            Effect.succeed([{ domain: 'example.com', isPrimary: true }])
        ),
    }
    const store = {
        findPolicyForService: vi.fn(() =>
            Effect.succeed({ ttlHours: 72, maxPreviews: 3 })
        ),
    }
    const gateway = {
        triggerDeployment: vi.fn((_input: unknown) =>
            Effect.succeed({
                deploymentId: 'dep-1',
                status: 'queued',
            })
        ),
        teardownPreview: vi.fn(() =>
            Effect.succeed({
                deploymentId: 'dep-1',
                cancelled: true,
                resourceRemoved: true,
                alreadyGone: false,
            })
        ),
    }
    const reporter = {
        report: vi.fn((): Effect.Effect<{ reported: boolean }, unknown> =>
            Effect.succeed({ reported: true })
        ),
    }
    const service = provideTo(
        new GitlabWebhookDispatchService.live(),
        (effect) =>
            effect.pipe(
                Effect.provideService(
                    PreviewNaming,
                    naming as unknown as PreviewNamingShape
                ),
                Effect.provideService(
                    PreviewCleanupPolicy,
                    cleanupPolicy as unknown as PreviewCleanupPolicyShape
                ),
                Effect.provideService(
                    PreviewLifecycleEventService,
                    lifecycle as unknown as PreviewLifecycleEventServiceShape
                ),
                Effect.provideService(
                    PreviewProvisioningService,
                    provisioning as unknown as PreviewProvisioningServiceShape
                ),
                Effect.provideService(
                    DomainRouting,
                    routing as unknown as DomainRoutingShape
                ),
                Effect.provideService(
                    PreviewEnvironmentStore,
                    store as unknown as PreviewEnvironmentStoreShape
                ),
                Effect.provideService(
                    DeploymentTriggerGateway,
                    gateway as unknown as DeploymentTriggerGatewayShape
                ),
                Effect.provideService(
                    GitlabPreviewReporter,
                    reporter as unknown as GitlabPreviewReporterShape
                )
            ) as Effect.Effect<unknown>
    )
    return {
        service,
        naming,
        cleanupPolicy,
        lifecycle,
        provisioning,
        routing,
        store,
        gateway,
        reporter,
    }
}

describe('GitlabWebhookDispatchService', () => {
    let t: ReturnType<typeof setup>
    beforeEach(() => {
        t = setup()
    })

    it('creates a preview by deploying the MR head ref, not the saved branch', async () => {
        const result = await Effect.runPromise(
            t.service.dispatchMergeRequest(event)
        )

        expect(result).toEqual({
            action: 'created',
            reason: 'mr_opened',
            previewName: 'pr-7',
            resolvedUrl: 'preview-pr-7.example.com',
            deploymentId: 'dep-1',
        })
        expect(t.gateway.triggerDeployment).toHaveBeenCalledWith({
            serviceId: 'svc-1',
            repositoryUrl: 'https://gitlab.example.com/acme/app',
            branch: 'refs/merge-requests/7/head',
            commitSha: event.commitSha,
            environment: 'preview',
            deliveryId: 'event-uuid-1',
            sourceType: 'gitlab',
            mergeRequestIid: 7,
        })
        expect(t.provisioning.enqueuePreview).toHaveBeenCalledWith({
            serviceId: 'svc-1',
            previewName: 'pr-7',
            branchName: 'feature/checkout',
            prNumber: 7,
            commitSha: event.commitSha,
            pullRequestUrl: event.mergeRequestUrl,
            deliveryId: 'event-uuid-1',
            deploymentId: 'dep-1',
        })
        expect(t.lifecycle.emitEffect).toHaveBeenCalledWith(
            'previewCreated',
            { serviceId: 'svc-1' },
            expect.objectContaining({
                previewName: 'pr-7',
                prNumber: 7,
                branchName: 'feature/checkout',
                commitSha: event.commitSha,
            })
        )
        expect(t.reporter.report).toHaveBeenCalledWith({
            projectUrl: 'https://gitlab.example.com/acme/app',
            iid: 7,
            commitSha: event.commitSha,
            outcome: 'success',
            description: 'Preview created',
            previewUrl: 'preview-pr-7.example.com',
        })
    })

    it('updates the preview on an update and emits previewUpdated', async () => {
        const result = await Effect.runPromise(
            t.service.dispatchMergeRequest({ ...event, action: 'update' })
        )

        expect(result.action).toBe('updated')
        expect(result.reason).toBe('mr_updated')
        expect(t.lifecycle.emitEffect).toHaveBeenCalledWith(
            'previewUpdated',
            { serviceId: 'svc-1' },
            expect.objectContaining({ previewName: 'pr-7', prNumber: 7 })
        )
        expect(t.gateway.triggerDeployment).toHaveBeenCalledWith(
            expect.objectContaining({
                branch: 'refs/merge-requests/7/head',
                sourceType: 'gitlab',
            })
        )
    })

    it('does not deploy when the project preview quota refuses the MR', async () => {
        t.provisioning.canProvisionPreview.mockReturnValue(
            Effect.succeed({ allowed: false, reason: 'preview_cap_reached' })
        )

        const result = await Effect.runPromise(
            t.service.dispatchMergeRequest(event)
        )

        expect(result).toMatchObject({
            action: 'skipped',
            reason: 'preview_cap_reached',
            previewName: 'pr-7',
        })
        expect(t.gateway.triggerDeployment).not.toHaveBeenCalled()
        expect(t.provisioning.enqueuePreview).not.toHaveBeenCalled()
        expect(t.reporter.report).not.toHaveBeenCalled()
    })

    it('does not queue a preview when the deployment could not be started', async () => {
        t.gateway.triggerDeployment.mockReturnValue(
            Effect.fail(new Error('runtime unavailable')) as never
        )

        const result = await Effect.runPromise(
            t.service.dispatchMergeRequest(event)
        )

        expect(result.action).toBe('skipped')
        expect(result.reason).toBe('mr_preview_deploy_failed')
        expect(t.provisioning.enqueuePreview).not.toHaveBeenCalled()
        expect(t.reporter.report).toHaveBeenCalledWith(
            expect.objectContaining({
                outcome: 'failed',
                description: 'Preview deployment could not be started',
                previewUrl: null,
            })
        )
    })

    it('tears the deployment down when provisioning refuses it after the deploy', async () => {
        t.provisioning.enqueuePreview.mockReturnValue(
            Effect.succeed({ accepted: false, reason: 'preview_cap_reached' })
        )

        const result = await Effect.runPromise(
            t.service.dispatchMergeRequest(event)
        )

        expect(result.action).toBe('skipped')
        expect(t.gateway.teardownPreview).toHaveBeenCalledWith('dep-1')
        expect(t.reporter.report).toHaveBeenCalledWith(
            expect.objectContaining({
                outcome: 'failed',
                description: 'Preview queue refused (preview_cap_reached)',
            })
        )
    })

    it('cleans the preview on close with the close trigger', async () => {
        const result = await Effect.runPromise(
            t.service.dispatchMergeRequest({ ...event, action: 'close' })
        )
        await settle()

        expect(result).toEqual({
            action: 'cleaned',
            reason: 'pr_closed',
            previewName: 'pr-7',
        })
        expect(t.cleanupPolicy.shouldCleanup).toHaveBeenCalledWith('close', {
            autoDeleteOnMerge: true,
            autoDeleteOnClose: true,
            ttlHours: 72,
        })
        expect(t.provisioning.cleanupPreview).toHaveBeenCalledWith(
            expect.objectContaining({
                serviceId: 'svc-1',
                previewName: 'pr-7',
                prNumber: 7,
                trigger: 'close',
                deliveryId: 'event-uuid-1',
            })
        )
        expect(t.lifecycle.emitEffect).toHaveBeenCalledWith(
            'previewCleaned',
            { serviceId: 'svc-1' },
            expect.objectContaining({
                previewName: 'pr-7',
                trigger: 'close',
            })
        )
        expect(t.reporter.report).toHaveBeenCalledWith(
            expect.objectContaining({
                outcome: 'removed',
                description: 'Preview removed (close)',
                previewUrl: null,
            })
        )
    })

    it('cleans the preview on merge with the merge trigger', async () => {
        const result = await Effect.runPromise(
            t.service.dispatchMergeRequest({ ...event, action: 'merge' })
        )
        await settle()

        expect(result.action).toBe('cleaned')
        expect(t.provisioning.cleanupPreview).toHaveBeenCalledWith(
            expect.objectContaining({ trigger: 'merge', prNumber: 7 })
        )
        expect(t.reporter.report).toHaveBeenCalledWith(
            expect.objectContaining({
                outcome: 'removed',
                description: 'Preview removed (merge)',
            })
        )
    })

    it('keeps the dispatch successful when the reporter cannot reach GitLab', async () => {
        t.reporter.report.mockReturnValue(
            Effect.fail(new Error('GitLab is unavailable'))
        )

        const result = await Effect.runPromise(
            t.service.dispatchMergeRequest(event)
        )

        expect(result).toMatchObject({ action: 'created', reason: 'mr_opened' })
        expect(t.provisioning.enqueuePreview).toHaveBeenCalledTimes(1)
    })

    it('honours a project policy that keeps previews on close', async () => {
        t.cleanupPolicy.shouldCleanup.mockReturnValue({
            cleanup: false,
            reason: 'pr_closed_auto_delete_disabled',
        })

        const result = await Effect.runPromise(
            t.service.dispatchMergeRequest({ ...event, action: 'close' })
        )

        expect(result).toEqual({
            action: 'skipped',
            reason: 'pr_closed_auto_delete_disabled',
        })
        expect(t.provisioning.cleanupPreview).not.toHaveBeenCalled()
        expect(t.lifecycle.emitEffect).not.toHaveBeenCalled()
    })
})

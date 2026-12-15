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
} from '../../events/preview-lifecycle-event.service'
import {
    PreviewEnvironmentStore,
    type PreviewEnvironmentStoreShape,
} from '../../repositories/preview-environment.repository'
import {
    DeploymentTriggerGateway,
    type DeploymentTriggerGatewayShape,
} from '../deployment-trigger/deployment-trigger.gateway'
import {
    GithubDeploymentRuleService,
    type GithubDeploymentRuleServiceShape,
} from '../github-deployment-rule/github-deployment-rule.service'
import {
    PreviewProvisioningService,
    type PreviewProvisioningServiceShape,
} from '../preview-provisioning/preview-provisioning.service'

import {
    GithubWebhookDispatchService,
    type GithubPrEvent,
} from './github-webhook-dispatch.service'

const event: GithubPrEvent = {
    action: 'opened',
    prNumber: 7,
    branchName: 'feat/x',
    commitSha: 'abc',
    merged: false,
    serviceId: 'svc-1',
    deliveryId: 'd-1',
}

/** Let the detached provisioning fiber run. */
const settle = () => new Promise((resolve) => setTimeout(resolve, 0))

function setup() {
    const naming = {
        buildPreviewName: vi.fn((_input: unknown) =>
            Effect.succeed({
                previewName: 'pr-7',
                resolvedUrl: 'pr-7.example.com',
            })
        ),
    }
    const cleanupPolicy = {
        shouldCleanup: vi.fn(() => ({ cleanup: true, reason: 'pr_closed' })),
    }
    const lifecycle = { emitEffect: vi.fn(() => Effect.void) }
    const provisioning = {
        provisionPreview: vi.fn(() => Effect.succeed({})),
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
    const rules = {
        resolveAction: vi.fn(() =>
            Effect.succeed({ action: 'deploy', reason: 'no_rule_matched' })
        ),
    }
    // PROJ-164: the stored graph (one dependency) and the runtime relay that executes it.
    const store = {
        // DEPLOY-104: the project's `autoCleanupDays` is the TTL the close decision reads.
        findPolicyForService: vi.fn(() =>
            Effect.succeed({ ttlHours: 72, maxPreviews: 3 })
        ),
        findActiveBySubdomain: vi.fn(() => Effect.succeed(null)),
        findDependencyGraphForService: vi.fn(() =>
            Effect.succeed({
                projectId: '00000000-0000-4000-8000-0000000000aa',
                edges: [
                    {
                        serviceId: 'svc-1',
                        dependsOnServiceId: 'svc-db',
                        isRequired: true,
                        dependsOnProjectId:
                            '00000000-0000-4000-8000-0000000000aa',
                        targetConfig: {
                            mode: 'isolated',
                            seed: 'none',
                            link: {},
                        },
                    },
                ],
            })
        ),
    }
    const gateway = {
        relay: vi.fn(() =>
            Effect.succeed({
                dispatched: false,
                sourceId: null,
                deploymentId: null,
                reason: 'no_trigger_source:github/pull_request',
            })
        ),
        teardownPreviewRun: vi.fn(() => Effect.succeed({ released: [] })),
        deployPreviewRun: vi.fn(() =>
            Effect.succeed({
                runId: 'run-1',
                waves: [
                    {
                        index: 0,
                        deployments: [
                            {
                                key: 'svc-db',
                                mode: 'isolated',
                                deploymentId: 'dep-db',
                            },
                        ],
                    },
                    {
                        index: 1,
                        deployments: [
                            {
                                key: 'svc-1',
                                mode: 'isolated',
                                deploymentId: 'dep-root',
                            },
                        ],
                    },
                ],
            })
        ),
    }
    // The fakes need nothing from the context beyond what is provided here.
    const service = provideTo(
        new GithubWebhookDispatchService.live(),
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
                    GithubDeploymentRuleService,
                    rules as unknown as GithubDeploymentRuleServiceShape
                ),
                Effect.provideService(
                    PreviewEnvironmentStore,
                    store as unknown as PreviewEnvironmentStoreShape
                ),
                Effect.provideService(
                    DeploymentTriggerGateway,
                    gateway as unknown as DeploymentTriggerGatewayShape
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
        rules,
        store,
        gateway,
    }
}

describe('GithubWebhookDispatchService', () => {
    let t: ReturnType<typeof setup>
    beforeEach(() => {
        t = setup()
    })

    it('creates a preview when a pull request is opened: emits the event and provisions in the background', async () => {
        const result = await Effect.runPromise(t.service.dispatchPrEvent(event))

        expect(result).toEqual({
            action: 'created',
            reason: 'pr_opened',
            previewName: 'pr-7',
            resolvedUrl: 'pr-7.example.com',
            runId: 'run-1',
        })
        expect(t.naming.buildPreviewName).toHaveBeenCalledWith(
            expect.objectContaining({
                urlPattern: 'preview-pr-{{pr_number}}.example.com',
                namingStrategy: 'pr',
            })
        )
        expect(t.lifecycle.emitEffect).toHaveBeenCalledWith(
            'previewCreated',
            { serviceId: 'svc-1' },
            expect.objectContaining({ previewName: 'pr-7' })
        )
        await settle()
        // PROJ-164: the PR deploys its whole graph as ONE run, and the row records it so a
        // PR close releases the run rather than one deployment.
        expect(t.gateway.deployPreviewRun).toHaveBeenCalledTimes(1)
        expect(t.gateway.relay).not.toHaveBeenCalled()
        expect(t.provisioning.enqueuePreview).toHaveBeenCalledWith(
            expect.objectContaining({
                serviceId: 'svc-1',
                previewName: 'pr-7',
                prNumber: 7,
                runId: 'run-1',
                deploymentId: 'dep-root',
            })
        )
    })

    it('falls back to the single-service trigger when no topology plan exists, and links the row to that deployment', async () => {
        t.store.findDependencyGraphForService.mockReturnValue(
            Effect.succeed({
                projectId: '00000000-0000-4000-8000-0000000000aa',
                edges: [],
            })
        )
        // DEPLOY-103: the relay is the DEPLOY path for a single-service PR preview; its
        // deployment id must reach provisioning, or the row attaches to an unrelated deploy.
        t.gateway.relay.mockReturnValue(
            Effect.succeed({
                dispatched: true,
                sourceId: 'github-pull-request',
                deploymentId: 'dep-pr-7',
                reason: null,
            }) as never
        )

        const result = await Effect.runPromise(t.service.dispatchPrEvent(event))

        expect(result.runId).toBeUndefined()
        expect(result.reason).toBe('pr_opened:single_service')
        expect(t.gateway.deployPreviewRun).not.toHaveBeenCalled()
        expect(t.gateway.relay).toHaveBeenCalledWith(
            expect.objectContaining({
                provider: 'github',
                eventName: 'pull_request',
                deliveryId: 'd-1',
            })
        )
        await settle()
        expect(t.provisioning.enqueuePreview).toHaveBeenCalledWith(
            expect.objectContaining({
                previewName: 'pr-7',
                deploymentId: 'dep-pr-7',
            })
        )
    })

    it('updates the preview on a new commit', async () => {
        const result = await Effect.runPromise(
            t.service.dispatchPrEvent({ ...event, action: 'synchronize' })
        )

        expect(result).toMatchObject({
            action: 'updated',
            reason: 'pr_synchronize',
        })
        expect(t.lifecycle.emitEffect).toHaveBeenCalledWith(
            'previewUpdated',
            { serviceId: 'svc-1' },
            expect.anything()
        )
    })

    it('refuses the preview when the project quota is full, before deploying anything', async () => {
        t.provisioning.canProvisionPreview.mockReturnValue(
            Effect.succeed({ allowed: false, reason: 'preview_cap_reached' })
        )

        const result = await Effect.runPromise(t.service.dispatchPrEvent(event))

        expect(result).toEqual({
            action: 'skipped',
            reason: 'preview_cap_reached',
            previewName: 'pr-7',
        })
        expect(t.lifecycle.emitEffect).not.toHaveBeenCalled()
        expect(t.gateway.deployPreviewRun).not.toHaveBeenCalled()
        expect(t.provisioning.enqueuePreview).not.toHaveBeenCalled()
    })

    it('releases the run when the queue refuses the preview after admission', async () => {
        t.provisioning.enqueuePreview.mockReturnValue(
            Effect.succeed({ accepted: false, reason: 'preview_cap_reached' })
        )

        const result = await Effect.runPromise(t.service.dispatchPrEvent(event))

        expect(result).toEqual({
            action: 'skipped',
            reason: 'preview_cap_reached',
            previewName: 'pr-7',
        })
        expect(t.gateway.teardownPreviewRun).toHaveBeenCalledWith('run-1')
    })

    it('cleans the preview when a pull request is closed', async () => {
        const result = await Effect.runPromise(
            t.service.dispatchPrEvent({
                ...event,
                action: 'closed',
                merged: true,
            })
        )

        expect(t.cleanupPolicy.shouldCleanup).toHaveBeenCalledWith(
            'merge',
            expect.objectContaining({ ttlHours: 72 })
        )
        expect(result).toEqual({
            action: 'cleaned',
            reason: 'pr_closed',
            previewName: 'pr-7',
        })
        expect(t.lifecycle.emitEffect).toHaveBeenCalledWith(
            'previewCleaned',
            { serviceId: 'svc-1' },
            expect.objectContaining({ trigger: 'merge' })
        )
        await settle()
        expect(t.provisioning.cleanupPreview).toHaveBeenCalledWith(
            expect.objectContaining({ trigger: 'merge', previewName: 'pr-7' })
        )
    })

    it('resolves the same name on open and close, custom URL pattern included', async () => {
        const pattern = 'pr-{{pr_number}}.preview.example.com'
        await Effect.runPromise(
            t.service.dispatchPrEvent({ ...event, previewUrlPattern: pattern })
        )
        await Effect.runPromise(
            t.service.dispatchPrEvent({
                ...event,
                action: 'closed',
                previewUrlPattern: pattern,
            })
        )

        const calls = t.naming.buildPreviewName.mock.calls.map(
            (call) => call[0]
        )
        expect(calls).toHaveLength(2)
        expect(calls[0]).toEqual(calls[1])
        expect(calls[0]).toMatchObject({
            urlPattern: pattern,
            namingStrategy: 'pr',
            prNumber: 7,
        })
        await settle()
        expect(t.provisioning.cleanupPreview).toHaveBeenCalledWith(
            expect.objectContaining({ previewName: 'pr-7' })
        )
    })

    it('skips the cleanup when the policy keeps the preview', async () => {
        t.cleanupPolicy.shouldCleanup.mockReturnValue({
            cleanup: false,
            reason: 'policy_keeps_preview',
        })

        const result = await Effect.runPromise(
            t.service.dispatchPrEvent({ ...event, action: 'closed' })
        )

        expect(result).toEqual({
            action: 'skipped',
            reason: 'policy_keeps_preview',
        })
        expect(t.provisioning.cleanupPreview).not.toHaveBeenCalled()
    })

    it("lets a project's deployment rule skip the event before anything happens", async () => {
        t.rules.resolveAction.mockReturnValue(
            Effect.succeed({ action: 'skip', reason: 'rule:no previews' })
        )

        const result = await Effect.runPromise(
            t.service.dispatchPrEvent({ ...event, projectId: 'p1' })
        )

        expect(result).toEqual({
            action: 'skipped',
            reason: 'rule:no previews',
        })
        expect(t.lifecycle.emitEffect).not.toHaveBeenCalled()
    })

    it('does not consult the rules without a project', async () => {
        await Effect.runPromise(t.service.dispatchPrEvent(event))

        expect(t.rules.resolveAction).not.toHaveBeenCalled()
    })
})

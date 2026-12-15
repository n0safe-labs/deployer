/**
 * `deployment.status.updated` → preview status check.
 *
 * The runtime owns deployments and writes that event in the same transaction
 * as the status change; fleet owns the preview and its provider check. The
 * consumer is the seam: it looks the preview up by `deploymentId`, maps the
 * deployment status onto the preview state machine, and publishes the check
 * through the same `PreviewStatusService` the webhook path uses.
 *
 * Delivery is at-least-once, so the handler only acts when the preview state
 * would actually change. A repeat finds the new state and does nothing.
 */
import { Context, Effect } from 'effect'
import z from 'zod/v4'

import type { CoreDomainEventEnvelope } from '@deployer/contracts-entities'
import type { PullRequestPreviewStatus } from '@deployer/schema/global/platform/preview-environment'
import type { PreviewStatusCheckState } from '@deployer/schema/global/platform/preview-status-check'
import { DatabasePort } from '@deployer/shared/core/modules/database/storage'
import type { EventConsumerRegistryShape } from '@deployer/shared/core/modules/events/consumers/event-consumer-registry'
import { describeFailure } from '@deployer/shared/core/utils/effects'

import { FleetDb } from '@/core/database/fleet-db'
import type { GitHubShape } from '@/core/ports/github.port'
import { GitHub } from '@/core/ports/github.port'
import { GitProviderConnectionsStore } from '@/modules/git-providers/repositories/git-provider-connections.repository'
import type { GitProviderClientRegistryShape } from '@/modules/git-providers/services/git-provider-client/git-provider-client.registry'
import { GitProviderClientRegistry } from '@/modules/git-providers/services/git-provider-client/git-provider-client.registry'

import { PreviewStatusChecksStore } from '../../repositories/preview-status-checks.repository'
import { PullRequestPreviewsStore } from '../../repositories/pull-request-previews.repository'

import { PreviewStatusService } from './preview-status.service'

import type { PreviewStatusServiceShape } from './preview-status.service'
import type { PreviewStatusChecksStoreShape } from '../../repositories/preview-status-checks.repository'
import type { PullRequestPreviewsStoreShape } from '../../repositories/pull-request-previews.repository'

export const PREVIEW_STATUS_CONSUMER_NAME = 'fleet.preview-status'

const deploymentStatusPayloadSchema = z.object({
    deploymentId: z.string().min(1),
    status: z.string().min(1),
})

/** What one deployment status means for the preview and its check. */
type DeploymentStatusMapping = {
    previewStatus: PullRequestPreviewStatus
    checkState: PreviewStatusCheckState
    description: string
    detail: string | null
}

/**
 * The mapping the runtime's vocabulary shares with the preview state machine.
 * `deploying`, `running` and `queued` are all "still going" for a preview:
 * only a terminal deployment status settles the check.
 */
export function mapDeploymentStatus(
    status: string
): DeploymentStatusMapping | null {
    switch (status) {
        case 'success':
            return {
                previewStatus: 'ready',
                checkState: 'success',
                description: 'Preview ready',
                detail: null,
            }
        case 'failed':
            return {
                previewStatus: 'failed',
                checkState: 'failure',
                description: 'Preview failed',
                detail: 'deployment_failed',
            }
        case 'cancelled':
            return {
                previewStatus: 'failed',
                checkState: 'error',
                description: 'Preview cancelled',
                detail: 'deployment_cancelled',
            }
        case 'deploying':
        case 'running':
        case 'queued':
            return {
                previewStatus: 'provisioning',
                checkState: 'in_progress',
                description: 'Preview deploying',
                detail: null,
            }
        default:
            return null
    }
}

/**
 * Register the one preview-status consumer. The concrete services are handed
 * to the Effect (like the runtime's `registerServiceDeletionConsumer`) so the
 * handler never depends on ambient wiring for what the factory already holds.
 */
export function registerPreviewStatusConsumer(
    consumers: EventConsumerRegistryShape,
    statusService: PreviewStatusServiceShape,
    previewStore: PullRequestPreviewsStoreShape,
    checksStore: PreviewStatusChecksStoreShape,
    connectionsStore: Context.Service.Shape<typeof GitProviderConnectionsStore>,
    fleetDb: Context.Service.Shape<typeof FleetDb>,
    registry: GitProviderClientRegistryShape,
    gitHub: GitHubShape,
    databasePort: Context.Service.Shape<typeof DatabasePort>
): Effect.Effect<void, unknown> {
    return consumers.register({
        name: PREVIEW_STATUS_CONSUMER_NAME,
        handle: (event: CoreDomainEventEnvelope) => {
            if (event.eventType !== 'deployment.status.updated') {
                return Effect.void
            }
            const parsed = deploymentStatusPayloadSchema.safeParse(
                event.payload
            )
            if (!parsed.success) {
                return Effect.logWarning(
                    `fleet.preview-status ignored a malformed ${event.eventType} payload`
                )
            }
            const mapped = mapDeploymentStatus(parsed.data.status)
            if (mapped === null) return Effect.void

            return Effect.gen(function* () {
                const preview = yield* previewStore.findByDeploymentId(
                    parsed.data.deploymentId
                )
                // A deployment that backs no preview is not this consumer's.
                if (preview === null) return
                // At-least-once delivery: the state is already what this event
                // says, so the ledger must not be written a second time.
                if (preview.status === mapped.previewStatus) return
                yield* previewStore.markProvisioning(preview.id, {
                    status: mapped.previewStatus,
                    detail: mapped.detail,
                })
                yield* statusService
                    .transition(preview, mapped.checkState, {
                        description: mapped.description,
                        targetUrl: preview.previewUrl,
                        deliveryId: event.eventId,
                        commitSha: preview.headSha,
                    })
                    .pipe(
                        Effect.asVoid,
                        Effect.catch((error) =>
                            Effect.logWarning(
                                `Preview check not published for ${preview.previewName} (${mapped.checkState}): ${describeFailure(error)}`
                            )
                        )
                    )
            }).pipe(
                Effect.provideService(PreviewStatusService, statusService),
                Effect.provideService(PullRequestPreviewsStore, previewStore),
                Effect.provideService(PreviewStatusChecksStore, checksStore),
                Effect.provideService(
                    GitProviderConnectionsStore,
                    connectionsStore
                ),
                Effect.provideService(FleetDb, fleetDb),
                // `FleetDb.use` runs on the pool `DatabasePort` yields.
                Effect.provideService(DatabasePort, databasePort),
                Effect.provideService(GitProviderClientRegistry, registry),
                Effect.provideService(GitHub, gitHub),
                Effect.asVoid
            )
        },
    })
}

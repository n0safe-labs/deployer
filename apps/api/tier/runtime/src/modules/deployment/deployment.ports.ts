import { Context } from 'effect'

import type {
    DockerImageScannerResult,
    DockerVulnerabilityEntry,
} from '@deployer/contracts-entities'
import type { LocalEventOutboxRepositoryShape } from '@deployer/shared/core/modules/events/outbox/local-event-outbox.repository'

import type { DeploymentRepository } from './repositories/deployment.repository'
import type { DeploymentServiceShape } from './services/deployment.service'

/**
 * What the queue, event and stream services depend on and have no Effect version of yet, as ports over
 * Promise-based Nest providers. The deployment module binds each tag with `useExisting`, so a service
 * asks for exactly the methods it calls and the deployment core (`DeploymentRepository`) can be migrated later by rebinding the tag, without touching a consumer.
 */

/** The deployment's log rows, which the read-model projector compares its projection against. */
export class DeploymentLogsPort extends Context.Service<
    DeploymentLogsPort,
    Pick<DeploymentRepository, 'findLogs'>
>()('runtime/DeploymentLogsPort') {}

/** The deployment rows startup reconciliation scans and settles. */
export class OrphanedDeploymentsPort extends Context.Service<
    OrphanedDeploymentsPort,
    Pick<DeploymentRepository, 'findMany' | 'updateStatus' | 'insertLog'>
>()('runtime/OrphanedDeploymentsPort') {}

/** The queue operations the worker drives through the deployment service (they also update the deployment). */
export class QueueDeploymentsPort extends Context.Service<
    QueueDeploymentsPort,
    Pick<
        DeploymentServiceShape,
        | 'claimQueueJobByIdempotencyKey'
        | 'heartbeatQueueJob'
        | 'completeQueueJob'
        | 'failQueueJob'
    >
>()('runtime/QueueDeploymentsPort') {}

/** The deployment's progress stream, served by the deployment service. */
export class DeploymentStreamsPort extends Context.Service<
    DeploymentStreamsPort,
    Pick<DeploymentServiceShape, 'streamDeploymentEvents'>
>()('runtime/DeploymentStreamsPort') {}

/**
 * The project-access decisions a service-volume operation needs.
 *
 * Narrow on purpose: a backup lists or mutates a service volume, so it may prove
 * read or write membership on that service, and nothing else the deployment
 * service can do hundreds of other things with.
 */
export class ServiceVolumeAccessPort extends Context.Service<
    ServiceVolumeAccessPort,
    Pick<
        DeploymentServiceShape,
        'assertReadAccess' | 'assertServiceWriteAccess'
    >
>()('runtime/ServiceVolumeAccessPort') {}

/** The local event outbox the read-model projector reads. */
export class ProjectorOutboxPort extends Context.Service<
    ProjectorOutboxPort,
    Pick<LocalEventOutboxRepositoryShape, 'findByTopic'>
>()('runtime/ProjectorOutboxPort') {}

/** The deployment rows and logs: the repository keeps its Promise API, so the deployment service and workflow reach it through this port. */
export class DeploymentRepositoryPort extends Context.Service<
    DeploymentRepositoryPort,
    DeploymentRepository
>()('runtime/DeploymentRepositoryPort') {}

/**
 * FEAT-069: what the image auto-updater asks of the deployment core.
 *
 * Narrow on purpose: it may queue the update through the normal trigger path
 * (never a rollback, so the scan gate still runs) and prove deploy access for
 * a manual check. It cannot cancel, retry or roll back anything.
 */
export class ImageAutoUpdateDeploymentsPort extends Context.Service<
    ImageAutoUpdateDeploymentsPort,
    Pick<
        DeploymentServiceShape,
        'assertServiceWriteAccess' | 'triggerDeploymentForAutoUpdate'
    >
>()('runtime/ImageAutoUpdateDeploymentsPort') {}

/**
 * The two rows a health probe reads and writes (`36 §4.5`).
 *
 * Narrow on purpose: the probe must not reach `updateStatus` or the outbox, and a spec
 * can supply the two methods without casting the whole repository.
 */
export class DeploymentProbePort extends Context.Service<
    DeploymentProbePort,
    Pick<DeploymentRepository, 'findById' | 'recordHealthProbe'>
>()('runtime/DeploymentProbePort') {}

/**
 * FEAT-067: the image scanner the execution workflow evaluates before a rollout.
 *
 * The workflow is a plain factory over Promise-shaped collaborators, so this is the
 * *shape* it receives (not an Effect requirement): the module binds the tag to the Docker
 * facade, and the facade keeps the scanner, the engine and the persisted cache where they
 * belong. `scanImage` resolves the reference to the engine's identity, reuses a persisted
 * scan for it when one exists, and only otherwise runs Trivy/Grype/Dive.
 */
export type DeploymentImageScanResult = {
    readonly vulnerabilities: readonly DockerVulnerabilityEntry[]
    readonly scanSummary: {
        readonly scannedAt: string
        readonly totalFindings: number
        readonly scanners: readonly DockerImageScannerResult[]
        readonly cached: boolean
    } | null
}

export type DeploymentImageScanPortShape = {
    scanImage(image: string): Promise<DeploymentImageScanResult>
}

export class DeploymentImageScanPort extends Context.Service<
    DeploymentImageScanPort,
    DeploymentImageScanPortShape
>()('runtime/DeploymentImageScanPort') {}

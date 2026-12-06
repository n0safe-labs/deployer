/**
 * What the queue, event and stream services depend on and have no Effect version of yet, as ports over
 * Promise-based Nest providers. The deployment module binds each tag with `useExisting`, so a service
 * asks for exactly the methods it calls and the deployment core (`DeploymentRepository`) can be migrated later by rebinding the tag, without touching a consumer.
 *
 * Each tag lives in its own `*.port.ts`; this barrel is the import surface the deployment module and its
 * consumers share.
 */
export {
    DeploymentImageScanPort,
    type DeploymentImageScanPortShape,
    type DeploymentImageScanResult,
} from './deployment-image-scan.port'
export { DeploymentLogsPort } from './deployment-logs.port'
export { DeploymentProbePort } from './deployment-probe.port'
export { DeploymentRepositoryPort } from './deployment-repository.port'
export { DeploymentStreamsPort } from './deployment-streams.port'
export { ImageAutoUpdateDeploymentsPort } from './image-auto-update-deployments.port'
export { OrphanedDeploymentsPort } from './orphaned-deployments.port'
export { ProjectorOutboxPort } from './projector-outbox.port'
export { QueueDeploymentsPort } from './queue-deployments.port'
export { ServiceVolumeAccessPort } from './service-volume-access.port'

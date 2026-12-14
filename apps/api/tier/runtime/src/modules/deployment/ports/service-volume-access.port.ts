import { Context } from 'effect'

import type { DeploymentServiceShape } from '../services/deployment/deployment.service'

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

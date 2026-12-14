import { Context } from 'effect'

import type { DeploymentServiceShape } from '../services/deployment/deployment.service'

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

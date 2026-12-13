import { Context } from 'effect'

import type { DeploymentRepository } from '../repositories/deployment.repository'

/** The deployment rows startup reconciliation scans and settles. */
export class OrphanedDeploymentsPort extends Context.Service<
    OrphanedDeploymentsPort,
    Pick<DeploymentRepository, 'findMany' | 'updateStatus' | 'insertLog'>
>()('runtime/OrphanedDeploymentsPort') {}

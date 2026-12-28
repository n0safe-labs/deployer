import { Context } from 'effect'

import type { DeploymentRepository } from '../repositories/deployment.repository'

/** The deployment rows and logs: the repository methods return Effects, and the deployment service and workflow reach it through this port. */
export class DeploymentRepositoryPort extends Context.Service<
    DeploymentRepositoryPort,
    DeploymentRepository
>()('runtime/DeploymentRepositoryPort') {}

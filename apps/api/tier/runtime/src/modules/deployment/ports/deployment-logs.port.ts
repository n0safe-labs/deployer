import { Context } from 'effect'

import type { DeploymentRepository } from '../repositories/deployment.repository'

/** The deployment's log rows, which the read-model projector compares its projection against. */
export class DeploymentLogsPort extends Context.Service<
    DeploymentLogsPort,
    Pick<DeploymentRepository, 'findLogs'>
>()('runtime/DeploymentLogsPort') {}

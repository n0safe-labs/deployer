import { Context } from 'effect'

import type { DeploymentServiceShape } from '../services/deployment/deployment.service'

/** The queue operations the worker drives through the deployment service (they also update the deployment). */
export class QueueDeploymentsPort extends Context.Service<
    QueueDeploymentsPort,
    Pick<
        DeploymentServiceShape,
        | 'claimQueueJobByIdempotencyKey'
        | 'heartbeatQueueJob'
        | 'completeQueueJob'
        | 'failQueueJob'
        | 'getProjectConcurrencyLimit'
    >
>()('runtime/QueueDeploymentsPort') {}

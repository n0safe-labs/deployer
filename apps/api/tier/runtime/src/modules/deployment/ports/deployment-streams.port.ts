import { Context } from 'effect'

import type { DeploymentServiceShape } from '../services/deployment/deployment.service'

/** The deployment's progress stream, served by the deployment service. */
export class DeploymentStreamsPort extends Context.Service<
    DeploymentStreamsPort,
    Pick<DeploymentServiceShape, 'streamDeploymentEvents'>
>()('runtime/DeploymentStreamsPort') {}

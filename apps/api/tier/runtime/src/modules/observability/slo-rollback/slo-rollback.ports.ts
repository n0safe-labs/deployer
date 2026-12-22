import { Context } from 'effect'

import type { DeploymentServiceShape } from '../../deployment/services/deployment/deployment.service'

/**
 * The only deployment operation the SLO rollback executor may call: the real
 * runtime rollback path, which replays the target deployment's sealed release
 * manifest. The module binds this tag to `DeploymentService` with useExisting.
 */
export type SloRollbackDeploymentShape = Pick<
    DeploymentServiceShape,
    'rollbackDeployment'
>

export class SloRollbackDeploymentPort extends Context.Service<
    SloRollbackDeploymentPort,
    SloRollbackDeploymentShape
>()('runtime/SloRollbackDeploymentPort') {}

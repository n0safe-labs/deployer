import { Context, Effect } from 'effect'

import type { EffectHostShape } from '@deployer/nest-effect'

import type { RunbookExecutorShape } from './services/runbook-executor/runbook-executor.service'
import type { DeploymentServiceShape } from '../../deployment/services/deployment/deployment.service'

/**
 * What the runbook executor needs from the deployment core.
 *
 * `redeploy` dispatches through the exported system path (a runbook has no
 * session); `rollback` uses the same deployment service the manual rollback
 * procedure uses. The port names only those two methods so the executor cannot
 * reach the rest of the class.
 */
export type RunbookDeploymentShape = Pick<
    DeploymentServiceShape,
    'triggerDeploymentAsSystem' | 'rollbackDeployment'
>

export class RunbookDeploymentPort extends Context.Service<
    RunbookDeploymentPort,
    RunbookDeploymentShape
>()('runtime/RunbookDeploymentPort') {}

/**
 * Where a triggered or approved run is handed to the app's fiber owner.
 *
 * Triggering records the run and dispatches it; HTTP does not wait for a
 * restart, a deploy or a 300-second command. A spec replaces this with a
 * recorder that executes (or refuses) on demand.
 */
export type RunbookDispatchShape = {
    readonly dispatch: (runId: string) => void
}

export class RunbookDispatchPort extends Context.Service<
    RunbookDispatchPort,
    RunbookDispatchShape
>()('runtime/RunbookDispatchPort') {
    static readonly live = class RunbookDispatchPortImpl implements RunbookDispatchShape {
        constructor(
            private readonly host: EffectHostShape,
            private readonly executor: Pick<RunbookExecutorShape, 'executeRun'>
        ) {}

        dispatch(runId: string): void {
            this.host.fork(
                `runtime/runbook/${runId}`,
                this.executor.executeRun(runId).pipe(Effect.ignore)
            )
        }
    }
}

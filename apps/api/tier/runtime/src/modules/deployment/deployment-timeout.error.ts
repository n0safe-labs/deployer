import { Data } from 'effect'

/**
 * DEPLOY-021: the phase exceeded the timeout the deployment was triggered with.
 *
 * A typed failure rather than a plain `TimeoutException` so the queue can classify it (a hang is
 * infrastructure, so the job is retried with backoff) and the operator sees WHICH phase hung and
 * against which budget.
 */
export class DeploymentTimeout extends Data.TaggedError('DeploymentTimeout')<{
    readonly phase: 'build' | 'deploy'
    readonly deploymentId: string
    readonly timeoutMs: number
    readonly message: string
}> {}

/** Builds the error with its message, so every site names the phase and the budget the same way. */
export const deploymentTimeout = (input: {
    phase: 'build' | 'deploy'
    deploymentId: string
    timeoutMs: number
}): DeploymentTimeout =>
    new DeploymentTimeout({
        ...input,
        message: `Deployment '${input.deploymentId}' ${input.phase} phase timed out after ${String(input.timeoutMs)}ms`,
    })

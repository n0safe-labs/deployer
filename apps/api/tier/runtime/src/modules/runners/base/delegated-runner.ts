import { Effect } from 'effect'

import type {
    DeploymentRuntimeRunner,
    DeploymentRuntimeRunnerType,
    RuntimeExecutionInput,
} from '../runtime-runner.interface'

/**
 * A runner that is the docker runner behind its own input preparation: it validates its options,
 * fills in the defaults its builder implies, and hands the result to the docker runner.
 *
 * `prepare` throws `RuntimeInvalid` for options that do not hold; that becomes the effect's failure.
 *
 * The delegate and the preparation are constructor arguments: the registry builds one runner per
 * builder kind, and a spec builds its own.
 */
export class DelegatedRunner<R> implements DeploymentRuntimeRunner<R> {
    constructor(
        readonly runnerType: DeploymentRuntimeRunnerType,
        private readonly docker: DeploymentRuntimeRunner<R>,
        private readonly prepare: (
            input: RuntimeExecutionInput
        ) => RuntimeExecutionInput
    ) {}

    executeRuntime(
        input: RuntimeExecutionInput
    ): ReturnType<DeploymentRuntimeRunner<R>['executeRuntime']> {
        return Effect.try({
            try: () => this.prepare(input),
            catch: (cause) => cause,
        }).pipe(
            Effect.flatMap((prepared) => this.docker.executeRuntime(prepared))
        )
    }
}

import { Context, Effect } from 'effect'

import { DockerEngine } from '@deployer/docker'
import { TraefikService } from '@deployer/shared/core/modules/traefik/services/traefik.service'
import { SwarmCluster } from '@deployer/swarm'

import { RuntimeInvalid } from '../../core/runtime.errors'

import { DelegatedRunner } from './base/delegated-runner'
import { prepareBuildpackExecutionInput } from './buildpack/buildpack-runtime-runner.service'
import {
    DockerRuntimeRunner,
    type DockerRuntimeRunnerRequirements,
} from './docker/docker-runtime-runner.service'
import { prepareDockerComposeExecutionInput } from './docker-compose/docker-compose-runtime-runner.service'
import { prepareDockerfileExecutionInput } from './dockerfile/dockerfile-runtime-runner.service'
import { prepareNixpacksExecutionInput } from './nixpacks/nixpacks-runtime-runner.service'
import { prepareRailpackExecutionInput } from './railpack/railpack-runtime-runner.service'
import { RunnerEnvPort } from './runners.ports'
import { prepareStaticSiteExecutionInput } from './static/static-runtime-runner.service'
import { SwarmRuntimeRunner } from './swarm/swarm-runtime-runner.service'

import type {
    DeploymentRuntimeRunner,
    RuntimeExecutionInput,
    RuntimeExecutionResult,
} from './runtime-runner.interface'

/**
 * Picks the runner for a deployment's runner kind and runs it.
 *
 * All seven runners are listed here. `null` and `undefined` mean the default, `docker`.
 */
export type RuntimeRunnerRegistryShape = {
    readonly execute: (
        runnerKind: string | null | undefined,
        input: RuntimeExecutionInput
    ) => Effect.Effect<RuntimeExecutionResult, unknown, RunnerRegistryServices>
}

/** The runners the registry picks between, and what they read while running. */
export type RunnerRegistryServices =
    | DockerRuntimeRunner
    | DockerRuntimeRunnerRequirements
    | SwarmRuntimeRunner
    | DockerEngine
    | TraefikService
    | SwarmCluster
    | RunnerEnvPort

export class RuntimeRunnerRegistry extends Context.Service<
    RuntimeRunnerRegistry,
    RuntimeRunnerRegistryShape
>()('runtime/RuntimeRunnerRegistry') {
    /** The runners are yielded when `execute` runs, so this is a constant a module provides with `useValue`. */
    static readonly live = class RuntimeRunnerRegistryImpl implements RuntimeRunnerRegistryShape {
        execute = (
            runnerKind: string | null | undefined,
            input: RuntimeExecutionInput
        ) =>
            Effect.gen(function* () {
                const docker = yield* DockerRuntimeRunner
                const swarm = yield* SwarmRuntimeRunner
                const normalizedRunner = (runnerKind ?? 'docker').toLowerCase()
                const all: readonly DeploymentRuntimeRunner<RunnerRegistryServices>[] =
                    [
                        docker,
                        new DelegatedRunner(
                            'dockerfile',
                            docker,
                            prepareDockerfileExecutionInput
                        ),
                        new DelegatedRunner(
                            'docker_compose',
                            docker,
                            prepareDockerComposeExecutionInput
                        ),
                        new DelegatedRunner(
                            'nixpacks',
                            docker,
                            prepareNixpacksExecutionInput
                        ),
                        new DelegatedRunner(
                            'buildpack',
                            docker,
                            prepareBuildpackExecutionInput
                        ),
                        new DelegatedRunner(
                            'railpack',
                            docker,
                            prepareRailpackExecutionInput
                        ),
                        new DelegatedRunner(
                            'static',
                            docker,
                            prepareStaticSiteExecutionInput
                        ),
                        swarm,
                    ]
                const selectedRunner = all.find(
                    (runner) => runner.runnerType === normalizedRunner
                )
                if (!selectedRunner) {
                    // Every runner is listed above, so this means the caller asked for a kind none implements.
                    return yield* Effect.fail(
                        new RuntimeInvalid({
                            reason: `Unsupported runtime runner '${normalizedRunner}'`,
                        })
                    )
                }
                return yield* selectedRunner.executeRuntime(input)
            })
    }
}

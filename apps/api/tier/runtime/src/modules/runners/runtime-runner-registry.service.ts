import { Context, Effect } from 'effect'

import { DockerEngine } from '@deployer/docker'
import { TraefikService } from '@deployer/shared/core/modules/traefik/services/traefik.service'
import { SwarmCluster } from '@deployer/swarm'

import { RuntimeDatabasePort, RuntimeDb } from '../../core/database/runtime-db'
import { RuntimeInvalid } from '../../core/runtime.errors'

import { DelegatedRunner } from './base/delegated-runner'
import { prepareBuildpackExecutionInput } from './buildpack/buildpack-runtime-runner.service'
import {
    ComposeRuntimeRunner,
    type ComposeRunnerServices,
} from './compose/compose-runtime-runner.service'
import {
    DockerRuntimeRunner,
    type DockerRuntimeRunnerRequirements,
} from './docker/docker-runtime-runner.service'
import { prepareDockerfileExecutionInput } from './dockerfile/dockerfile-runtime-runner.service'
import { KubernetesRuntimeRunner } from './kubernetes/kubernetes-runtime-runner/kubernetes-runtime-runner.service'
import {
    KubernetesClusterRegistry,
    type KubernetesClusterRegistryRequirements,
} from './kubernetes/registry/kubernetes-cluster-registry.service'
import { KubernetesClusterRepository } from './kubernetes/registry/kubernetes-cluster.repository'
import { prepareNixpacksExecutionInput } from './nixpacks/nixpacks-runtime-runner.service'
import { NomadRuntimeRunner } from './nomad/nomad-runtime-runner/nomad-runtime-runner.service'
import { prepareRailpackExecutionInput } from './railpack/railpack-runtime-runner.service'
import {
    RegistryCredentials,
    type RegistryCredentialsRequirements,
} from './registry-credentials.service'
import { RunnerEnvPort } from './runners.ports'
import { prepareStaticSiteExecutionInput } from './static/static-runtime-runner.service'
import { SwarmComposeRealizer } from './swarm/swarm-compose-realizer.service'
import { SwarmRuntimeRunner } from './swarm/swarm-runtime-runner.service'

import type {
    DeploymentRuntimeRunner,
    RuntimeExecutionInput,
    RuntimeExecutionResult,
} from './runtime-runner.interface'

/**
 * Picks the runner for a deployment's runner kind and runs it.
 *
 * ── THE DEFAULT ───────────────────────────────────────────────────────────
 * `null`/`undefined` used to mean `docker` unconditionally, which silently ran
 * a single container on a swarm cluster — no rolling update, no rollback, no
 * multi-node placement. The default is now derived from the engine: on an
 * active swarm it is `swarm`, otherwise `docker`. An explicit kind always wins.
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
    | ComposeRuntimeRunner
    | ComposeRunnerServices
    | SwarmComposeRealizer
    | KubernetesRuntimeRunner
    | KubernetesClusterRegistry
    | KubernetesClusterRepository
    | KubernetesClusterRegistryRequirements
    | RuntimeDb
    | RuntimeDatabasePort
    | NomadRuntimeRunner
    | DockerEngine
    | TraefikService
    | SwarmCluster
    | RegistryCredentials
    | RegistryCredentialsRequirements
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
                const compose = yield* ComposeRuntimeRunner
                const kubernetes = yield* KubernetesRuntimeRunner
                const nomad = yield* NomadRuntimeRunner
                const normalizedRunner = yield* resolveRunnerKind(runnerKind)
                // ── EGRESS IS A HOST FIREWALL, NOT A KUBERNETES/NOMAD/COMPOSE ONE ──
                // Only the Docker and Swarm runners own the node-agent executor and the
                // per-workload network boundary. A `none`/`static` request aimed at any
                // other runner would otherwise deploy with the platform default while the
                // boundary says otherwise — silently allowing egress. Refuse it instead.
                const egressMode = input.deployment.network?.egress.mode
                const unsupportedEgressRunner = new Set([
                    'compose',
                    'kubernetes',
                    'nomad',
                ]).has(normalizedRunner)
                if (
                    unsupportedEgressRunner &&
                    (egressMode === 'none' || egressMode === 'static')
                ) {
                    return yield* Effect.fail(
                        new RuntimeInvalid({
                            reason: `Workload egress '${egressMode}' is enforced by the Docker and Swarm runners only; the '${normalizedRunner}' runner cannot install a host firewall. Deploy this service on Docker/Swarm or choose network.egress = platform.`,
                        })
                    )
                }
                const all: readonly DeploymentRuntimeRunner<RunnerRegistryServices>[] =
                    [
                        docker,
                        new DelegatedRunner(
                            'dockerfile',
                            docker,
                            prepareDockerfileExecutionInput
                        ),
                        compose,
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
                        kubernetes,
                        nomad,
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

/**
 * The runner kind to execute.
 *
 * ── THE DEFAULT ───────────────────────────────────────────────────────────
 * `null`/`undefined`/`docker` all mean "the platform default": on an active
 * swarm that is `swarm` (rolling update, rollback, multi-node placement), on a
 * lone engine it is `docker`. `docker` is included because the plan and the
 * queue worker still spell the unset case as `'docker'`; on a swarm cluster
 * that literal is the default, not a request for a single container. Every
 * other explicit kind wins.
 */
const DEFAULT_KINDS = new Set(['docker'])

const resolveRunnerKind = (
    runnerKind: string | null | undefined
): Effect.Effect<string, never, DockerEngine | SwarmCluster> => {
    const normalized = runnerKind?.trim().toLowerCase() ?? ''
    if (normalized.length > 0 && !DEFAULT_KINDS.has(normalized)) {
        return Effect.succeed(normalized)
    }
    return Effect.gen(function* () {
        const engine = yield* DockerEngine
        const cluster = yield* SwarmCluster
        const active = yield* cluster.assertClusterReady().pipe(
            Effect.provideService(DockerEngine, engine),
            Effect.as(true),
            Effect.catch(() => Effect.succeed(false))
        )
        yield* Effect.logDebug(
            `No explicit runner kind; defaulting to '${active ? 'swarm' : 'docker'}' (swarm active=${String(active)})`
        )
        return active ? 'swarm' : 'docker'
    })
}

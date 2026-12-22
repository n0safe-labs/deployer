import { randomUUID } from 'node:crypto'

import { Effect } from 'effect'

import { DockerEngine, type DockerEngineShape } from '@deployer/docker'
import { createModuleContext } from '@deployer/nest-effect'
import { DatabaseModule } from '@deployer/shared/core/modules/database/database.module'
import {
    GlobalDatabaseService,
    type GlobalDatabaseServiceShape,
} from '@deployer/shared/core/modules/database/services/global-database.service'
import { ProjectCoreModule } from '@deployer/shared/core/modules/project/project-core.module'
import { ProjectAccessRepository } from '@deployer/shared/core/modules/project/repositories/project-access.repository'
import type { ProjectAccessRepositoryShape } from '@deployer/shared/core/modules/project/repositories/project-access.repository'
import {
    ProjectAccessService,
    type ProjectAccessShape,
} from '@deployer/shared/core/modules/project/services/project-access.service'

import { DeploymentDomainModule } from '../deployment/deployment.module'
import { DeploymentRepository } from '../deployment/repositories/deployment.repository'
import { RunnersDomainModule } from '../runners/runners.module'
import {
    RuntimeRunnerRegistry,
    type RuntimeRunnerRegistryShape,
} from '../runners/runtime-runner-registry.service'


import { DevSessionsController } from './controllers/dev-sessions.controller'
import { generateDevSessionToken } from './dev-session-token'
import {
    ProjectAccessDevSessionAccess,
    type DevSessionProjectLookup,
} from './dev-sessions.access'
import {
    DevSessionAccessPort,
    DevSessionClockPort,
    DevSessionIdPort,
    DevSessionRepositoryPort,
    DevSessionRunnerProbePort,
    DevSessionServiceResolverPort,
    DevSessionTokenGeneratorPort,
    DevSessionWorkloadProvisionerPort,
    systemDevSessionClock,
    type DevSessionWorkloadProvisionerShape,
} from './dev-sessions.ports'
import { createDockerDevSessionProbeShape } from './dev-sessions.probe'
import {
    createRunnerDevSessionProvisioner,
    dockerEngineLogTail,
    dockerEngineStopWorkload,
} from './dev-sessions.provisioner'
import { DevSessionRepositoryImpl } from './dev-sessions.repository'
import {
    DeploymentDevSessionServiceResolver,
    type DevSessionDeploymentLookup,
} from './dev-sessions.resolver'
import { DevSessionsService } from './dev-sessions.service'

import type {
    DeploymentRuntimeRunner,
    RuntimeExecutionResult,
} from '../runners/runtime-runner.interface'

/**
 * The bound runner the dev-session provisioner and probe share: the
 * platform-default runner reached through `RuntimeRunnerRegistry.execute`
 * — the same dispatch the deployment execution workflow uses. The
 * registry's requirement channel (`RunnerRegistryServices`) is supplied by
 * the Effect host layer when a controller runs the dev-session effect,
 * exactly as `host.run(registry.execute(…))` relies on in deployment; the
 * cast states that boundary once, here, instead of hiding it per call.
 *
 * `capabilities` is intentionally absent: no runner reports measured
 * exec/isolation facts today, so the probe bound from this runner answers
 * `supported: false` and `start` refuses `dev_sessions_unsupported` —
 * the honest refusal, never an assumed Docker capability.
 */
function platformDefaultRunnerFromRegistry(
    registry: RuntimeRunnerRegistryShape
): DeploymentRuntimeRunner {
    return {
        runnerType: 'docker',
        executeRuntime: (input) =>
            registry.execute('docker', input) as Effect.Effect<
                RuntimeExecutionResult,
                unknown
            >,
    }
}

/**
 * Dev sessions (D04): lifecycle, tokens, TTL/heartbeat reaping and the
 * per-environment capability guard, behind ports — all bound to real
 * implementations (phase 2 wiring):
 *
 * - Repository → Postgres `DevSessionRepositoryImpl` (lane 1) over
 *   `GlobalDatabaseService`.
 * - Service resolver → `DeploymentDevSessionServiceResolver` over the
 *   deployment module's `DeploymentRepository`.
 * - Access → `ProjectAccessDevSessionAccess` over `DeploymentRepository`
 *   project lookup + `ProjectAccessService` + `ProjectAccessRepository`
 *   (no allow-all seam remains).
 * - Provisioner → `createRunnerDevSessionProvisioner` over the registry
 *   runner above, with Docker-engine stop/log adapters (`DockerEngine`
 *   is exported by the global `CoreDockerModule`, pulled in via
 *   `RunnersDomainModule`).
 * - Runner probe → the same runner source; measured facts only, so it
 *   refuses `dev_sessions_unsupported` until a runner reports them.
 *
 * Clock, id and token generation keep their real defaults
 * (`systemDevSessionClock`, `randomUUID`, the token generator).
 */
export class DevSessionsModule extends createModuleContext({
    imports: [
        DatabaseModule,
        DeploymentDomainModule,
        ProjectCoreModule,
        RunnersDomainModule,
    ],
    controllers: [DevSessionsController],
    providers: [
        {
            provide: DevSessionRepositoryPort,
            useFactory: (database: GlobalDatabaseServiceShape) =>
                new DevSessionRepositoryImpl(database),
            inject: [GlobalDatabaseService],
        },
        {
            provide: DevSessionWorkloadProvisionerPort,
            useFactory: (
                registry: RuntimeRunnerRegistryShape,
                engine: DockerEngineShape
            ) =>
                createRunnerDevSessionProvisioner({
                    runner: platformDefaultRunnerFromRegistry(registry),
                    stopWorkload: dockerEngineStopWorkload(engine),
                    readLogTail: dockerEngineLogTail(engine),
                }),
            inject: [RuntimeRunnerRegistry, DockerEngine],
        },
        {
            provide: DevSessionServiceResolverPort,
            useFactory: (deployments: DevSessionDeploymentLookup) =>
                new DeploymentDevSessionServiceResolver(deployments),
            inject: [DeploymentRepository],
        },
        {
            provide: DevSessionRunnerProbePort,
            useFactory: (
                engine: DockerEngineShape,
                provisioner: DevSessionWorkloadProvisionerShape
            ) => createDockerDevSessionProbeShape(engine, provisioner),
            inject: [DockerEngine, DevSessionWorkloadProvisionerPort],
        },
        {
            provide: DevSessionClockPort,
            useFactory: () => systemDevSessionClock,
        },
        {
            provide: DevSessionIdPort,
            useFactory: () => ({
                newId: () => Effect.succeed(randomUUID()),
            }),
        },
        {
            provide: DevSessionTokenGeneratorPort,
            useFactory: () => ({
                generate: () => Effect.succeed(generateDevSessionToken()),
            }),
        },
        {
            provide: DevSessionAccessPort,
            useFactory: (
                deployments: DevSessionProjectLookup,
                projectAccess: ProjectAccessShape,
                projectAccessRepository: ProjectAccessRepositoryShape
            ) =>
                new ProjectAccessDevSessionAccess(
                    deployments,
                    projectAccess,
                    projectAccessRepository
                ),
            inject: [
                DeploymentRepository,
                ProjectAccessService,
                ProjectAccessRepository,
            ],
        },
        { provide: DevSessionsService, useClass: DevSessionsService.live },
    ],
    exports: [
        DevSessionsService,
        DevSessionRepositoryPort,
        DevSessionWorkloadProvisionerPort,
        DevSessionServiceResolverPort,
        DevSessionRunnerProbePort,
        DevSessionClockPort,
        DevSessionIdPort,
        DevSessionTokenGeneratorPort,
        DevSessionAccessPort,
    ],
}) {}

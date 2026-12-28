/**
 * Runners Module — top-level module for all runtime runners.
 *
 * Runners are a first-class concern, not a deployment sub-feature. Each runner
 * implements the contract in `runtime-runner.interface.ts` as a constant Effect service
 * provided below, dispatched by `RuntimeRunnerRegistry.execute(runnerKind, …)`.
 */

import { createModuleContext, effectHostProvider } from '@deployer/nest-effect'
import { EnvModule, EnvService } from '@deployer/shared/config/env/env.module'
import {
    PlatformSecret,
    type PlatformSecretShape,
} from '@deployer/shared/core/modules/auth/orpc/secrets'
import { ConfigurationCoreModule } from '@deployer/shared/core/modules/configuration/configuration-core.module'
import { DatabaseModule } from '@deployer/shared/core/modules/database/database.module'
import {
    DatabasePort,
    PlatformDatabasePort,
    type DatabaseShape,
} from '@deployer/shared/core/modules/database/storage'
import { CoreDockerModule } from '@deployer/shared/core/modules/docker/docker.module'
import { PeerReads } from '@deployer/shared/core/modules/peer-reads/index'
import { WorkloadEgressEnforcementRepository } from '@deployer/shared/core/modules/egress/workload-egress-enforcement.repository'
import {
    PlatformControlStore,
    type PlatformControlStoreShape,
} from '@deployer/shared/core/modules/platform-control/platform-control.store'
import { SwarmCoreModule } from '@deployer/shared/core/modules/swarm/swarm.module'
import {
    ServiceClients,
    type ServiceClientRegistry,
} from '@deployer/shared/server'

import { DeploymentRepositoryPort } from '../deployment/ports/deployment.ports'
import { DeploymentRepository } from '../deployment/repositories/deployment.repository'
import { DockerContainersModule } from '../docker/domains/containers/docker-containers.module'
import {
    NODE_AGENT,
    type NodeAgent,
} from '../docker/domains/containers/mesh/docker-node-mesh'

import { ComposeRuntimeRunner } from './compose/compose-runtime-runner.service'
import { KubernetesClustersController } from './controllers/kubernetes-clusters.controller'
import { DockerRuntimeRunner } from './docker/docker-runtime-runner.service'
import { NodeAgentLink } from './egress/node-agent-link'
import { WorkloadEgress } from './egress/workload-egress.service'
import { KubernetesRuntimeRunner } from './kubernetes/kubernetes-runtime-runner/kubernetes-runtime-runner.service'
import { KubernetesClusterRepository } from './kubernetes/registry/kubernetes-cluster.repository'
import { KubernetesClusterRegistry } from './kubernetes/registry/kubernetes-cluster-registry.service'
import { NomadRuntimeRunner } from './nomad/nomad-runtime-runner/nomad-runtime-runner.service'
import { RegistryCredentials } from './registry-credentials.service'
import { RunnerEnvPort } from './runners.ports'
import { RuntimeRunnerRegistry } from './runtime-runner-registry.service'
import { SwarmComposeRealizer } from './swarm/swarm-compose-realizer.service'
import { SwarmRuntimeRunner } from './swarm/swarm-runtime-runner.service'

export class RunnersDomainModule extends createModuleContext({
    // `EnvModule` is imported EXPLICITLY: `SwarmRuntimeRunnerService` injects
    // `EnvService` to resolve the PLATFORM OVERLAY name it attaches every
    // workload to — the attachment that makes a deployment reachable through
    // the ingress. `EnvModule` is not global, so a missing import here is a
    // runtime DI failure rather than a compile error (caught by
    // `app.graph.spec.ts`, which compiles this module graph).
    imports: [
        CoreDockerModule,
        ConfigurationCoreModule,
        SwarmCoreModule,
        EnvModule,
        // `NODE_AGENT` and the container services are exported by the containers module; the
        // runners resolve this node's agent link through the holder so the egress executor can
        // be asked to install/verify a workload chain.
        DockerContainersModule,
        // Supplies the shared database port every repository yields when a method runs.
        DatabaseModule,
    ],
    controllers: [KubernetesClustersController],
    providers: [
        // The host is the one place this module starts Effect work off a request; it owns the runtime injection.
        effectHostProvider(),
        // The runners are constant Effect services; the ports, the docker engine and the cluster are read from the context.
        { provide: RunnerEnvPort, useExisting: EnvService },
        // A runner publishes its live canary window on the deployment row so
        // the route source can split traffic while both versions are healthy.
        {
            provide: DeploymentRepository,
            useFactory: (
                database: DatabaseShape,
                platformDatabase: DatabaseShape,
                platform?: PlatformControlStoreShape,
                services?: ServiceClientRegistry,
                secrets?: PlatformSecretShape
            ) =>
                new DeploymentRepository(
                    database,
                    undefined,
                    platform,
                    platformDatabase,
                    services !== undefined && secrets !== undefined
                        ? new PeerReads(services, secrets, 'svc-runtime')
                        : undefined
                ),
            inject: [
                DatabasePort,
                PlatformDatabasePort,
                { token: PlatformControlStore, optional: true },
                ServiceClients,
                PlatformSecret,
            ],
        },
        {
            provide: DeploymentRepositoryPort,
            useExisting: DeploymentRepository,
        },
        // The runtime's node agent link is a holder `joinRuntimeMesh` fills after boot; the tag is
        // the Effect-facing seam. A runtime without an agent refuses egress enforcement.
        {
            provide: NodeAgentLink,
            inject: [NODE_AGENT],
            useFactory: (holder: NodeAgent) => new NodeAgentLink.live(holder),
        },
        {
            provide: WorkloadEgressEnforcementRepository,
            inject: [DatabasePort],
            useFactory: (database: DatabaseShape) =>
                new WorkloadEgressEnforcementRepository.live(database),
        },
        { provide: WorkloadEgress, useClass: WorkloadEgress.live },
        {
            provide: DockerRuntimeRunner,
            useFactory: (
                services: ServiceClientRegistry,
                secrets: PlatformSecretShape
            ) =>
                new DockerRuntimeRunner.live(
                    new PeerReads(services, secrets, 'svc-runtime')
                ),
            inject: [ServiceClients, PlatformSecret],
        },
        { provide: SwarmRuntimeRunner, useClass: SwarmRuntimeRunner.live },
        // The cluster-API runners publish a URL route target; they never create a
        // Docker container, and they require their own cluster configuration.
        {
            provide: KubernetesRuntimeRunner,
            useClass: KubernetesRuntimeRunner.live,
        },
        // The multi-cluster registry is a runtime-owned table: the repository yields
        // `DatabasePort` when a method runs, and the service resolves/probes a row for
        // the Kubernetes runner and (later) the cluster CRUD contract.
        {
            provide: KubernetesClusterRepository,
            useClass: KubernetesClusterRepository.live,
        },
        {
            provide: KubernetesClusterRegistry,
            useClass: KubernetesClusterRegistry.live,
        },
        { provide: NomadRuntimeRunner, useClass: NomadRuntimeRunner.live },
        // DEPLOY-047: the compose runner realizes the project as a swarm stack instead of
        // delegating to the single-container runner.
        { provide: ComposeRuntimeRunner, useClass: ComposeRuntimeRunner.live },
        { provide: SwarmComposeRealizer, useClass: SwarmComposeRealizer.live },
        {
            provide: RuntimeRunnerRegistry,
            useClass: RuntimeRunnerRegistry.live,
        },
        // Build/pull auth (CLUSTER-050): the runners and the artifact builder yield
        // this tag, so the module that declares them must provide it.
        {
            provide: RegistryCredentials,
            useFactory: (
                services: ServiceClientRegistry,
                secrets: PlatformSecretShape
            ) =>
                new RegistryCredentials.live(
                    new PeerReads(services, secrets, 'svc-runtime')
                ),
            inject: [ServiceClients, PlatformSecret],
        },
    ],
    exports: [
        RuntimeRunnerRegistry,
        RegistryCredentials,
        // The contract module for cluster CRUD/probe composes this tag (B05 notes).
        KubernetesClusterRegistry,
        // `RuntimeRunnerRegistry.execute` yields the runner implementations and
        // every service they read; modules that execute a deployment (the
        // deployment workflow) must be able to resolve all of them from context.
        RunnerEnvPort,
        DeploymentRepositoryPort,
        DockerRuntimeRunner,
        SwarmRuntimeRunner,
        ComposeRuntimeRunner,
        SwarmComposeRealizer,
        KubernetesRuntimeRunner,
        KubernetesClusterRepository,
        NomadRuntimeRunner,
        WorkloadEgress,
        NodeAgentLink,
        WorkloadEgressEnforcementRepository,
        SwarmCoreModule,
    ],
}, DatabasePort, PlatformDatabasePort) {}

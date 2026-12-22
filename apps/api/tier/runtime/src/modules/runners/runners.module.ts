/**
 * Runners Module — top-level module for all runtime runners.
 *
 * Runners are a first-class concern, not a deployment sub-feature. Each runner
 * implements the contract in `runtime-runner.interface.ts` as a constant Effect service
 * provided below, dispatched by `RuntimeRunnerRegistry.execute(runnerKind, …)`.
 */

import { createModuleContext, effectHostProvider } from '@deployer/nest-effect'
import { EnvModule, EnvService } from '@deployer/shared/config/env/env.module'
import { ConfigurationCoreModule } from '@deployer/shared/core/modules/configuration/configuration-core.module'
import { DatabaseModule } from '@deployer/shared/core/modules/database/database.module'
import {
    GlobalDatabaseService,
    type GlobalDatabaseServiceShape,
} from '@deployer/shared/core/modules/database/services/global-database.service'
import { CoreDockerModule } from '@deployer/shared/core/modules/docker/docker.module'
import { WorkloadEgressEnforcementRepository } from '@deployer/shared/core/modules/egress/workload-egress-enforcement.repository'
import { SwarmCoreModule } from '@deployer/shared/core/modules/swarm/swarm.module'
import { TraefikCoreModule } from '@deployer/shared/core/modules/traefik/traefik.module'

import { RuntimeDatabaseModule } from '../../core/database/database.module'
import { RuntimeDb } from '../../core/database/runtime-db'
import { DeploymentRepositoryPort } from '../deployment/ports/deployment.ports'
import { DeploymentRepository } from '../deployment/repositories/deployment.repository'
import { ReleaseGateModule } from '../deployment/services/release-gate/release-gate.module'
import { TrafficShadowModule } from '../deployment/services/traffic-shadow/traffic-shadow.module'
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
import { KubernetesClusterRegistry } from './kubernetes/registry/kubernetes-cluster-registry.service'
import { KubernetesClusterRepository } from './kubernetes/registry/kubernetes-cluster.repository'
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
        TraefikCoreModule,
        ConfigurationCoreModule,
        SwarmCoreModule,
        EnvModule,
        // `NODE_AGENT` and the container services are exported by the containers module; the
        // runners resolve this node's agent link through the holder so the egress executor can
        // be asked to install/verify a workload chain.
        DockerContainersModule,
        // `RegistryCredentials` yields the runtime's Db handle when a method runs.
        RuntimeDatabaseModule,
        DatabaseModule,
        ReleaseGateModule,
        TrafficShadowModule,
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
            useFactory: (database: GlobalDatabaseServiceShape) =>
                new DeploymentRepository(database),
            inject: [GlobalDatabaseService],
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
            inject: [GlobalDatabaseService],
            useFactory: (database: GlobalDatabaseServiceShape) =>
                new WorkloadEgressEnforcementRepository.live(database),
        },
        { provide: WorkloadEgress, useClass: WorkloadEgress.live },
        { provide: DockerRuntimeRunner, useClass: DockerRuntimeRunner.live },
        { provide: SwarmRuntimeRunner, useClass: SwarmRuntimeRunner.live },
        // The cluster-API runners publish a URL route target; they never create a
        // Docker container, and they require their own cluster configuration.
        {
            provide: KubernetesRuntimeRunner,
            useClass: KubernetesRuntimeRunner.live,
        },
        // The multi-cluster registry is a runtime-owned table: the repository yields
        // `RuntimeDb` when a method runs, and the service resolves/probes a row for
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
        // The Effect view of the global database, yielded by the credential service when it runs.
        { provide: RuntimeDb, useValue: RuntimeDb.live },
        // Build/pull auth (CLUSTER-050): the runners and the artifact builder yield
        // this tag, so the module that declares them must provide it.
        { provide: RegistryCredentials, useClass: RegistryCredentials.live },
    ],
    exports: [
        RuntimeRunnerRegistry,
        RegistryCredentials,
        // The contract module for cluster CRUD/probe composes this tag (B05 notes).
        KubernetesClusterRegistry,
        ComposeRuntimeRunner,
        SwarmComposeRealizer,
    ],
}) {}

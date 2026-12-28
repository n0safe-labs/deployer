import { resolve } from 'node:path'

import { Effect } from 'effect'

import { DockerEngine } from '@deployer/docker'
import { createModuleContext } from '@deployer/nest-effect'
import { LocalDatabase, type LocalDatabaseShape } from '@deployer/node-state'
import type { PersistedSetupState, RuntimeMode } from '@deployer/orchestrator'
import { EnvModule, EnvService } from '@deployer/shared/config/env/env.module'
import { LocalNodeConfig } from '@deployer/shared/core/modules/node-state/local-node-config.service'

import { NodeConfigBackfillModule } from '../node-config-backfill/node-config-backfill.module'
import { NodeConfigBackfillService } from '../node-config-backfill/node-config-backfill.service'
import { ApiServiceProvisioner } from '../provisioning/api-service-provisioner/api-service-provisioner.service'
import { ProvisioningService } from '../provisioning/provisioning.service'
import { ServicesTierProvisioner } from '../provisioning/services-tier-provisioner/services-tier-provisioner.service'
import { ServiceDatabaseProvisioner } from '../service-release/service-database'
import { ServiceDatabaseBootstrap } from '../service-release/service-database-bootstrap'
import { UpgradeCoordinator } from '../upgrade/upgrade-coordinator.service'
import { UpgradeController } from '../upgrade/upgrade.controller'
import { UpgradeRepository } from '../upgrade/upgrade.repository'

import { OrchestratorController } from './orchestrator.controller'
import {
    OrchestratorService,
    type OrchestratorShape,
} from './orchestrator.service'
import { PhaseRunner } from './phase-runner'
import { PlatformServicesService } from './platform-services.service'
import { SetupCompletionService } from './setup-completion.service'

function mode(): RuntimeMode {
    const value = (
        process.env.ORCHESTRATOR_MODE ??
        process.env.DEPLOYER_MODE ??
        'swarm'
    ).toLowerCase()
    return value === 'compose' ? 'compose' : 'swarm'
}

/**
 * `node_config.setupState` narrowed to the states the boot decision knows.
 *
 * It is the wizard's durable record and the only authority on whether this node
 * is configured; anything unrecognised is "no answer", not a guess.
 */
function asSetupState(
    value: string | null | undefined
): PersistedSetupState | null {
    return value === 'not_started' ||
        value === 'setup_in_progress' ||
        value === 'setup_done'
        ? value
        : null
}

export class OrchestratorDomainModule extends createModuleContext(
    {
        // The domain runs in its own Nest context, so the modules its providers
        // inject are imported here rather than relying on the host's graph.
        imports: [EnvModule, NodeConfigBackfillModule],
        controllers: [OrchestratorController, UpgradeController],
        // The setup handover is in this process now, so it calls these two
        // services directly instead of POSTing to `/orchestrator/handover`.
        exports: [
            OrchestratorService,
            SetupCompletionService,
            ServiceDatabaseProvisioner,
            UpgradeCoordinator,
        ],
        providers: [
            {
                provide: UpgradeRepository,
                useFactory: (database: LocalDatabaseShape) =>
                    new UpgradeRepository.live(database),
                inject: [LocalDatabase],
            },
            {
                provide: ServiceDatabaseProvisioner,
                useFactory: (
                    ...deps: ConstructorParameters<
                        typeof ServiceDatabaseProvisioner.live
                    >
                ) => new ServiceDatabaseProvisioner.live(...deps),
                inject: [EnvService, LocalNodeConfig],
            },
            {
                // Runs from `onApplicationBootstrap`, before `listen()` and
                // therefore before the gate can open.
                provide: ServiceDatabaseBootstrap,
                useFactory: (
                    provisioner: ServiceDatabaseProvisioner['Service'],
                    nodeConfig: LocalNodeConfig['Service'],
                    repository: UpgradeRepository['Service']
                ) =>
                    new ServiceDatabaseBootstrap(
                        provisioner,
                        nodeConfig,
                        repository
                    ),
                inject: [
                    ServiceDatabaseProvisioner,
                    LocalNodeConfig,
                    UpgradeRepository,
                ],
            },
            {
                provide: UpgradeCoordinator,
                useFactory: (
                    ...deps: ConstructorParameters<
                        typeof UpgradeCoordinator.live
                    >
                ) => new UpgradeCoordinator.live(...deps),
                inject: [
                    UpgradeRepository,
                    LocalNodeConfig,
                    EnvService,
                    DockerEngine,
                    OrchestratorService,
                    ProvisioningService,
                    PlatformServicesService,
                    ServiceDatabaseProvisioner,
                ],
            },
            {
                provide: OrchestratorService,
                useFactory: (nodeConfig: LocalNodeConfig['Service']) =>
                    new OrchestratorService.live(
                        process.env.ORCHESTRATOR_STATE_PATH ??
                            resolve(process.cwd(), '.orchestrator-state.json'),
                        mode(),
                        // Synchronous on purpose: the local driver is
                        // better-sqlite3, and the gate must answer in a request.
                        () => {
                            try {
                                return asSetupState(
                                    Effect.runSync(nodeConfig.find())
                                        ?.setupState
                                )
                            } catch {
                                return null
                            }
                        }
                    ),
                inject: [LocalNodeConfig],
            },
            {
                // The loop provisions a swarm tier and probes once it is `ready`.
                provide: PhaseRunner,
                useFactory: (
                    orchestrator: OrchestratorShape,
                    provisioning: ProvisioningService['Service']
                ) => new PhaseRunner(orchestrator, provisioning),
                inject: [OrchestratorService, ProvisioningService],
            },
            {
                provide: SetupCompletionService,
                useFactory: (
                    nodeConfig: LocalNodeConfig['Service'],
                    repository: UpgradeRepository['Service'],
                    provisioner: ServiceDatabaseProvisioner['Service'],
                    backfill: NodeConfigBackfillService['Service']
                ) =>
                    new SetupCompletionService.live(
                        nodeConfig,
                        repository,
                        provisioner,
                        backfill
                    ),
                inject: [
                    LocalNodeConfig,
                    UpgradeRepository,
                    ServiceDatabaseProvisioner,
                    NodeConfigBackfillService,
                ],
            },
            {
                provide: PlatformServicesService,
                useFactory: (
                    ...deps: ConstructorParameters<
                        typeof PlatformServicesService.live
                    >
                ) => new PlatformServicesService.live(...deps),
                inject: [EnvService, DockerEngine],
            },
            {
                provide: ServicesTierProvisioner,
                useFactory: (
                    ...deps: ConstructorParameters<
                        typeof ServicesTierProvisioner.live
                    >
                ) => new ServicesTierProvisioner.live(...deps),
                inject: [EnvService, DockerEngine],
            },
            {
                provide: ApiServiceProvisioner,
                useFactory: (
                    ...deps: ConstructorParameters<
                        typeof ApiServiceProvisioner.live
                    >
                ) => new ApiServiceProvisioner.live(...deps),
                inject: [EnvService, DockerEngine, ServicesTierProvisioner],
            },
            {
                provide: ProvisioningService,
                useFactory: (
                    ...deps: ConstructorParameters<
                        typeof ProvisioningService.live
                    >
                ) => new ProvisioningService.live(...deps),
                inject: [ApiServiceProvisioner],
            },
        ],
    },
    OrchestratorService,
    ProvisioningService,
    SetupCompletionService,
    ServiceDatabaseProvisioner,
    PlatformServicesService,
    UpgradeCoordinator
) {}

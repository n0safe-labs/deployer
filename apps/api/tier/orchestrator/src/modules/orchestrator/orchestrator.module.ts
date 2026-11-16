import { resolve } from 'node:path'

import { Effect } from 'effect'

import { DockerEngine } from '@deployer/docker'
import { createModuleContext } from '@deployer/nest-effect'
import {
    NodeConfigRepository,
    type NodeConfigRepositoryShape,
} from '@deployer/node-state'
import type { PersistedSetupState, RuntimeMode } from '@deployer/orchestrator'
import { EnvModule, EnvService } from '@deployer/shared/config/env/env.module'

import {
    ApiServiceProvisioner,
    makeApiServiceProvisioner,
} from '../provisioning/api-service-provisioner.service'
import {
    makeProvisioningService,
    ProvisioningService,
} from '../provisioning/provisioning.service'
import {
    makeServicesTierProvisioner,
    ServicesTierProvisioner,
} from '../provisioning/services-tier-provisioner.service'

import { OrchestratorController } from './orchestrator.controller'
import { OrchestratorService, type OrchestratorShape } from './orchestrator.service'
import { PhaseRunner } from './phase-runner'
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
function asSetupState(value: string | null | undefined): PersistedSetupState | null {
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
        imports: [EnvModule],
        controllers: [OrchestratorController],
        // The setup handover is in this process now, so it calls these two
        // services directly instead of POSTing to `/orchestrator/handover`.
        exports: [OrchestratorService, SetupCompletionService],
        providers: [
            {
                provide: OrchestratorService,
                useFactory: (nodeConfig: NodeConfigRepositoryShape) =>
                    new OrchestratorService.live(
                        process.env.ORCHESTRATOR_STATE_FILE ??
                            resolve(
                                process.cwd(),
                                '.orchestrator-state.json'
                            ),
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
                inject: [NodeConfigRepository],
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
                useFactory: (nodeConfig: NodeConfigRepositoryShape) =>
                    new SetupCompletionService.live(nodeConfig),
                inject: [NodeConfigRepository],
            },
            {
                provide: ServicesTierProvisioner,
                useFactory: makeServicesTierProvisioner,
                inject: [EnvService, DockerEngine],
            },
            {
                provide: ApiServiceProvisioner,
                useFactory: makeApiServiceProvisioner,
                inject: [EnvService, DockerEngine, ServicesTierProvisioner],
            },
            {
                provide: ProvisioningService,
                useFactory: makeProvisioningService,
                inject: [ApiServiceProvisioner],
            },
        ],
    },
    OrchestratorService,
    ProvisioningService,
    SetupCompletionService
) {}

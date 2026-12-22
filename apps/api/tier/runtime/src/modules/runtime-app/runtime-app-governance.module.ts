import { createModuleContext, serviceLifecycle } from '@deployer/nest-effect'
import { DatabaseModule } from '@deployer/shared/core/modules/database/database.module'
import {
    GlobalDatabaseService,
    type GlobalDatabaseServiceShape,
} from '@deployer/shared/core/modules/database/services/global-database.service'

import { WorkloadCredentialRenewalScheduler } from '../deployment/services/workload-token/workload-credential-renewal.scheduler'

import { RuntimeAppGovernanceController } from './runtime-app-governance.controller'
import { NodeAgentGovernancePort } from './runtime-app-governance.node-gateway'
import { RuntimeAppGovernanceRepository } from './runtime-app-governance.repository'
import { RuntimeAppGovernanceService } from './runtime-app-governance.service'
import { RuntimeAppQuotaPolicyResolutionController } from './runtime-app-quota-policy-resolution.controller'

/**
 * G05 F3 runtime governance control plane: persisted quota policies, audit
 * checkpoint/export metadata mirrors, retention policies and node-agent admin
 * proxying. Dedicated module; import it from RuntimeServiceModule (see the
 * integration snippet in the change report).
 */
export class RuntimeAppGovernanceModule extends createModuleContext({
    imports: [DatabaseModule],
    controllers: [
        RuntimeAppGovernanceController,
        RuntimeAppQuotaPolicyResolutionController,
    ],
    providers: [
        {
            provide: RuntimeAppGovernanceRepository,
            useFactory: (database: GlobalDatabaseServiceShape) =>
                new RuntimeAppGovernanceRepository.live(database),
            inject: [GlobalDatabaseService],
        },
        {
            provide: RuntimeAppGovernanceService,
            useClass: RuntimeAppGovernanceService.live,
        },
        {
            provide: NodeAgentGovernancePort,
            useFactory: () => new NodeAgentGovernancePort.live(),
        },
        {
            provide: WorkloadCredentialRenewalScheduler,
            useClass: WorkloadCredentialRenewalScheduler.live,
        },
        serviceLifecycle(WorkloadCredentialRenewalScheduler),
    ],
    exports: [RuntimeAppGovernanceService, NodeAgentGovernancePort],
}) {}

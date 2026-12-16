import { createModuleContext } from '@deployer/nest-effect'

import { ServiceClientRegistry } from '@/clients/service-registry'

import { RuntimeAppGovernanceController } from './controllers/runtime-app-governance.controller'
import { RuntimeAppGovernanceClientsPort } from './runtime-app-governance.clients.port'
import { RuntimeAppGovernanceService } from './services/runtime-app-governance.service'

/**
 * G05 F3 BFF governance proxy: tenant-scoped, platform-admin procedures over
 * the runtime service's governance control plane. Dedicated module; add it to
 * BffModule imports once integrated (do not edit bff.module.ts in this wave).
 */
export class RuntimeAppGovernanceModule extends createModuleContext({
    controllers: [RuntimeAppGovernanceController],
    providers: [
        {
            provide: RuntimeAppGovernanceClientsPort,
            useExisting: ServiceClientRegistry,
        },
        {
            provide: RuntimeAppGovernanceService,
            useClass: RuntimeAppGovernanceService.live,
        },
    ],
    exports: [RuntimeAppGovernanceClientsPort, RuntimeAppGovernanceService],
}) {}

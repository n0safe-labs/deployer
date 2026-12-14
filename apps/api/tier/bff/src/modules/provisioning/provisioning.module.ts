import { createModuleContext } from '@deployer/nest-effect'

import { ServiceClientRegistry } from '@/clients/service-registry'

import { ProvisioningController } from './controllers/provisioning.controller'
import { ProvisioningClientsPort } from './provisioning.clients.port'
import { ProvisioningService } from './services/provisioning.service'

/**
 * The Fleet → Provision screen.
 *
 * The fleet clients come from the global `ServiceClientModule`; this module only binds the
 * port the Effect service yields and declares the controller.
 */
export class ProvisioningModule extends createModuleContext({
    controllers: [ProvisioningController],
    providers: [
        {
            provide: ProvisioningClientsPort,
            useExisting: ServiceClientRegistry,
        },
        {
            provide: ProvisioningService,
            useClass: ProvisioningService.live,
        },
    ],
}) {}

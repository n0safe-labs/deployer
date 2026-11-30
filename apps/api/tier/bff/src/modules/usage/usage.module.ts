import { createModuleContext } from '@deployer/nest-effect'

import { ServiceClientRegistry } from '@/clients/service-registry'

import { UsageController } from './controllers/usage.controller'
import { UsageService } from './services/usage.service'
import { UsageClientsPort } from './usage.ports'

/**
 * Usage — the dashboard's `/settings/usage` screen.
 *
 * The reader is declared here, like every module in this tier. The clients are not: the port
 * is bound to the one `@Global()` registry with `useExisting`.
 */
export class UsageModule extends createModuleContext({
    controllers: [UsageController],
    providers: [
        { provide: UsageClientsPort, useExisting: ServiceClientRegistry },
        { provide: UsageService, useClass: UsageService.live },
    ],
}) {}

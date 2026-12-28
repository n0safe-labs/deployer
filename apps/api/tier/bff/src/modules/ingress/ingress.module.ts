import { createModuleContext } from '@deployer/nest-effect'
import { ServiceClientRegistry } from '@deployer/shared/server'

import { IngressConfigController } from './controllers/ingress-config.controller'
import { IngressController } from './controllers/ingress.controller'
import { IngressClientsPort } from './ingress.clients.port'
import { IngressService } from './services/ingress.service'

/**
 * Ingress — the console's middleware configuration section (fleet-owned rules, forwarded).
 */
export class IngressModule extends createModuleContext({
    controllers: [IngressController, IngressConfigController],
    providers: [
        {
            provide: IngressClientsPort,
            useExisting: ServiceClientRegistry,
        },
        { provide: IngressService, useClass: IngressService.live },
    ],
}) {}

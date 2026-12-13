import { createModuleContext } from '@deployer/nest-effect'

import { ServiceClientRegistry } from '@/clients/service-registry'

import { IngressController } from './controllers/ingress.controller'
import { IngressClientsPort } from './ingress.clients.port'
import { IngressService } from './services/ingress.service'

/**
 * Ingress — the console's middleware configuration section (fleet-owned rules, forwarded).
 */
export class IngressModule extends createModuleContext({
    controllers: [IngressController],
    providers: [
        {
            provide: IngressClientsPort,
            useExisting: ServiceClientRegistry,
        },
        { provide: IngressService, useClass: IngressService.live },
    ],
}) {}

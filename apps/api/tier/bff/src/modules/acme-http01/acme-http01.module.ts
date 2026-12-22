import { createModuleContext } from '@deployer/nest-effect'

import { ServiceClientRegistry } from '@/clients/service-registry'

import { AcmeHttp01ClientsPort } from './acme-http01.clients.port'
import { AcmeHttp01Service } from './acme-http01.service'
import { AcmeHttp01Controller } from './controllers/acme-http01.controller'

/**
 * BFF ACME HTTP-01 solver module (H09 feature 4).
 *
 * Bind the clients port to the global `ServiceClientRegistry` with
 * `useExisting`, so calls to fleet preserve the caller credentials and active
 * organization. Register this module once from the BFF app module and add the
 * contract namespace to the BFF barrel (snippet in H09-integration.md).
 */
export class AcmeHttp01Module extends createModuleContext({
    controllers: [AcmeHttp01Controller],
    providers: [
        {
            provide: AcmeHttp01ClientsPort,
            useExisting: ServiceClientRegistry,
        },
        { provide: AcmeHttp01Service, useClass: AcmeHttp01Service.live },
    ],
    exports: [AcmeHttp01Service, AcmeHttp01ClientsPort],
}) {}

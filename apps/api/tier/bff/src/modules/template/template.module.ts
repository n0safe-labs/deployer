import { createModuleContext } from '@deployer/nest-effect'

import { ServiceClientRegistry } from '@/clients/service-registry'

import { TemplateController } from './controllers/template.controller'
import { TemplateService } from './services/template.service'
import { TemplateClientsPort } from './template.clients.port'

/**
 * Template — the catalogue and detail screens.
 *
 * The composed reads call the project service's template contract through
 * `TemplateClientsPort` (bound to the ONE global registry). The template contract
 * is not part of `projectServiceContract` because that router is at TypeScript's
 * declaration-serialization limit; the port binds the same client to the module
 * without growing it.
 */
export class TemplateModule extends createModuleContext({
    controllers: [TemplateController],
    providers: [
        { provide: TemplateClientsPort, useExisting: ServiceClientRegistry },
        { provide: TemplateService, useClass: TemplateService.live },
    ],
}) {}

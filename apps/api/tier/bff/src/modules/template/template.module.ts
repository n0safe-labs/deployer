import { createModuleContext } from '@deployer/nest-effect'

import { ServiceClientRegistry } from '@/clients/service-registry'

import { TemplateController } from './controllers/template.controller'
import { TemplateService } from './services/template.service'
import { TemplateClientsPort } from './template.ports'

/**
 * Template — the create-service wizard's catalogue.
 *
 * The project service owns the catalogue and its install; this module mounts the same contract
 * at the edge. The client is not declared: it comes from the `@Global()` `ServiceClientModule`,
 * and `TemplateClientsPort` is bound to the ONE registry with `useExisting`.
 */
export class TemplateModule extends createModuleContext({
    controllers: [TemplateController],
    providers: [
        { provide: TemplateClientsPort, useExisting: ServiceClientRegistry },
        { provide: TemplateService, useClass: TemplateService.live },
    ],
}) {}

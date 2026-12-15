import { createModuleContext, effectHostProvider } from '@deployer/nest-effect'

import { ServiceClientRegistry } from '@/clients/service-registry'

import { ScreenReadService } from '../../shared/screen-read/services/screen-read.service'
import { ProjectsModule } from '../projects/projects.module'
import { ProjectsReadService } from '../projects/services/projects-read.service'
import { ProjectsWriteService } from '../projects/services/projects-write.service'

import { ServiceRuntimeController } from './controllers/service-runtime.controller'
import { ServiceRuntimeClientsPort } from './service-runtime.clients.port'
import { ServiceRuntimeService } from './services/service-runtime.service'

/**
 * Service runtime — `/services/[serviceId]/runtime`.
 *
 * The project owner supplies the stored config and the write; the fleet client supplies
 * live placement; the runtime client supplies scale. Declared like `ServicesModule`, and
 * the clients are not declared: `ServiceRuntimeClientsPort` is bound to the ONE
 * `@Global()` registry with `useExisting`.
 */
export class ServiceRuntimeModule extends createModuleContext(
    {
        imports: [ProjectsModule],
        controllers: [ServiceRuntimeController],
        providers: [
            effectHostProvider(),
            {
                provide: ServiceRuntimeClientsPort,
                useExisting: ServiceClientRegistry,
            },
            { provide: ScreenReadService, useClass: ScreenReadService.live },
            {
                provide: ServiceRuntimeService,
                useClass: ServiceRuntimeService.live,
            },
        ],
    },
    ScreenReadService,
    ProjectsReadService,
    ProjectsWriteService,
    ServiceRuntimeService
) {}

import { createModuleContext, effectHostProvider } from '@deployer/nest-effect'

import { ServiceClientRegistry } from '@/clients/service-registry'

import { ScreenReadService } from '../../shared/screen-read/services/screen-read.service'
import { ProjectsModule } from '../projects/projects.module'
import { ProjectsReadService } from '../projects/services/projects-read.service'
import { ProjectsWriteService } from '../projects/services/projects-write.service'

import { ServiceBuildController } from './controllers/service-build.controller'
import { ServiceBuildClientsPort } from './service-build.clients.port'
import { ServiceBuildService } from './services/service-build.service'

/**
 * Service build — the dashboard's `/services/[serviceId]/build` screen.
 *
 * The project module supplies the stored service row and the write; the project client
 * supplies the deployment rules, and the runtime client supplies the deployment ledger
 * behind the run list. Declared like `ServicesModule`; the clients are not declared:
 * `ServiceBuildClientsPort` is bound to the ONE `@Global()` registry with `useExisting`.
 */
export class ServiceBuildModule extends createModuleContext(
    {
        imports: [ProjectsModule],
        controllers: [ServiceBuildController],
        providers: [
            effectHostProvider(),
            {
                provide: ServiceBuildClientsPort,
                useExisting: ServiceClientRegistry,
            },
            { provide: ScreenReadService, useClass: ScreenReadService.live },
            {
                provide: ServiceBuildService,
                useClass: ServiceBuildService.live,
            },
        ],
    },
    ScreenReadService,
    ProjectsReadService,
    ProjectsWriteService,
    ServiceBuildService
) {}

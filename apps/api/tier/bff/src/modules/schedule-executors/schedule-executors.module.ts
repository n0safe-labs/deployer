import { createModuleContext } from '@deployer/nest-effect'

import { ServiceClientRegistry } from '@/clients/service-registry'

import { ScheduleExecutorsController } from './controllers/schedule-executors.controller'
import { ScheduleExecutorsClientsPort } from './schedule-executors.clients.port'
import { ScheduleExecutorsService } from './services/schedule-executors.service'

/**
 * External schedule executors at the edge (H09 F3). Composes the runtime
 * contract through the shared service-client registry; owns no row here.
 */
export class ScheduleExecutorsModule extends createModuleContext({
    controllers: [ScheduleExecutorsController],
    providers: [
        {
            provide: ScheduleExecutorsClientsPort,
            useExisting: ServiceClientRegistry,
        },
        {
            provide: ScheduleExecutorsService,
            useClass: ScheduleExecutorsService.live,
        },
    ],
    exports: [ScheduleExecutorsService],
}) {}

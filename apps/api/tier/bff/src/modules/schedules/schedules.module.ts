import { createModuleContext } from '@deployer/nest-effect'

import { ServiceClientRegistry } from '@/clients/service-registry'

import { SchedulesController } from './controllers/schedules.controller'
import { SchedulesClientsPort } from './schedules.clients.port'
import { SchedulesService } from './services/schedules.service'

/**
 * Schedules — a service's scheduled workloads, composed from the runtime.
 */
export class SchedulesModule extends createModuleContext({
    controllers: [SchedulesController],
    providers: [
        {
            provide: SchedulesClientsPort,
            useExisting: ServiceClientRegistry,
        },
        { provide: SchedulesService, useClass: SchedulesService.live },
    ],
}) {}

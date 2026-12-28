import {
    createModuleContext,
    serviceLifecycle,
    type UnmetOf,
} from '@deployer/nest-effect'
import {
    BackgroundDatabasePort,
    DatabasePort,
} from '@deployer/shared/core/modules/database/storage'

import { JobsInternalController } from './controllers/jobs-internal.controller'
import { JobQueueMaintenanceService } from './services/job-queue-maintenance.service'
import { JobQueueService } from './services/job-queue.service'
import { JobQueueRepository } from './repositories/job-queue.repository'

/**
 * The jobs domain: the durable queue, dead letters and recurring schedules.
 *
 * The module owns the Effect services its controller yields; the repository and
 * maintenance loop are internal providers, while `JobQueueService` is exported as
 * the domain's public surface.
 */
export class JobsDomainModule extends createModuleContext(
    {
        controllers: [JobsInternalController],
        providers: [
            { provide: JobQueueRepository, useClass: JobQueueRepository.live },
            { provide: JobQueueService, useClass: JobQueueService.live },
            {
                provide: JobQueueMaintenanceService,
                useClass: JobQueueMaintenanceService.live,
            },
            serviceLifecycle(JobQueueMaintenanceService),
        ],
        exports: [JobQueueService],
    },
    DatabasePort,
    BackgroundDatabasePort
) {}

/** What this module forwards upward: empty when every provider its controller yields is declared here. */
export type JobsRequirements = UnmetOf<typeof JobsDomainModule>

import { createModuleContext } from '@deployer/nest-effect'
import { DatabasePort } from '@deployer/shared/core/modules/database/storage'

import { TracesController } from './controllers/traces.controller'
import { TracesRepository } from './traces.repository'
import { TracesService } from './traces.service'

/**
 * Persisted OTLP trace explorer (H08 feature 1).
 *
 * Registers its own controller, service and Drizzle repository. Reads are
 * scoped to `currentOrganizationId()` inside the repository; the module
 * declares `DatabasePort` as its extra Effect context.
 */
export class TracesModule extends createModuleContext(
    {
        controllers: [TracesController],
        providers: [
            { provide: TracesRepository, useClass: TracesRepository.live },
            { provide: TracesService, useClass: TracesService.live },
        ],
        exports: [TracesRepository, TracesService],
    },
    DatabasePort
) {}

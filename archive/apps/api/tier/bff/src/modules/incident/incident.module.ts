import { createModuleContext } from '@deployer/nest-effect'

import { ServiceClientRegistry } from '@/clients/service-registry'

import { IncidentController } from './controllers/incident.controller'
import { IncidentClientsPort } from './incident.ports'
import { IncidentRepository } from './repositories/incident.repository'
import { IncidentService } from './services/incident.service'

/**
 * The incident strip.
 *
 * ── WHY THE READERS ARE DECLARED HERE ───────────────────────────────────────
 * `IncidentService` and `IncidentRepository` are consumed only by this controller, so
 * declaring them at `BffModule` level would give every imported module scope it does not
 * need. The clients are NOT declared: they come from the `@Global()` `ServiceClientModule`,
 * and this module names only the port over the one registry member the fan-out uses.
 */
export class IncidentModule extends createModuleContext({
    controllers: [IncidentController],
    providers: [
        { provide: IncidentClientsPort, useExisting: ServiceClientRegistry },
        { provide: IncidentRepository, useClass: IncidentRepository.live },
        { provide: IncidentService, useClass: IncidentService.live },
    ],
}) {}

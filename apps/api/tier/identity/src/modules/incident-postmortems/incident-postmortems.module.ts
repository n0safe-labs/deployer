import { createModuleContext } from '@deployer/nest-effect'
import { DatabasePort } from '@deployer/shared/core/modules/database/storage'

import { IncidentPostmortemInternalController } from './controllers/incident-postmortem-internal.controller'
import { IncidentPostmortemRepository } from './repositories/incident-postmortem.repository'

/** Identity owns `incident_postmortems` and `incident_postmortem_actions`; the BFF composes the editor. */
export class IncidentPostmortemsDomainModule extends createModuleContext(
    {
        controllers: [IncidentPostmortemInternalController],
        providers: [
            {
                provide: IncidentPostmortemRepository,
                useClass: IncidentPostmortemRepository.live,
            },
        ],
    },
    DatabasePort
) {}

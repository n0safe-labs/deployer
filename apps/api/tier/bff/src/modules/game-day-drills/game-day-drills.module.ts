import { createModuleContext } from '@deployer/nest-effect'

import { ServiceClientRegistry } from '@/clients/service-registry'

import { GameDayDrillsController } from './controllers/game-day-drills.controller'
import { GameDayDrillsClientsPort } from './game-day-drills.clients.port'
import { GameDayDrillsService } from './game-day-drills.service'

/**
 * I06 F4 — safe-fault game day drill screen module.
 *
 * Forwards every procedure to the fleet service via the shared typed registry;
 * the fleet service owns drill rows, tenant scope, preconditions, refusals and
 * RTO reports.
 */
export class GameDayDrillsModule extends createModuleContext(
    {
        controllers: [GameDayDrillsController],
        providers: [
            {
                provide: GameDayDrillsClientsPort,
                useExisting: ServiceClientRegistry,
            },
            {
                provide: GameDayDrillsService,
                useClass: GameDayDrillsService.live,
            },
        ],
    },
    GameDayDrillsClientsPort,
    GameDayDrillsService
) {}

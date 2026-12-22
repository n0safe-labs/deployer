import { createModuleContext } from '@deployer/nest-effect'
import { GlobalDatabaseModule } from '@deployer/shared/core/modules/database/global/global-database.module'
import { DatabasePort } from '@deployer/shared/core/modules/database/storage'

import { FleetDb } from '../../core/database/fleet-db'

import { GameDayDrillsController } from './controllers/game-day-drills.controller'
import {
    DrillClockPort,
    DrillFactsPort,
    FaultApiDoorPort,
    FaultPgTaskPort,
    FaultReplicaPort,
    FaultWireguardPort,
} from './game-day-drills.ports'
import { SafeFaultDrillsRepository } from './game-day-drills.repository'
import { SafeFaultDrillsService } from './game-day-drills.service'

/**
 * I06 F4 — safe-fault game day drills.
 *
 * Self-contained Nest module over the shared global database: repository,
 * service, controller and the live fault/facts/clock ports (which refuse by
 * name until real capabilities are wired; tests inject fakes through the
 * Effect service tags). Register once from `FleetServiceModule`; no existing
 * module/barrel is edited here.
 */
export class GameDayDrillsModule extends createModuleContext(
    {
        imports: [GlobalDatabaseModule],
        controllers: [GameDayDrillsController],
        providers: [
            { provide: FleetDb, useValue: FleetDb.live },
            {
                provide: FaultReplicaPort,
                useClass: FaultReplicaPort.live,
            },
            {
                provide: FaultPgTaskPort,
                useClass: FaultPgTaskPort.live,
            },
            {
                provide: FaultWireguardPort,
                useClass: FaultWireguardPort.live,
            },
            {
                provide: FaultApiDoorPort,
                useClass: FaultApiDoorPort.live,
            },
            {
                provide: DrillFactsPort,
                useClass: DrillFactsPort.live,
            },
            {
                provide: DrillClockPort,
                useClass: DrillClockPort.live,
            },
            {
                provide: SafeFaultDrillsRepository,
                useClass: SafeFaultDrillsRepository.live,
            },
            {
                provide: SafeFaultDrillsService,
                useClass: SafeFaultDrillsService.live,
            },
        ],
    },
    SafeFaultDrillsRepository,
    SafeFaultDrillsService,
    FaultReplicaPort,
    FaultPgTaskPort,
    FaultWireguardPort,
    FaultApiDoorPort,
    DrillFactsPort,
    DrillClockPort,
    FleetDb,
    DatabasePort
) {}

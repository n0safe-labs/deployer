import { Effect } from 'effect'

import { createModuleContext } from '@deployer/nest-effect'
import { GlobalDatabaseModule } from '@deployer/shared/core/modules/database/global/global-database.module'
import {
    GlobalDatabaseService,
    type GlobalDatabaseServiceShape,
} from '@deployer/shared/core/modules/database/services/global-database.service'

import { FleetDatabasePort } from '../fleet/repositories/fleet.repository'

import { IslandModeController } from './island-mode.controller'
import {
    DbIslandReachabilityPort,
    DbIslandRosterPort,
    FileIslandLastGoodIngressPort,
} from './island-mode.live-ports'
import {
    IslandClockPort,
    IslandLastGoodIngressPort,
    IslandReachabilityPort,
    IslandRosterPort,
    IslandTransitionRepository,
} from './island-mode.ports'
import { IslandTransitionRepositoryImpl } from './island-mode.repository'
import { IslandMode } from './island-mode.service'

/**
 * I07 F4 — partition-tolerant island mode, persisted transition ledger and
 * validated last-good ingress cache.
 *
 * Roster/reachability read the fleet's persisted `cluster_nodes` inventory;
 * transitions persist in `island_mode_transitions`; last-good ingress writes
 * are validated and stored atomically under `DEPLOYER_ISLAND_LAST_GOOD_DIR`
 * (default `<NODE_AGENT_DATA_DIR>/last-good-ingress`).
 */
export class IslandModeModule extends createModuleContext(
    {
        imports: [GlobalDatabaseModule],
        controllers: [IslandModeController],
        providers: [
            {
                provide: FleetDatabasePort,
                useExisting: GlobalDatabaseService,
            },
            {
                provide: IslandTransitionRepository,
                useClass: IslandTransitionRepositoryImpl,
            },
            {
                provide: IslandClockPort,
                useFactory: () => ({
                    now: () => Effect.sync(() => new Date()),
                }),
            },
            {
                provide: IslandRosterPort,
                inject: [GlobalDatabaseService],
                useFactory: (database: GlobalDatabaseServiceShape) =>
                    new DbIslandRosterPort(database),
            },
            {
                provide: IslandReachabilityPort,
                inject: [GlobalDatabaseService],
                useFactory: (database: GlobalDatabaseServiceShape) =>
                    new DbIslandReachabilityPort(database),
            },
            {
                provide: IslandLastGoodIngressPort,
                useFactory: () => new FileIslandLastGoodIngressPort(),
            },
            { provide: IslandMode, useClass: IslandMode.live },
        ],
        exports: [IslandMode],
    },
    IslandMode,
    IslandTransitionRepository,
    IslandRosterPort,
    IslandReachabilityPort,
    IslandLastGoodIngressPort,
    IslandClockPort,
    FleetDatabasePort
) {}

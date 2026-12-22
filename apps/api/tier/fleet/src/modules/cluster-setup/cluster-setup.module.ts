import { createModuleContext } from '@deployer/nest-effect'
import { GlobalDatabaseModule } from '@deployer/shared/core/modules/database/global/global-database.module'
import { DatabasePort } from '@deployer/shared/core/modules/database/storage'

import { FleetDb } from '@/core/database/fleet-db'

import { ClusterSetupRepository } from './cluster-setup.repository'
import { ClusterSetupService } from './cluster-setup.service'
import { ClusterSetupController } from './controllers/cluster-setup.controller'

/**
 * I06 F1 — cluster setup spec revisions, signed one-time join capabilities and
 * join preview.
 *
 * Platform-scoped module over the fleet database: the controller exposes the
 * `/cluster-setup` contract, the repository owns the Drizzle reads/conditional
 * one-time update, and the service owns signing, policy and preview/redeem
 * rules. Register once in `FleetServiceModule` (snippet in
 * `docs/feature-wave/I06-integration.md`); no existing module/barrel is edited
 * here.
 */
export class ClusterSetupModule extends createModuleContext(
    {
        imports: [GlobalDatabaseModule],
        controllers: [ClusterSetupController],
        providers: [
            { provide: FleetDb, useValue: FleetDb.live },
            {
                provide: ClusterSetupRepository,
                useClass: ClusterSetupRepository.live,
            },
            {
                provide: ClusterSetupService,
                useFactory: () => new ClusterSetupService.live(),
            },
        ],
        exports: [ClusterSetupService],
    },
    ClusterSetupRepository,
    ClusterSetupService,
    FleetDb,
    DatabasePort
) {}

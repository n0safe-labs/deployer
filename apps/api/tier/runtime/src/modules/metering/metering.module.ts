import { createModuleContext, serviceLifecycle } from '@deployer/nest-effect'
import { DatabaseModule } from '@deployer/shared/core/modules/database/database.module'
import {
    DatabasePort,
    PlatformDatabasePort,
    type DatabaseShape,
} from '@deployer/shared/core/modules/database/storage'
import { CoreDockerModule } from '@deployer/shared/core/modules/docker/docker.module'
import {
    PlatformControlStore,
    type PlatformControlStoreShape,
} from '@deployer/shared/core/modules/platform-control/platform-control.store'
import {
    PlatformSecret,
    type PlatformSecretShape,
} from '@deployer/shared/core/modules/auth/orpc/secrets'
import { PeerReads } from '@deployer/shared/core/modules/peer-reads/index'
import {
    isWorkerProcess,
    ServiceClients,
    type ServiceClientRegistry,
} from '@deployer/shared/server'

import { MeteringController } from './controllers/metering.controller'
import { MeteringRepositoryPort } from './metering.ports'
import { MeteringRepository } from './repositories/metering.repository'
import { MeteringCollector } from './services/metering-collector.service'
import { MeteringReadService } from './services/metering-read.service'
import { MeteringRollupService } from './services/metering-rollup.service'

/**
 * Resource metering: sample the engine, roll samples up, and serve the read.
 *
 * Two lifecycles: the collector writes samples on its interval, the rollup
 * service rebuilds buckets and applies retention. Both are idempotent, so a
 * restart is a normal event rather than a data-loss event.
 */
export class MeteringModule extends createModuleContext({
    imports: [DatabaseModule, CoreDockerModule],
    controllers: [MeteringController],
    providers: [
        {
            provide: MeteringRepository,
            useFactory: (
                database: DatabaseShape,
                platformDatabase: DatabaseShape,
                services: ServiceClientRegistry,
                secrets: PlatformSecretShape,
                platform?: PlatformControlStoreShape
            ) =>
                new MeteringRepository(
                    database,
                    platform,
                    platformDatabase,
                    new PeerReads(services, secrets, 'svc-runtime')
                ),
            inject: [
                DatabasePort,
                PlatformDatabasePort,
                ServiceClients,
                PlatformSecret,
                { token: PlatformControlStore, optional: true },
            ],
        },
        {
            provide: MeteringRepositoryPort,
            useExisting: MeteringRepository,
        },
        {
            provide: MeteringCollector,
            useClass: MeteringCollector.live,
        },
        // Metering collection and rollup lifecycles run only in the standalone runtime worker.
        ...(isWorkerProcess('execution')
            ? [serviceLifecycle(MeteringCollector)]
            : []),
        {
            provide: MeteringRollupService,
            useClass: MeteringRollupService.live,
        },
        ...(isWorkerProcess('execution')
            ? [serviceLifecycle(MeteringRollupService)]
            : []),
        {
            provide: MeteringReadService,
            useClass: MeteringReadService.live,
        },
    ],
    exports: [MeteringRepositoryPort, MeteringReadService],
}) {}

import { createModuleContext } from '@deployer/nest-effect'
import { DatabaseModule } from '@deployer/shared/core/modules/database/database.module'
import { EnvModule, EnvService } from '@deployer/shared/config/env/env.module'
import { CoreDockerModule } from '@deployer/shared/core/modules/docker/docker.module'
import {
    NodeConfigSnapshot,
    type NodeConfigSnapshotShape,
} from '@deployer/shared/core/modules/node-state/node-config.snapshot'
import { NodeStateModule } from '@deployer/shared/core/modules/node-state/node-state.module'

import { RuntimeDb } from '../../../../core/database/runtime-db'

import { PlatformDbBackupConfig } from '../platform-db-backup.config'
import { PlatformDbBackupConfigPort } from '../platform-db-backup.ports'

import { PlatformPitrCommandPort } from './platform-pitr-command.port'
import { PlatformPitrConfigPort } from './platform-pitr-config.port'
import { PlatformPitrController } from './platform-pitr.controller'
import { PlatformPitrDockerPort } from './platform-pitr-docker.port'
import { PlatformPitrStore } from './platform-pitr.repository'
import { PlatformPitrService } from './platform-pitr.service'

/**
 * Platform/global Postgres PITR restore planner, scratch verification,
 * confirmed cutover and audit ledger.
 *
 * Self-contained on purpose: the runtime database handle, Docker engine, the
 * global connection port (same resolver as platform backups) and the PITR
 * store all resolve inside this module, so importing it adds the controller
 * without touching the host module's provider list. The primary wiring in
 * `database.module.ts` is one `imports` entry.
 */
export class PlatformPitrModule extends createModuleContext({
    imports: [DatabaseModule, EnvModule, NodeStateModule, CoreDockerModule],
    controllers: [PlatformPitrController],
    providers: [
        { provide: RuntimeDb, useValue: RuntimeDb.live },
        {
            provide: PlatformDbBackupConfigPort,
            useFactory: (env: EnvService, snapshot: NodeConfigSnapshotShape) =>
                new PlatformDbBackupConfig(env, snapshot),
            inject: [EnvService, NodeConfigSnapshot],
        },
        {
            provide: PlatformPitrStore,
            useClass: PlatformPitrStore.live,
        },
        {
            provide: PlatformPitrConfigPort,
            useClass: PlatformPitrConfigPort.live,
        },
        {
            provide: PlatformPitrCommandPort,
            useClass: PlatformPitrCommandPort.live,
        },
        {
            provide: PlatformPitrDockerPort,
            useClass: PlatformPitrDockerPort.live,
        },
        {
            provide: PlatformPitrService,
            useClass: PlatformPitrService.live,
        },
    ],
    exports: [PlatformPitrService],
}) {}

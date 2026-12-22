import { createModuleContext } from '@deployer/nest-effect'
import { GlobalDatabaseModule } from '@deployer/shared/core/modules/database/global/global-database.module'
import {
    GlobalDatabaseService,
    type GlobalDatabaseServiceShape,
} from '@deployer/shared/core/modules/database/services/global-database.service'
import { DatabasePort } from '@deployer/shared/core/modules/database/storage'

import { FleetDb } from '../../core/database/fleet-db'

import { DrReplicationController } from './dr-replication.controller'
import {
    DbDrRosterManifestPort,
    FileDrMeshPeerTransferPort,
    LiveDrSignerPort,
} from './dr-replication.live-ports'
import {
    DrClockPort,
    DrMeshPeerTransferPort,
    DrRosterManifestPort,
    DrSecretSealPort,
    DrSignerPort,
} from './dr-replication.ports'
import { DrReplicationRepository } from './dr-replication.repository'
import { DrReplication } from './dr-replication.service'

/**
 * I07 F3 — mesh-replicated DR, shard repair, restore attestations and Shamir
 * recovery kits.
 *
 * Persists manifests, replicas, repair jobs, attestations and sealed shares in
 * the global database. The live signer uses `DEPLOYER_DR_SIGNING_PRIVATE_KEY_PEM`
 * when configured (otherwise an ephemeral key); roster records read/write the
 * signed manifest row; shard transfer is durable under `DEPLOYER_DR_SHARD_DIR`
 * (default `<NODE_AGENT_DATA_DIR>/dr-shards`).
 */
export class DrReplicationModule extends createModuleContext(
    {
        imports: [GlobalDatabaseModule],
        controllers: [DrReplicationController],
        providers: [
            { provide: FleetDb, useValue: FleetDb.live },
            {
                provide: DrReplicationRepository,
                useClass: DrReplicationRepository.live,
            },
            { provide: DrClockPort, useClass: DrClockPort.live },
            { provide: DrSecretSealPort, useClass: DrSecretSealPort.live },
            {
                provide: DrSignerPort,
                useFactory: () => new LiveDrSignerPort(),
            },
            {
                provide: DrRosterManifestPort,
                inject: [GlobalDatabaseService],
                useFactory: (database: GlobalDatabaseServiceShape) =>
                    new DbDrRosterManifestPort(database),
            },
            {
                provide: DrMeshPeerTransferPort,
                useFactory: () => new FileDrMeshPeerTransferPort(),
            },
            { provide: DrReplication, useClass: DrReplication.live },
        ],
        exports: [DrReplication],
    },
    DrReplicationRepository,
    DrReplication,
    DrClockPort,
    DrSecretSealPort,
    DrSignerPort,
    DrRosterManifestPort,
    DrMeshPeerTransferPort,
    FleetDb,
    DatabasePort
) {}

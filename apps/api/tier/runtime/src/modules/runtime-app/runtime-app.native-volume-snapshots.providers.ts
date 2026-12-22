import {
    GlobalDatabaseService,
    type GlobalDatabaseServiceShape,
} from '@deployer/shared/core/modules/database/services/global-database.service'

import { KubernetesVolumeSnapshotAdapter } from '../runners/kubernetes/volume-snapshot/kubernetes-volume-snapshot.adapter'
import { NomadVolumeSnapshotAdapter } from '../runners/nomad/volume-snapshot/nomad-volume-snapshot.adapter'

import { RuntimeAppNativeVolumeSnapshotsController } from './runtime-app.native-volume-snapshots.controller'
import { NativeVolumeSnapshotPort } from './runtime-app.native-volume-snapshots.port'
import { RuntimeAppNativeVolumeSnapshotsRepository } from './runtime-app.native-volume-snapshots.repository'
import { RuntimeAppNativeVolumeSnapshotsService } from './runtime-app.native-volume-snapshots.service'

export const RUNTIME_APP_NATIVE_VOLUME_SNAPSHOTS_CONTROLLERS = [
    RuntimeAppNativeVolumeSnapshotsController,
]

export const RUNTIME_APP_NATIVE_VOLUME_SNAPSHOTS_PROVIDERS = [
    {
        provide: RuntimeAppNativeVolumeSnapshotsRepository,
        useFactory: (database: GlobalDatabaseServiceShape) =>
            new RuntimeAppNativeVolumeSnapshotsRepository.live(database),
        inject: [GlobalDatabaseService],
    },
    {
        provide: KubernetesVolumeSnapshotAdapter,
        useClass: KubernetesVolumeSnapshotAdapter.live,
    },
    {
        provide: NomadVolumeSnapshotAdapter,
        useClass: NomadVolumeSnapshotAdapter.live,
    },
    {
        provide: RuntimeAppNativeVolumeSnapshotsService,
        useClass: RuntimeAppNativeVolumeSnapshotsService.live,
    },
    {
        provide: NativeVolumeSnapshotPort,
        useClass: NativeVolumeSnapshotPort.live,
    },
]

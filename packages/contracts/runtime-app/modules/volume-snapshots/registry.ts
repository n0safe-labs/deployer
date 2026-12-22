/** Feature and scope vocabulary owned by H03 native volume snapshots. */
export const VOLUME_SNAPSHOT_FEATURE = 'storage' as const
export const VOLUME_SNAPSHOT_READ_SCOPE = 'storage.read' as const
export const VOLUME_SNAPSHOT_WRITE_SCOPE = 'storage.write' as const
export const VOLUME_SNAPSHOT_FEATURE_SCOPES = {
    [VOLUME_SNAPSHOT_FEATURE]: [
        VOLUME_SNAPSHOT_READ_SCOPE,
        VOLUME_SNAPSHOT_WRITE_SCOPE,
    ],
} as const

/** Registry additions H03 contributes to the shared runtime protocol. */
export const VOLUME_SNAPSHOT_PROCEDURE_REGISTRY_ADDITIONS = [
    {
        id: 'volumeSnapshots.list',
        method: 'GET',
        path: '/v1/volume-snapshots',
        action: 'volumeSnapshots.list',
        feature: VOLUME_SNAPSHOT_FEATURE,
        scope: VOLUME_SNAPSHOT_READ_SCOPE,
        servedBy: 'runtime',
    },
    {
        id: 'volumeSnapshots.backup',
        method: 'POST',
        path: '/v1/volume-snapshots',
        action: 'volumeSnapshots.backup',
        feature: VOLUME_SNAPSHOT_FEATURE,
        scope: VOLUME_SNAPSHOT_WRITE_SCOPE,
        servedBy: 'runtime',
        mutation: true,
    },
    {
        id: 'volumeSnapshots.restore',
        method: 'POST',
        path: '/v1/volume-snapshots/{operationId}/restore',
        action: 'volumeSnapshots.restore',
        feature: VOLUME_SNAPSHOT_FEATURE,
        scope: VOLUME_SNAPSHOT_WRITE_SCOPE,
        servedBy: 'runtime',
        mutation: true,
    },
    {
        id: 'volumeSnapshots.delete',
        method: 'DELETE',
        path: '/v1/volume-snapshots/{operationId}',
        action: 'volumeSnapshots.delete',
        feature: VOLUME_SNAPSHOT_FEATURE,
        scope: VOLUME_SNAPSHOT_WRITE_SCOPE,
        servedBy: 'runtime',
        mutation: true,
    },
] as const

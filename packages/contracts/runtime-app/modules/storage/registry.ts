/** Feature and scope vocabulary owned by the H03 storage free-space stat. */
export const STORAGE_H03_FEATURE = 'storage' as const
export const STORAGE_H03_FREE_SPACE_SCOPE = 'storage.read' as const
export const STORAGE_H03_FEATURE_SCOPES = {
    [STORAGE_H03_FEATURE]: [STORAGE_H03_FREE_SPACE_SCOPE],
} as const

/** Registry additions H03 contributes to the shared runtime protocol. */
export const STORAGE_H03_PROCEDURE_REGISTRY_ADDITIONS = [
    {
        id: 'storage.freeSpace',
        method: 'GET',
        path: '/v1/storage/free-space',
        action: 'storage.freeSpace',
        feature: STORAGE_H03_FEATURE,
        scope: STORAGE_H03_FREE_SPACE_SCOPE,
        servedBy: 'runtime',
    },
] as const

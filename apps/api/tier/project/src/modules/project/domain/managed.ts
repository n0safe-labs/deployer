/**
 * The "managed by file" markers (`FEAT-087`, `DEC-FEAT-4`).
 *
 * `deployer.yaml` is the source for a project it describes. The lock is stored
 * in JSONB (`projects.metadata.manifest`, `services.metadata.customData.manifest`)
 * so no migration is needed, and every write path reads the SAME predicate —
 * the UI must not be able to talk itself past the lock.
 *
 * The marker on a service is `{ managed: true, manifestHash }`; on a project it
 * is the applied manifest itself (hash + file + resolved config). No sealed
 * copy is needed: the file lives in the repository, the hash is the proof.
 */

export const FILE_MANAGED_PROJECT_REFUSAL =
    'This project is managed by deployer.yaml. Edit the file and run apply; dashboard edits to file-managed projects are refused.'

export const FILE_MANAGED_SERVICE_REFUSAL =
    'This service is managed by deployer.yaml. Edit the file and run apply; dashboard edits to file-managed services are refused.'

export const FILE_MANAGED_REMOVAL_REFUSAL =
    'This resource is managed by deployer.yaml. Removal never deletes: remove it from the file and run apply.'

function asRecord(value: unknown): Record<string, unknown> | null {
    return value && typeof value === 'object' && !Array.isArray(value)
        ? (value as Record<string, unknown>)
        : null
}

/** `projects.metadata.manifest` exists → the project is file-managed. */
export function isFileManagedProjectMetadata(metadata: unknown): boolean {
    const record = asRecord(metadata)
    return record !== null && asRecord(record.manifest) !== null
}

export function readManifestLockFromMetadata(
    metadata: unknown
): Record<string, unknown> | null {
    const record = asRecord(metadata)
    return record ? asRecord(record.manifest) : null
}

/** `services.metadata.customData.manifest.managed === true`. */
export function isFileManagedServiceMetadata(metadata: unknown): boolean {
    const customData = asRecord(asRecord(metadata)?.customData)
    const marker = asRecord(customData?.manifest)
    return marker?.managed === true
}

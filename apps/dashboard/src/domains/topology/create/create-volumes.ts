import { stableVolumeName } from '@deployer/contracts-entities'

import type { PlannedVolume } from '../compose/compose'

/**
 * PROJ-044: a volume row the settings writer stores at `runtime.volumes`.
 *
 * The runtime's settings compiler maps exactly this shape into
 * `builderConfig.volumeMounts` (`{ type, source, target, readOnly }`), which the
 * deployment resolver already turns into runner mounts. Keeping the dashboard on
 * that path means an imported compose volume reaches the plan without a second
 * config field or a parallel API.
 */
export interface CreateVolumeRow {
    kind: 'volume' | 'bind'
    /** Volume name, or a host path for a bind mount. */
    source: string
    /** Container path the mount appears at. */
    target: string
    readOnly: boolean
}

/**
 * The settings rows for a compose-imported service's volumes.
 *
 * A named compose volume keeps its name: every redeploy of the service attaches
 * the same volume. An anonymous volume (`/data`) has no name of its own, so the
 * stable name is derived from the service id and mount path — the same name the
 * runtime resolver derives. A bind mount is deliberately dropped: the import
 * does not carry a host path onto a node, and its mount point is scratch space,
 * not stored data.
 */
export function volumesForCreate(
    volumes: readonly PlannedVolume[],
    serviceId: string
): CreateVolumeRow[] {
    const rows: CreateVolumeRow[] = []
    const seen = new Set<string>()
    for (const volume of volumes) {
        const target = volume.target.trim()
        if (!target.startsWith('/') || seen.has(target)) continue
        // A bind mount names a host path the import does not carry.
        if (!volume.named && volume.source.trim() !== '') continue
        const name = volume.named ? volume.source.trim() : ''
        if (volume.named && name === '') continue
        seen.add(target)
        rows.push({
            kind: 'volume',
            source: name === '' ? stableVolumeName(serviceId, target) : name,
            target,
            readOnly: volume.readOnly,
        })
    }
    return rows
}

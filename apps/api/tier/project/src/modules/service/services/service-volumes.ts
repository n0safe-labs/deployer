/**
 * PROJ-044: the volumes a saved runner config mounts, with a STABLE identity.
 *
 * Docker syntax is `[source:]target[:ro]`. A bind mount (`/host:/ctr`) keeps its
 * host path; a named volume keeps its name; an anonymous volume (`/data`) has no
 * name of its own, so Docker invents one per container — which is exactly the
 * bug that loses data on redeploy. We derive a name from the service id (not the
 * name: renames are common, ids are not) plus a path slug, so every redeploy of
 * the same service attaches the same volume.
 */

export type ServiceVolume = {
    /** Stable identity, accepted by `docker volume` name rules. */
    name: string
    mountPath: string
    /** Bind host path, or null for a Docker volume. */
    source: string | null
    type: 'bind' | 'volume'
    readOnly: boolean
}

/** `deployer_<serviceId8>_<pathSlug>` — stable across redeploys and renames. */
export function stableVolumeName(serviceId: string, mountPath: string): string {
    const id = serviceId.replace(/[^a-zA-Z0-9]/g, '').slice(0, 8) || 'service'
    const slug =
        mountPath
            .replace(/[^a-zA-Z0-9]+/g, '_')
            .replace(/^_+|_+$/g, '')
            .toLowerCase()
            .slice(0, 40) || 'root'
    return `deployer_${id}_${slug}`
}

function isBindSource(source: string): boolean {
    return (
        source.startsWith('/') ||
        source.startsWith('.') ||
        source.startsWith('~')
    )
}

/** Parse one mount spec; an unparseable spec is dropped rather than guessed. */
export function parseVolumeMount(
    spec: string,
    serviceId: string
): ServiceVolume | null {
    const trimmed = spec.trim()
    if (trimmed.length === 0) return null

    const parts = trimmed.split(':')
    if (parts.length > 3) return null

    const readOnly = parts.length > 1 && parts[parts.length - 1] === 'ro'
    const withoutMode = readOnly ? parts.slice(0, -1) : parts

    if (withoutMode.length === 1) {
        const mountPath = withoutMode[0]
        if (!mountPath?.startsWith('/')) return null
        return {
            name: stableVolumeName(serviceId, mountPath),
            mountPath,
            source: null,
            type: 'volume',
            readOnly,
        }
    }

    if (withoutMode.length !== 2) return null
    const [source, mountPath] = withoutMode
    if (!source || !mountPath?.startsWith('/')) return null

    if (isBindSource(source)) {
        return {
            name: source,
            mountPath,
            source,
            type: 'bind',
            readOnly,
        }
    }

    return { name: source, mountPath, source, type: 'volume', readOnly }
}

/** Resolve the saved `volumeMounts` into stable, de-duplicated volumes. */
export function resolveServiceVolumes(
    mounts: readonly string[] | null | undefined,
    serviceId: string
): ServiceVolume[] {
    const byName = new Map<string, ServiceVolume>()
    for (const spec of mounts ?? []) {
        const volume = parseVolumeMount(spec, serviceId)
        if (volume && !byName.has(volume.name)) {
            byName.set(volume.name, volume)
        }
    }
    return [...byName.values()]
}

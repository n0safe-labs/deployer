import z from 'zod/v4'

/**
 * PROJ-044: persistent storage as a first-class config field.
 *
 * Docker syntax is `[source:]target[:ro]`. A bind mount (`/host:/ctr`) keeps its
 * host path; a named volume keeps its name; an ANONYMOUS volume (`/data`) has no
 * name of its own, so Docker invents one per container — which is exactly the
 * bug that loses data on redeploy. `stableVolumeName` derives a name from the
 * service id (not the name: renames are common, ids are not) plus a path slug,
 * so every redeploy of the same service attaches the same volume.
 *
 * The functions below are the ONE resolver both tiers use: the project tier for
 * the delete preview, the runtime for the mounts it applies (DEPLOY-062) and the
 * per-preview names it derives (DEPLOY-125).
 */
export const serviceVolumeTypeSchema = z.enum(['volume', 'bind', 'nfs', 's3'])
export type ServiceVolumeType = z.infer<typeof serviceVolumeTypeSchema>

export const serviceVolumeSchema = z
    .object({
        /** Container path the mount appears at. */
        mountPath: z.string().startsWith('/'),
        type: serviceVolumeTypeSchema.optional(),
        /**
         * Volume name, NFS export or S3 URI. Omitted for an anonymous volume,
         * whose name is derived from the service id and mount path.
         */
        name: z.string().min(1).optional(),
        /** Host path for `bind`; the address for `nfs`/`s3`. */
        source: z.string().min(1).optional(),
        readOnly: z.boolean().optional(),
        /**
         * DEPLOY-125: mount THIS volume in previews instead of a per-preview
         * copy. Off by default: a preview must never write into stable data.
         */
        shareWithPreviews: z.boolean().optional(),
    })
    .strict()
export type ServiceVolume = z.infer<typeof serviceVolumeSchema>

/** A legacy `[source:]target[:ro]` spec, or the typed form. */
export type ServiceVolumeInput = string | ServiceVolume

/** P0-4: the ONE source-allowlist shared by settings validation and runners. */
export const SERVICE_VOLUME_BIND_ALLOWLIST = [
    '/srv',
    '/data',
    '/cache',
] as const

export function serviceVolumeSourceViolation(input: {
    readonly type?: ServiceVolumeType | 'tmpfs'
    readonly source?: string
}): string | null {
    const source = input.source?.trim()
    if (!source) return null
    if (source.includes('\0'))
        return 'volume source must not contain a NUL byte'
    if (source.split(/[\\/]/).includes('..'))
        return 'volume source must not contain ".." traversal'
    const denied = [
        '/var/run/docker.sock',
        '/run/deployer-node',
        '/run/deployer-node-admin',
        '/run/deployer-runtime',
        '/var/lib/deployer/node-agent',
        '/app/data',
        '/proc',
        '/sys',
        '/dev',
    ]
    if (denied.some((root) => source === root || source.startsWith(`${root}/`)))
        return `volume source ${source} is on the platform deny list`
    if (source.startsWith('/')) {
        if (input.type === 'volume') return 'host paths require type: bind'
        return SERVICE_VOLUME_BIND_ALLOWLIST.some(
            (root) => source === root || source.startsWith(`${root}/`)
        )
            ? null
            : `absolute bind source must be under ${SERVICE_VOLUME_BIND_ALLOWLIST.join(', ')}`
    }
    if (!/^[A-Za-z0-9][A-Za-z0-9_.-]*$/.test(source))
        return 'volume source must be a named volume or allowlisted host path'
    return null
}

export type ResolvedServiceVolume = {
    /** Stable identity, accepted by `docker volume` name rules. */
    name: string
    mountPath: string
    /** Bind host path / NFS export / S3 URI, or null for a Docker volume. */
    source: string | null
    type: ServiceVolumeType
    readOnly: boolean
    shareWithPreviews: boolean
}

/** `deployer_<serviceId8>_<pathSlug>` — stable across redeploys and renames. */
export function stableVolumeName(serviceId: string, mountPath: string): string {
    const id = serviceId.replace(/[^a-zA-Z0-9]/g, '').slice(0, 8) || 'service'
    return `deployer_${id}_${slugOf(mountPath, 'root', 40)}`
}

/**
 * DEPLOY-125: a preview writes to its OWN volume. The suffix comes from the
 * preview key (PR number or preview name), so two previews of one service never
 * share data, and the stable name is untouched.
 */
export function previewVolumeName(name: string, previewKey: string): string {
    return `${name}_preview_${slugOf(previewKey, 'preview', 24)}`
}

function slugOf(value: string, fallback: string, max: number): string {
    let out = ''
    let lastUnderscore = false
    for (const ch of value.toLowerCase()) {
        const code = ch.charCodeAt(0)
        const alnum = (code >= 48 && code <= 57) || (code >= 97 && code <= 122)
        if (alnum) {
            out += ch
            lastUnderscore = false
        } else if (out.length > 0 && !lastUnderscore) {
            out += '_'
            lastUnderscore = true
        }
    }
    if (out.endsWith('_')) out = out.slice(0, -1)
    return out.slice(0, max) || fallback
}

function isBindSource(source: string): boolean {
    return (
        source.startsWith('/') ||
        source.startsWith('.') ||
        source.startsWith('~')
    )
}

/** Parse one legacy mount spec; an unparseable spec is dropped, never guessed. */
export function parseVolumeMount(
    spec: string,
    serviceId: string
): ResolvedServiceVolume | null {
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
            shareWithPreviews: false,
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
            shareWithPreviews: false,
        }
    }

    return {
        name: source,
        mountPath,
        source,
        type: 'volume',
        readOnly,
        shareWithPreviews: false,
    }
}

/** Resolve one typed volume; an anonymous volume gets its stable derived name. */
export function resolveServiceVolume(
    volume: ServiceVolume,
    serviceId: string
): ResolvedServiceVolume {
    const type = volume.type ?? 'volume'
    const source = volume.source ?? null
    const name =
        volume.name ??
        (type === 'volume'
            ? stableVolumeName(serviceId, volume.mountPath)
            : (source ?? stableVolumeName(serviceId, volume.mountPath)))
    return {
        name,
        mountPath: volume.mountPath,
        source,
        type,
        readOnly: volume.readOnly ?? false,
        shareWithPreviews: volume.shareWithPreviews ?? false,
    }
}

/**
 * Resolve every configured mount into stable, de-duplicated volumes. First
 * occurrence wins, so the caller orders the list by precedence.
 */
export function resolveServiceVolumes(
    mounts: readonly ServiceVolumeInput[] | null | undefined,
    serviceId: string
): ResolvedServiceVolume[] {
    const byName = new Map<string, ResolvedServiceVolume>()
    for (const mount of mounts ?? []) {
        const volume =
            typeof mount === 'string'
                ? parseVolumeMount(mount, serviceId)
                : resolveServiceVolume(mount, serviceId)
        // First occurrence wins: the legacy spec and a typed entry naming the
        // same volume resolve to the same stable name.
        if (volume && !byName.has(volume.name)) {
            byName.set(volume.name, volume)
        }
    }
    return [...byName.values()]
}

/**
 * The mounts a SAVED service config declares: the typed `volumes` field first,
 * then the legacy `volumeMounts` strings, as one resolved list.
 */
export function resolveSavedServiceVolumes(
    config: unknown,
    serviceId: string
): ResolvedServiceVolume[] {
    if (!config || typeof config !== 'object') return []
    const record = config as Record<string, unknown>
    const legacy = Array.isArray(record.volumeMounts)
        ? record.volumeMounts.filter(
              (mount): mount is string => typeof mount === 'string'
          )
        : []
    const typed = Array.isArray(record.volumes)
        ? record.volumes.flatMap((mount): ServiceVolume[] => {
              const parsed = serviceVolumeSchema.safeParse(mount)
              return parsed.success ? [parsed.data] : []
          })
        : []
    return resolveServiceVolumes([...typed, ...legacy], serviceId)
}

export type VolumeLifecyclePhase = 'deploy' | 'update' | 'teardown'
export type VolumeLifecycleAction = 'create' | 'keep' | 'delete'

export type VolumeLifecycleStep = {
    volume: ResolvedServiceVolume
    action: VolumeLifecycleAction
}

/**
 * PROJ-044 lifecycle: a volume is created on deploy, KEPT on update, and
 * destroyed only by an explicit teardown that asked for it. Bind/NFS/S3 data is
 * host- or provider-owned, so no phase ever deletes it.
 */
export function planVolumeLifecycle(
    volumes: readonly ResolvedServiceVolume[],
    phase: VolumeLifecyclePhase,
    options?: { readonly deleteVolumes?: boolean }
): VolumeLifecycleStep[] {
    return volumes.map((volume): VolumeLifecycleStep => {
        if (volume.type !== 'volume') return { volume, action: 'keep' }
        if (phase === 'deploy') return { volume, action: 'create' }
        if (phase === 'update') return { volume, action: 'keep' }
        return {
            volume,
            action: options?.deleteVolumes === true ? 'delete' : 'keep',
        }
    })
}

export type RejectedPreviewVolume = {
    name: string
    reason: string
}

/**
 * DEPLOY-125: the volumes a preview mounts. Docker volumes are suffixed with
 * the preview key, so a preview writes to its own copy. Anything that cannot be
 * namespaced (a host path, an NFS export, an S3 prefix) is REJECTED rather than
 * silently shared with the stable service, unless the config opted in.
 */
export function resolvePreviewServiceVolumes(
    volumes: readonly ResolvedServiceVolume[],
    previewKey: string
): {
    volumes: ResolvedServiceVolume[]
    rejected: RejectedPreviewVolume[]
} {
    const resolved: ResolvedServiceVolume[] = []
    const rejected: RejectedPreviewVolume[] = []
    for (const volume of volumes) {
        if (volume.type !== 'volume') {
            if (volume.shareWithPreviews) resolved.push(volume)
            else
                rejected.push({
                    name: volume.name,
                    reason: `${volume.type} storage is shared by every environment; set shareWithPreviews to mount it in previews`,
                })
            continue
        }
        resolved.push(
            volume.shareWithPreviews
                ? volume
                : {
                      ...volume,
                      name: previewVolumeName(volume.name, previewKey),
                  }
        )
    }
    return { volumes: resolved, rejected }
}

/**
 * C07 — reference-counted registry blob GC.
 *
 * The engine sweep (`image-garbage-collection.service.ts`) removes Docker tags;
 * a registry keeps the blobs those tags pointed at. This planner decides what a
 * registry sweep may delete without breaking a rollout:
 *
 *   tags         an unreferenced tag older than the retention grace is removed
 *   manifests    a manifest is deleted only when no kept tag names it and no
 *                deployment, artifact, promotion or rollback target needs it
 *   blobs        a blob is deleted only when NO kept manifest references it —
 *                the reference count is over manifests, not tags, so two tags
 *                sharing a layer keep that layer alive
 *
 * Pure: the HTTP client supplies descriptors, this decides, and the service
 * performs the deletes. A null `createdAt` means the age is unknown, which is
 * always kept (deleting on an unknown age is how a rollback loses its image).
 */
export type RegistryBlobDescriptor = {
    readonly digest: string
    readonly sizeBytes: number
}

export type RegistryManifestDescriptor = {
    /** Repository name as the registry reports it (`deployer/<serviceId>`). */
    readonly repository: string
    /** `sha256:…` manifest digest. */
    readonly digest: string
    readonly tags: readonly string[]
    /** When the image was built; null when the registry/config did not say. */
    readonly createdAt: string | null
    readonly sizeBytes: number
    readonly blobs: readonly RegistryBlobDescriptor[]
}

export type RegistryGcReferences = {
    /** Image references still needed, e.g. `127.0.0.1:5000/deployer/x:tag` or a digest ref. */
    readonly imageReferences: ReadonlySet<string>
    /** Manifest digests named directly (promotion/rollback records may carry one). */
    readonly manifestDigests: ReadonlySet<string>
}

export type RegistryGcOptions = {
    readonly now: number
    /** Delete only images older than this; 0 disables the grace. */
    readonly retentionGraceMs: number
}

export type RegistryGcPlan = {
    /** Full `<repository>:<tag>` references to untag. */
    readonly deleteTags: string[]
    /** `<repository>@<digest>` manifests to delete. */
    readonly deleteManifests: string[]
    /** `<repository>@<digest>` blobs no kept manifest references. */
    readonly deleteBlobs: string[]
    readonly keptManifests: number
    /** Sum of the sizes of blobs this plan actually deletes. */
    readonly reclaimedBytes: number
    /** Old enough to collect but kept because a reference names it. */
    readonly protectedManifests: number
    /** Unreferenced but younger than the grace (or no age); kept. */
    readonly graceManifests: number
}

/** Strip scheme/trailing slash and lower-case the repository part of a reference. */
export function normalizeImageReference(reference: string): string {
    return reference
        .trim()
        .replace(/^https?:\/\//i, '')
        .replace(/\/+$/, '')
        .toLowerCase()
}

/** `repository:tag` for a tag, lower-cased like a registry reference. */
export function tagReference(repository: string, tag: string): string {
    return normalizeImageReference(`${repository}:${tag}`)
}

/** `repository@sha256:…`, lower-cased. */
export function digestReference(repository: string, digest: string): string {
    return normalizeImageReference(`${repository}@${digest}`)
}

function isOldEnough(
    createdAt: string | null,
    options: RegistryGcOptions
): boolean {
    if (options.retentionGraceMs <= 0) return true
    if (createdAt === null) return false
    const created = Date.parse(createdAt)
    if (Number.isNaN(created)) return false
    return options.now - created >= options.retentionGraceMs
}

function referencesManifest(
    manifest: RegistryManifestDescriptor,
    references: RegistryGcReferences
): boolean {
    if (references.manifestDigests.has(manifest.digest)) return true
    for (const tag of manifest.tags) {
        const tagRef = tagReference(manifest.repository, tag)
        for (const reference of references.imageReferences) {
            // A deployment stores the daemon-visible reference with a host
            // (`127.0.0.1:5000/deployer/svc:tag`), while the registry catalogue
            // names only the repository (`deployer/svc`). Match either the exact
            // name or the repository suffix.
            if (reference === tagRef || reference.endsWith(`/${tagRef}`)) {
                return true
            }
        }
    }
    // A digest-pinned reference may be recorded without a repository (the
    // deployment row stores the image it built) or with one.
    return references.imageReferences.has(manifest.digest)
}

/**
 * The sweep. Every manifest is kept when a reference names it; otherwise it is
 * collected only after the grace. Blob deletion is then reference-counted over
 * the KEPT manifests, so a layer shared with a protected image survives.
 */
export function planRegistryBlobGc(input: {
    readonly manifests: readonly RegistryManifestDescriptor[]
    readonly references: RegistryGcReferences
    readonly options: RegistryGcOptions
}): RegistryGcPlan {
    const deleteTags: string[] = []
    const deleteManifests: string[] = []
    const keptBlobDigests = new Set<string>()
    let keptManifests = 0
    let protectedManifests = 0
    let graceManifests = 0

    for (const manifest of input.manifests) {
        const referenced = referencesManifest(manifest, input.references)
        if (referenced) {
            protectedManifests += 1
        }
        if (referenced || !isOldEnough(manifest.createdAt, input.options)) {
            if (!referenced) graceManifests += 1
            keptManifests += 1
            for (const blob of manifest.blobs) {
                keptBlobDigests.add(blob.digest)
            }
            continue
        }

        deleteManifests.push(
            digestReference(manifest.repository, manifest.digest)
        )
        for (const tag of manifest.tags) {
            deleteTags.push(tagReference(manifest.repository, tag))
        }
    }

    const deleteBlobs: string[] = []
    const deletedBlobDigests = new Set<string>()
    const deletableManifests = new Set(deleteManifests)
    let reclaimedBytes = 0
    for (const manifest of input.manifests) {
        if (
            !deletableManifests.has(
                digestReference(manifest.repository, manifest.digest)
            )
        ) {
            continue
        }
        for (const blob of manifest.blobs) {
            if (
                keptBlobDigests.has(blob.digest) ||
                deletedBlobDigests.has(blob.digest)
            ) {
                continue
            }
            deletedBlobDigests.add(blob.digest)
            deleteBlobs.push(digestReference(manifest.repository, blob.digest))
            reclaimedBytes += Math.max(0, blob.sizeBytes)
        }
    }

    return {
        deleteTags: [...new Set(deleteTags)],
        deleteManifests,
        deleteBlobs,
        keptManifests,
        reclaimedBytes,
        protectedManifests,
        graceManifests,
    }
}

/**
 * DEPLOY-052 — which local images a service may lose, as a pure decision the
 * sweep only executes.
 *
 * The keep-set has three parts:
 * - the image of every NON-TERMINAL deployment: a worker may still start it;
 * - the image of every deployment a rollback row still points at (an operator
 *   chose it, so it outlives the success window);
 * - the newest `limit` DISTINCT images of successful deployments — the rollback
 *   depth the service asked for (default 5).
 *
 * Everything else is prunable. A failed or cancelled attempt is not a rollback
 * target, so it ages out at the next sweep unless a kept deployment shares its
 * image. The limit is a threshold over images, not rows: fifty deploys with the
 * default policy leave five images behind.
 */

export const DEFAULT_IMAGES_TO_KEEP = 5

export type ImageGcConfig = {
    /** Local images to keep per service. Default 5. */
    maxImages?: number
    /** `false` disables image GC for the service, same switch as row retention. */
    autoCleanup?: boolean
}

export type ImageGcCandidate = {
    id: string
    status: string
    createdAt: Date
    containerImage: string | null
    /** Digest-pinned reference the release manifest's artifact recorded (DEPLOY-005). */
    artifactImage?: string | null
}

/**
 * One image to remove. `image` is its identity; `references` is what the engine
 * must forget (the mutable tag AND the digest-pinned reference, when recorded —
 * untagging alone leaves the layers addressable by digest and frees nothing).
 */
export type ImagePruneTarget = {
    image: string
    references: string[]
    /** Every deployment row whose manifest recorded this image. */
    deploymentIds: string[]
}

export type ImageGcPlan = {
    keep: string[]
    prune: ImagePruneTarget[]
}

const TERMINAL = new Set(['success', 'failed', 'cancelled'])

/** Images kept by the policy; 0 only when the service opted out (`autoCleanup: false`). */
export function imageRetentionLimit(
    config: ImageGcConfig | null | undefined
): number {
    if (config?.autoCleanup === false) return 0
    const configured = config?.maxImages ?? DEFAULT_IMAGES_TO_KEEP
    if (!Number.isFinite(configured)) return 0
    return Math.max(0, Math.floor(configured))
}

/**
 * The keep-set and the prune-set for one service. `candidates` must be
 * newest-first. A limit of 0 means "GC off": nothing is pruned.
 */
export function computeImageGcPlan(input: {
    candidates: readonly ImageGcCandidate[]
    rollbackTargetIds?: readonly string[]
    /**
     * Engine tags of the service that NO deployment row references — row
     * retention deleted their rows. They have no rollback value (nothing points
     * at them), so they are prunable whatever the window says.
     */
    unreferencedImages?: readonly string[]
    limit: number
}): ImageGcPlan {
    const imagesInOrder = input.candidates.flatMap((candidate) => {
        const tag = candidate.containerImage?.trim() ?? null
        const digest = candidate.artifactImage?.trim() ?? null
        const identity = digest ?? tag
        if (!identity) return []
        const references = [
            ...new Set(
                [tag, digest].filter(
                    (reference): reference is string => reference !== null
                )
            ),
        ]
        return [{ candidate, identity, references }]
    })

    if (input.limit <= 0) {
        return {
            keep: [...new Set(imagesInOrder.map((entry) => entry.identity))],
            prune: [],
        }
    }

    const pins = new Set(input.rollbackTargetIds ?? [])
    const kept = new Set<string>()
    // Every reference of a kept row, not just its identity: another row may share
    // the tag (a redeploy re-tagged the same image) and pruning it would untag an
    // image a kept manifest still points at.
    const keptReferences = new Set<string>()
    const keepRow = (identity: string, references: readonly string[]) => {
        kept.add(identity)
        for (const reference of references) keptReferences.add(reference)
    }

    // Pinned first: in-flight work and deployments an operator rolled back to.
    for (const { candidate, identity, references } of imagesInOrder) {
        if (!TERMINAL.has(candidate.status) || pins.has(candidate.id)) {
            keepRow(identity, references)
        }
    }

    // Then the rollback window: newest successes, counted by distinct image.
    let window = 0
    for (const { candidate, identity, references } of imagesInOrder) {
        if (candidate.status !== 'success' || kept.has(identity)) continue
        if (window >= input.limit) break
        // A kept row may already pin the same image under its other reference.
        if (references.some((reference) => keptReferences.has(reference))) {
            continue
        }
        keepRow(identity, references)
        window += 1
    }

    const prunable = new Map<
        string,
        { references: Set<string>; deploymentIds: string[] }
    >()
    for (const { candidate, identity, references } of imagesInOrder) {
        if (references.some((reference) => keptReferences.has(reference))) {
            continue
        }
        const entry = prunable.get(identity) ?? {
            references: new Set<string>(),
            deploymentIds: [],
        }
        for (const reference of references) entry.references.add(reference)
        entry.deploymentIds.push(candidate.id)
        prunable.set(identity, entry)
    }

    // Engine tags with no row left: nothing can roll back to them.
    for (const image of input.unreferencedImages ?? []) {
        if (keptReferences.has(image) || prunable.has(image)) continue
        prunable.set(image, {
            references: new Set([image]),
            deploymentIds: [],
        })
    }

    return {
        keep: [...kept],
        prune: [...prunable].map(([image, entry]) => ({
            image,
            references: [...entry.references],
            deploymentIds: entry.deploymentIds,
        })),
    }
}

/** The digest-pinned image the release manifest's artifact recorded, if any. */
export function manifestArtifactImage(
    releaseManifest: Record<string, unknown> | null | undefined
): string | null {
    const artifact = releaseManifest?.artifact
    if (typeof artifact !== 'object' || artifact === null) return null
    const image = (artifact as Record<string, unknown>).image
    return typeof image === 'string' && image.trim().length > 0
        ? image.trim()
        : null
}

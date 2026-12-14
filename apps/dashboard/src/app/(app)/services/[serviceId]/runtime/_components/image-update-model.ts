import type {
    ServiceRuntimeImageUpdate,
    ServiceRuntimeImageUpdateSource,
    ServiceRuntimeImageUpdateVerdict,
} from '@deployer/bff-contracts'

/**
 * E10 — the runtime page's image comparison and node-maintenance preview
 * wording. Pure conversions only: the verdict words are exactly what the
 * runtime proved, and the unused-image preview refuses rather than inventing
 * a byte total the engine did not report.
 */

export function imageUpdateVerdictWord(
    verdict: ServiceRuntimeImageUpdateVerdict
): string {
    switch (verdict) {
        case 'update_available':
            return 'Update available'
        case 'current':
            return 'Same digest'
        case 'unknown':
            return 'Unknown'
    }
}

export function imageUpdateSourceWord(
    source: ServiceRuntimeImageUpdateSource
): string {
    switch (source) {
        case 'registry':
            return 'registry manifest'
        case 'pinned_reference':
            return 'pinned digest'
        case 'none':
            return 'none'
    }
}

export type ImageUpdateVerdictTone = 'live' | 'motion' | 'idle'

export function imageUpdateVerdictTone(
    verdict: ServiceRuntimeImageUpdateVerdict
): ImageUpdateVerdictTone {
    switch (verdict) {
        case 'update_available':
            return 'motion'
        case 'current':
            return 'live'
        case 'unknown':
            return 'idle'
    }
}

/** The comparison as the screen renders it; digests are shown only when present. */
export function imageUpdateLines(update: ServiceRuntimeImageUpdate): {
    verdictWord: string
    sourceWord: string
    reason: string | null
} {
    return {
        verdictWord: imageUpdateVerdictWord(update.verdict),
        sourceWord: imageUpdateSourceWord(update.source),
        reason: update.reason,
    }
}

// ─── Remove unused images (this node) ───────────────────────────────────────

export interface EngineImageLike {
    readonly tag: string | null
    readonly sizeBytes: number | null
}

export type UnusedImagePreview =
    | { kind: 'ready'; count: number; totalBytes: number }
    | { kind: 'refused'; count: number; reason: string }

/**
 * The dangling-image candidates the engine listed: untagged images only, the
 * same set `pruneImages(false)` removes. The preview is refused when any
 * candidate has no reported size — a total built from a guessed zero would
 * promise a saving nobody measured, so nothing is offered for removal.
 */
export function unusedImagePreview(
    images: readonly EngineImageLike[]
): UnusedImagePreview {
    const candidates = images.filter(
        (image) => image.tag === null || image.tag === ''
    )
    if (candidates.some((image) => image.sizeBytes === null)) {
        return {
            kind: 'refused',
            count: candidates.length,
            reason: 'The engine did not report a size for every unused image, so no preview total can be promised and nothing will be removed.',
        }
    }
    return {
        kind: 'ready',
        count: candidates.length,
        totalBytes: candidates.reduce(
            (total, image) => total + (image.sizeBytes ?? 0),
            0
        ),
    }
}

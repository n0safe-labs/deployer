'use client'

import { ConfirmDestructive } from '@/components/forms/confirm-destructive'
import { formatBytes, formatNumber } from '@/lib/format'

import { PRUNE_TYPED_ABOVE, type PrunePreview } from '../models'

/**
 * Prune is the one destructive act on this page and it is irreversible.
 *
 * What it removes is the engine's own dangling set, so the preview is a real
 * read: the contract's untagged filter and its `meta.total` (AUDIT D6 — the
 * page's own page must not be the count). The bytes are an upper bound on what
 * the engine will free, because shared layers and images a container still
 * references are not reclaimed; the success toast reports the server's
 * `reclaimedBytes` instead.
 *
 * No build cache, no unused volumes: neither has a read (`diskUsage`) or a
 * write (`volumes.prune`) contract yet, so this dialog claims only the bucket
 * it can prove.
 */
export function PruneImagesDialog({
    open,
    onOpenChange,
    nodeName,
    preview,
    reading,
    previewError,
    pending,
    error,
    onConfirm,
}: {
    open: boolean
    onOpenChange: (open: boolean) => void
    /** The engine's host, so "this engine" is never the fleet. */
    nodeName: string
    /** The server's untagged count and the sizes it reported, or null before the read lands. */
    preview: PrunePreview | null
    /** The preview read is in flight; confirm stays disabled until it answers. */
    reading: boolean
    /** The preview read failed: pruning blind is not offered. */
    previewError: string | null
    pending: boolean
    error: string | null
    onConfirm: () => Promise<void>
}) {
    const gate =
        preview !== null && preview.count > PRUNE_TYPED_ABOVE
            ? { level: 'typed' as const, typedValue: String(preview.count) }
            : { level: 'consequence' as const }

    const blockedReason =
        previewError !== null
            ? `The engine's untagged set could not be read (${previewError}), so this prune has no preview.`
            : reading || preview === null
              ? "Reading the engine's untagged set…"
              : preview.count === 0
                ? 'The engine reports no untagged images. Nothing to prune.'
                : null

    return (
        <ConfirmDestructive
            open={open}
            onOpenChange={onOpenChange}
            {...gate}
            title="Prune dangling images"
            objectName={nodeName}
            confirmLabel={
                preview === null || preview.count === 0
                    ? 'Prune images'
                    : `Prune ${formatNumber(preview.count)} ${preview.count === 1 ? 'image' : 'images'}`
            }
            pendingLabel="Pruning…"
            pending={pending}
            error={error}
            blockedReason={blockedReason}
            consequence={
                preview === null
                    ? 'This engine removes every untagged image that no container references. Tagged and running images are kept.'
                    : pruneConsequence(preview)
            }
            onConfirm={onConfirm}
        />
    )
}

/**
 * "Up to {bytes} across {count} untagged images …" — every figure comes from
 * the read, and a partial page or a missing size says so instead of posing as
 * the whole set.
 */
function pruneConsequence(preview: PrunePreview) {
    const partial = preview.loaded < preview.count
    const images = `${formatNumber(preview.count)} untagged ${
        preview.count === 1 ? 'image' : 'images'
    }`
    return (
        <>
            Up to <span className="tabular-nums">{formatBytes(preview.bytes)}</span>{' '}
            across {images}
            {partial
                ? ` (the first ${formatNumber(preview.loaded)} carry a reported size)`
                : ''}
            {preview.unknownSizes > 0
                ? `, ${formatNumber(preview.unknownSizes)} without a reported size`
                : ''}
            . This engine removes every untagged image no container references;
            tagged and running images stay, and the engine reports the bytes it
            actually reclaims.
        </>
    )
}

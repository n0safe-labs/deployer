'use client'

import { ConfirmDestructive } from '@/components/forms/confirm-destructive'

/**
 * Prune is the one destructive act on this page and it is irreversible.
 *
 * The page cannot count what it will remove: `images/list.ts` returns one
 * window of tags and the prune runs on the engine's own dangling set, not on
 * that window (AUDIT D6). So the confirm names the engine and the node instead
 * of printing a count, and the success toast reports the server's
 * `reclaimedBytes` — never an estimate.
 */
export function PruneImagesDialog({
    open,
    onOpenChange,
    nodeName,
    pending,
    error,
    onConfirm,
}: {
    open: boolean
    onOpenChange: (open: boolean) => void
    /** The engine's host, so "this engine" is never the fleet. */
    nodeName: string
    pending: boolean
    error: string | null
    onConfirm: () => Promise<void>
}) {
    return (
        <ConfirmDestructive
            open={open}
            onOpenChange={onOpenChange}
            level="consequence"
            title="Prune dangling images"
            objectName={nodeName}
            confirmLabel="Prune images"
            pendingLabel="Pruning…"
            pending={pending}
            error={error}
            consequence="This engine removes every untagged image that no container references. Tagged and running images are kept; the engine reports the bytes it actually reclaims."
            onConfirm={onConfirm}
        />
    )
}

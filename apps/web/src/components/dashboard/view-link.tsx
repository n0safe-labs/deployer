'use client'

import { useSyncExternalStore } from 'react'

/**
 * "Copy view" (`wave-3/39`, feature 6) — one clipboard write, one URL.
 *
 * The URL is already the view: filters, sort, page, pane. Copying
 * `window.location.href` therefore copies exactly what the sender is looking
 * at, including the pane pair, with no second serialiser to drift. Success is
 * stated only after the clipboard resolves, and the confirmation is a plain
 * pill (the app's one live region is `PageAnnouncer`).
 */
const VISIBLE_MS = 2_400

let copiedAt = 0
let timer: ReturnType<typeof setTimeout> | null = null
const listeners = new Set<() => void>()

function emit(): void {
    for (const listener of listeners) listener()
}

function subscribe(listener: () => void): () => void {
    listeners.add(listener)
    return () => {
        listeners.delete(listener)
    }
}

function snapshot(): number {
    return copiedAt
}

/** Copy the current view; resolves false when the browser refuses. */
export async function copyViewLink(): Promise<boolean> {
    try {
        await navigator.clipboard.writeText(window.location.href)
    } catch {
        return false
    }
    copiedAt = Date.now()
    emit()
    if (timer !== null) clearTimeout(timer)
    timer = setTimeout(() => {
        timer = null
        copiedAt = 0
        emit()
    }, VISIBLE_MS)
    return true
}

/** True for the short window after a successful copy. */
export function useCopiedView(): boolean {
    return useSyncExternalStore(subscribe, snapshot, () => 0) > 0
}

/** Sighted confirmation; not a live region, because the shell owns the only one. */
export function CopyViewStatus() {
    const copied = useCopiedView()
    if (!copied) return null
    return (
        <div
            aria-hidden
            className="bg-foreground text-background fixed bottom-4 left-1/2 z-20 -translate-x-1/2 rounded-full px-3 py-1.5 text-xs font-medium shadow-sm"
        >
            View link copied
        </div>
    )
}

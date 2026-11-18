'use client'

/**
 * A sheet's dirty close path.
 *
 * `FormSheet` hands Esc/overlay/X to the caller when the draft changed; this is
 * the same native prompt `useDirtyGuard` raises before a reload, so one stray
 * Escape cannot drop a half-typed form.
 */
export function confirmDiscardThenClose(onClose: () => void) {
    if (window.confirm('Discard this form? Your changes are not saved.')) {
        onClose()
    }
}

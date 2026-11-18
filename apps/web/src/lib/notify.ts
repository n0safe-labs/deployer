import { toast } from 'sonner'

/**
 * One toast budget (33 §3, `notify` primitive).
 *
 * ── WHY A MODULE AND NOT 262 CALL SITES ─────────────────────────────────────
 * `toast.success(...)` has no identity, so identical failures stack, a decision
 * disappears after four seconds, and nothing can be dismissed programmatically.
 * Every call here carries an `id`, so a repeat inside {@link DEDUPE_MS} updates
 * one toast instead of adding a second, and a failure stays until dismissed.
 *
 * ── BUDGET ──────────────────────────────────────────────────────────────────
 * At most {@link MAX_VISIBLE} toasts on screen: admitting a fourth dismisses the
 * oldest. Never call `notify` from a poll, a refetch or an inline validation
 * error — a mutation is the only cause.
 */

/** A repeat of the same subject inside this window is one toast, not two. */
export const DEDUPE_MS = 2_000
/** The most toasts the corner may hold at once. */
export const MAX_VISIBLE = 3

/** The one undo shape: a label and the write that reverses the mutation. */
export interface NotifyUndo {
    readonly label: string
    readonly run: () => void
}

const lastShownAt = new Map<string, number>()
const visible: string[] = []

/** True when this subject may speak now; records the attempt either way. */
function claim(id: string, now: number): boolean {
    const previous = lastShownAt.get(id)
    if (previous !== undefined && now - previous < DEDUPE_MS) return false
    lastShownAt.set(id, now)
    for (const [key, at] of lastShownAt) {
        if (now - at >= DEDUPE_MS) lastShownAt.delete(key)
    }
    return true
}

/** Track one shown toast and enforce the visible budget. */
function admit(id: string): void {
    const index = visible.indexOf(id)
    if (index !== -1) visible.splice(index, 1)
    visible.push(id)
    while (visible.length > MAX_VISIBLE) {
        const oldest = visible.shift()
        if (oldest !== undefined) toast.dismiss(oldest)
    }
}

/**
 * A mutation succeeded. `subject` is the toast id: the same subject inside
 * {@link DEDUPE_MS} updates one toast. Pass `undo` for a destructive write that
 * can be reversed; the toast then offers one action and the caller renders the
 * durable trace itself.
 */
function done(subject: string, text?: string, undo?: NotifyUndo): void {
    if (!claim(subject, Date.now())) return
    admit(subject)
    toast.success(subject, {
        id: subject,
        description: text,
        duration: 4_000,
        ...(undo === undefined
            ? {}
            : {
                  action: {
                      label: undo.label,
                      onClick: undo.run,
                  },
              }),
    })
}

/**
 * A mutation failed. The toast persists until dismissed: an error the operator
 * never saw is the same as no error at all.
 */
function failed(subject: string, text?: string): void {
    if (!claim(subject, Date.now())) return
    admit(subject)
    toast.error(subject, {
        id: subject,
        description: text,
        duration: Number.POSITIVE_INFINITY,
        closeButton: true,
    })
}

/** Dismiss one toast by its subject, or every toast when no id is given. */
function dismiss(id?: string): void {
    if (id === undefined) {
        visible.length = 0
        toast.dismiss()
        return
    }
    const index = visible.indexOf(id)
    if (index !== -1) visible.splice(index, 1)
    toast.dismiss(id)
}

export const notify = { done, failed, dismiss }

/** Test seam: forget the dedupe/dismiss state between cases. */
export function resetNotifyState(): void {
    lastShownAt.clear()
    visible.length = 0
}

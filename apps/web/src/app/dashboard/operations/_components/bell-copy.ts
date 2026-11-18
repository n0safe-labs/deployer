/** What the bell claims, derived once so the header has one wording. */
export interface BellCopy {
    /** Rendered count; `null` renders no number at all. */
    count: number | null
    /** The visible label beside the count. */
    label: string
    ariaLabel: string
    title: string
}

/**
 * The bell's copy (`33 §2.2`, acceptance 5).
 *
 * ── WHY NO PLACEHOLDER ZERO ────────────────────────────────────────────────
 * A `0` before the payload exists is a fabricated claim about an unread queue,
 * so an absent payload renders no number. A FAILED read is not "0 items" either:
 * it says the inbox is unavailable, because a silent bell on a broken read is
 * the calmest possible lie.
 */
export function bellCopy(state: {
    count: number | undefined
    isError: boolean
}): BellCopy {
    if (state.count === undefined) {
        return {
            count: null,
            label: state.isError ? 'Inbox unavailable' : 'Inbox',
            ariaLabel: state.isError
                ? 'The operations inbox could not be read. Open the operations inbox'
                : 'Open the operations inbox',
            title: state.isError
                ? 'The attention queue could not be read'
                : 'Open the operations inbox',
        }
    }
    return {
        count: state.count,
        label: state.count === 1 ? 'needs you' : 'need you',
        ariaLabel: `${String(state.count)} ${state.count === 1 ? 'item needs' : 'items need'} you. Open the operations inbox`,
        title: 'Open the operations inbox',
    }
}

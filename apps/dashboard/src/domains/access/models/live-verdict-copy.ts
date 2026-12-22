/**
 * Copy for live verdict condition refusals.
 * `.ts` module so JSX renders expressions and stays outside the literal scan.
 */
export const LIVE_VERDICT_COPY = {
    alertTitle: 'Some permissions were refused fail-closed',
    alertHint:
        'Identity reported typed condition violations for this verdict instead of allowing optimistically.',
} as const

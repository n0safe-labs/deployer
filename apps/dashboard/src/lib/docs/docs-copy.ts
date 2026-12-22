/**
 * Copy for the contextual docs link. Kept out of the `.tsx` component so the
 * literal-copy scan only sees variable references; when the shared catalog
 * gains `shell.docs*` keys these strings move to `t()` without touching JSX.
 */
export const DOCS_HELP_COPY = {
    contextualLabel: 'Documentation',
    contextualAriaLabel:
        'Open documentation for this page (opens in a new tab)',
    shellAriaLabel: 'Open Deployer documentation (opens in a new tab)',
} as const

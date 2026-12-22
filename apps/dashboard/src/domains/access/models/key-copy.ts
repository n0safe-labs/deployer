/**
 * Copy for API-key IP allowlist controls and rotation overrides.
 * `.ts` module so JSX renders expressions and stays outside the literal scan.
 */
export const KEY_COPY = {
    allowlistLabel: 'IP allowlist (CIDRs)',
    allowlistHint:
        'Optional source IP addresses or CIDRs, separated by commas, spaces or new lines. Leave empty for no IP restriction.',
    allowlistPlaceholder: '203.0.113.7, 198.51.100.0/24',
    allowlistDetailLabel: 'IP allowlist',
    allowlistNone: 'No IP restriction',
    rotateTitle: (name: string) => `Rotate the API key ${name}?`,
    rotateDescription:
        'A replacement key is created and shown once. The old key keeps working during the overlap so a pipeline can be updated.',
    rotateAllowlistHint:
        'Prefilled from this key. Edit or clear it to change the replacement; the old key keeps its own allowlist until the overlap ends.',
    rotateOverlapNote:
        'The old key keeps working for 24 hours so a pipeline can be updated; after that it stops.',
    rotateSubmit: 'Rotate API key',
} as const

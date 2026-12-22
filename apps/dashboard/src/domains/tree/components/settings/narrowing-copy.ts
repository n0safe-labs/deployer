/**
 * Visible copy for the narrowing and violation UI. Kept in one local module so the components
 * carry no JSX string literals and the i18n catalogs stay untouched until their batch migration.
 */

export const narrowingCopy = {
    ladderNoAllowed: 'Nothing allowed',
    trigger: 'Limit choices',
    triggerActive: 'Limit choices set',
    triggerAria: (label: string) => `Limit the choices for ${label}`,
    title: (label: string) => `Limit choices: ${label}`,
    description:
        'Everything below this group can only use the choices that stay allowed.',
    unavailableLegend:
        'Choices a group above excludes are unavailable here and say which group limits them.',
    rangeMin: 'Lowest allowed',
    rangeMax: 'Highest allowed',
    rangeHint:
        'Leave a bound blank when that side stays open. Use minutes for duration limits.',
    save: 'Save limit',
    clear: 'Remove limit',
    cancel: 'Cancel',
    close: 'Close',
    noLimit: 'No limit is set here.',
    ownLimit: 'This group limits choices here.',
    inheritedLimit: (name: string) => `Choices are limited above by ${name}.`,
    limitRangePrefix: 'Range: ',
    limitValuesPrefix: 'Allowed: ',
    limitErrorFallback: 'This limit cannot be saved here.',
    limitSavedLabel: (label: string) => `Limit the choices for ${label}`,
    limitClearedLabel: (label: string) => `Remove the limit on ${label}`,
    emptyValues: 'Keep at least one choice.',
    noBounds: 'Set at least the lowest or the highest allowed value.',
    badNumber: 'Use numbers for the range.',
    ladderNarrows: 'Narrows choices',
    ladderNarrowed: (text: string) => `Narrows choices to ${text}`,
    ladderAllowed: (text: string) => `Allowed here: ${text}`,
    ladderLimitedBy: (names: string) => `Limited by ${names}`,
    ladderAllowedLine: (text: string, names: string) =>
        `Allowed here: ${text} · Limited by ${names}`,
    ladderSkipped: 'Skipped: excluded by an allow',
    ladderViolation: 'Outside an allow policy',
} as const

export const violationsCopy = {
    panelTitle: 'Allow policy violations',
    panelHeading: (count: string) => `Allow policy violations · ${count}`,
    line: (code: string, key: string) => `${code} · ${key}`,
    policyLine: (policy: string) => `Policy group: ${policy}`,
    panelDescription:
        'A stored value falls outside the choices an allow above permits.',
    blocked: 'Deploys are blocked while a violation remains.',
    noSilentFix:
        'Existing values are not changed automatically; change the value or the allow that excludes it.',
    itemIntro: (holder: string, policy: string) =>
        `${holder} holds a value that ${policy} does not allow.`,
    rowLabel: 'Allow policy violation',
    rowText: (message: string) => `Allow policy violation: ${message}`,
    announce: (message: string) => `Allow policy violation. ${message}`,
    code: 'not_allowed',
    overviewTitle: 'Violations blocking deploys',
    count: (count: number) =>
        count === 1 ? '1 violation' : `${String(count)} violations`,
} as const

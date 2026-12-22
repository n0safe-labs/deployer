/** Visible copy for the server-backed group-settings panel (kept out of JSX literals). */
export const groupSettingsCopy = {
    violationsTitle: 'Allow policy violations',
    violationsDescription:
        'Stored values outside an allow on this group or its lineage. Every violation blocks deploys.',
    violationsEmpty: 'No value violates an allow policy on this ladder.',
    violationsLoading: 'Reading violations…',
    violationsError: 'The violations could not be read.',
    violationsNoDeploy:
        'Deploys do not run while a violation remains. Stored values are never changed automatically; change the value or the allow that excludes it.',
    violationLine: (code: string, key: string) => `${code} · ${key}`,
    violationPolicy: (policy: string) => `Policy group: ${policy}`,
    allowsAtLevel: 'Narrows choices',
    allowBadge: (key: string, text: string) =>
        `Narrows choices · ${key}: ${text}`,
    allowNone: 'No limit',
    allowValues: (values: string[]) => `Only: ${values.join(', ')}`,
    allowRange: (min: string | null, max: string | null) =>
        min !== null && max !== null
            ? `Between ${min} and ${max}`
            : min !== null
              ? `${min} or more`
              : max !== null
                ? `${max} or less`
                : 'No bound',
    actionNarrowed: 'narrows choices',
    actionSet: 'sets',
    actionEnforced: 'locks',
    actionSkipLocked: 'skipped: locked above',
    actionSkipExcluded: 'skipped: excluded by an allow',
    actionUnset: 'nothing set',
    explainStepLine: (name: string, action: string, detail: string | null) =>
        detail === null
            ? `${name} — ${action}`
            : `${name} — ${action}: ${detail}`,
    explainEffectiveAllow: (text: string) => `Allowed here: ${text}`,
    explainKeyViolations: (count: number) =>
        count === 1
            ? '1 violation concerns this key.'
            : `${String(count)} violations concern this key.`,
} as const

import type { UsageReportKind, UsageRange } from '@deployer/bff-contracts'

/** The windows the screen offers. Identity accepts the same three literals. */
export const RANGES: readonly { value: UsageRange; label: string }[] = [
    { value: '7d', label: '7 days' },
    { value: '30d', label: '30 days' },
    { value: '90d', label: '90 days' },
]

export const REPORT_KINDS: readonly {
    value: UsageReportKind
    label: string
    hint: string
}[] = [
    {
        value: 'usage',
        label: 'Resource usage',
        hint: 'The host resource reading, rolled up for the period.',
    },
    {
        value: 'deployments',
        label: 'Deployments',
        hint: 'Every deployment with its outcome and duration.',
    },
    {
        value: 'audit',
        label: 'Access audit',
        hint: 'Who signed in, who changed what.',
    },
]

export const KIND_LABEL: Record<UsageReportKind, string> = {
    usage: 'Resource usage',
    deployments: 'Deployments',
    audit: 'Access audit',
    incident: 'Incident report',
    slo: 'SLO report',
}

export const CADENCE_LABEL = {
    daily: 'Every day',
    weekly: 'Every Monday',
    monthly: 'First of the month',
} as const

export function rangeLabel(range: UsageRange): string {
    return RANGES.find((entry) => entry.value === range)?.label ?? range
}

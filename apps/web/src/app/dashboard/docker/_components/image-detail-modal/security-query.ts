import { z } from 'zod'

import { listQuerySchema } from '@/lib/query'

import type { VulnerabilitySort } from './scan-model'

/** The results pane's sort values, in the grammar's `<key>`/`<key>.desc` form. */
export const SECURITY_SORT_VALUES = [
    'severity.desc',
    'severity',
    'package',
    'package.desc',
] as const
export type SecuritySortValue = (typeof SECURITY_SORT_VALUES)[number]

const SORT_FROM_URL: Record<SecuritySortValue, VulnerabilitySort> = {
    'severity.desc': 'severity-desc',
    severity: 'severity-asc',
    package: 'package-asc',
    'package.desc': 'package-desc',
}

/** URL sort → the model's orientation; an unknown value falls back to worst-first. */
export function vulnerabilitySort(value: string): VulnerabilitySort {
    return Object.hasOwn(SORT_FROM_URL, value)
        ? SORT_FROM_URL[value as SecuritySortValue]
        : 'severity-desc'
}

const SORT_TO_URL: Record<VulnerabilitySort, SecuritySortValue> = {
    'severity-desc': 'severity.desc',
    'severity-asc': 'severity',
    'package-asc': 'package',
    'package-desc': 'package.desc',
}

/** The `<select>`'s value for a URL sort, normalised so it never renders blank. */
export function securitySortValue(value: string): SecuritySortValue {
    return SORT_TO_URL[vulnerabilitySort(value)]
}

/**
 * URL state of the image security panes (`wave-4/22` rows 20–21).
 *
 * `q` and `sort` are grammar keys; the facets each pane adds are declared here:
 * - results: `severity`, `scanner`
 * - logs: `tool`, `stage`, `type`
 *
 * The two panes share one schema so a link can open the exact finding and the
 * exact log filter the sender was looking at.
 */
export const securityQuerySchema = listQuerySchema.extend({
    severity: z.enum(['', 'critical', 'high', 'medium', 'low']).default(''),
    scanner: z
        .enum(['', 'trivy', 'grype', 'dive', 'multi-source', 'unmapped'])
        .default(''),
    tool: z.enum(['', 'pipeline', 'trivy', 'grype', 'dive']).default(''),
    stage: z
        .enum([
            '',
            'queued',
            'pulling-scanner',
            'scanning',
            'parsing',
            'merging',
            'completed',
            'error',
        ])
        .default(''),
    type: z
        .enum(['', 'status', 'log', 'result', 'complete', 'error'])
        .default(''),
})

export type SecurityQuery = z.infer<typeof securityQuerySchema>

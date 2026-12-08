import type {
    ProjectTransferConflictPolicy,
    ProjectTransferExportBundle,
    ProjectTransferReport,
    ProjectTransferReportEntry,
} from '@deployer/bff-contracts'

/**
 * The transfer screen's vocabulary: labels, summaries and the one browser side
 * effect (saving a downloaded document).
 *
 * The server owns the report; these functions only phrase it. Keeping them pure
 * means the preview, the result and the tests read the same `status` value.
 */

export const TRANSFER_CONFLICT_OPTIONS: {
    value: ProjectTransferConflictPolicy
    label: string
    description: string
}[] = [
    {
        value: 'fail',
        label: 'Fail on a conflict',
        description:
            'Refuse the whole import when a name already exists. Nothing is written.',
    },
    {
        value: 'skip',
        label: 'Skip conflicting resources',
        description:
            'Keep the target rows and import everything that does not collide.',
    },
    {
        value: 'rename',
        label: 'Rename the incoming resources',
        description:
            'Add a numeric suffix to a conflicting group, service or schedule name.',
    },
]

export function defaultCloneName(sourceName: string): string {
    return `${sourceName.trim() || 'Project'} copy`
}

/** Comma/newline separated service names; an empty list means "all". */
export function parseServiceNames(value: string): string[] | undefined {
    const names = [
        ...new Set(
            value
                .split(/[,\n]/)
                .map((entry) => entry.trim())
                .filter((entry) => entry.length > 0)
        ),
    ]
    return names.length === 0 ? undefined : names
}

const ACTION_LABEL: Record<ProjectTransferReportEntry['action'], string> = {
    created: 'Created',
    reused: 'Reused',
    renamed: 'Renamed',
    skipped: 'Skipped',
    updated: 'Updated',
    deleted: 'Deleted',
    'would-create': 'Would create',
    'would-reuse': 'Would reuse',
    'would-rename': 'Would rename',
    'would-skip': 'Would skip',
    conflict: 'Conflict',
}

export function transferActionLabel(
    action: ProjectTransferReportEntry['action']
): string {
    return ACTION_LABEL[action]
}

const KIND_LABEL: Record<ProjectTransferReportEntry['kind'], string> = {
    project: 'Project',
    'project-settings': 'Project settings',
    group: 'Group',
    environment: 'Environment',
    service: 'Service',
    'project-domain': 'Domain',
    'service-domain': 'Service domain',
    schedule: 'Schedule',
    'deployment-rule': 'Deployment rule',
    'service-environment': 'Environment link',
    dependency: 'Dependency',
    variable: 'Variable',
}

export function transferKindLabel(
    kind: ProjectTransferReportEntry['kind']
): string {
    return KIND_LABEL[kind]
}

export function transferStatusTone(
    report: ProjectTransferReport
): 'success' | 'warn' | 'danger' {
    if (report.status === 'failed') return 'danger'
    if (report.status === 'partial') return 'warn'
    return 'success'
}

export function transferSummary(report: ProjectTransferReport): string {
    const { summary } = report
    const parts = [
        summary.created > 0 ? `${String(summary.created)} created` : null,
        summary.renamed > 0 ? `${String(summary.renamed)} renamed` : null,
        summary.reused > 0 ? `${String(summary.reused)} reused` : null,
        summary.skipped > 0 ? `${String(summary.skipped)} skipped` : null,
        summary.requiredSecrets > 0
            ? `${String(summary.requiredSecrets)} secrets to supply`
            : null,
    ].filter((part): part is string => part !== null)
    if (parts.length === 0)
        return report.dryRun ? 'Nothing to import.' : 'Done.'
    return parts.join(' · ')
}

export function transferStatusLabel(report: ProjectTransferReport): string {
    if (report.dryRun) {
        return report.status === 'failed'
            ? 'Preview: conflicts found'
            : 'Preview ready'
    }
    if (report.status === 'failed') return 'Import rolled back'
    if (report.status === 'partial') return 'Imported with skipped resources'
    return 'Import complete'
}

/** The download is the BFF's serialized content; the browser only saves it. */
export function downloadTransferBundle(
    bundle: ProjectTransferExportBundle,
    documentRef: Pick<Document, 'createElement'> = document
): void {
    const blob = new Blob([bundle.content], { type: bundle.contentType })
    const url = URL.createObjectURL(blob)
    const link = documentRef.createElement('a')
    link.href = url
    link.download = bundle.filename
    link.click()
    URL.revokeObjectURL(url)
}

export const TRANSFER_PREVIEW_LIMIT = 40

/** The report rows the table renders: at most one screenful, with a tail count. */
export function visibleTransferRows(report: ProjectTransferReport): {
    rows: ProjectTransferReportEntry[]
    hidden: number
} {
    return {
        rows: report.resources.slice(0, TRANSFER_PREVIEW_LIMIT),
        hidden: Math.max(0, report.resources.length - TRANSFER_PREVIEW_LIMIT),
    }
}

export function requiredSecretLabel(secret: {
    resource: string
    resourceKey: string | null
    key: string
}): string {
    const scope =
        secret.resourceKey === null
            ? secret.resource
            : `${secret.resource}:${secret.resourceKey}`
    return `${scope} → ${secret.key}`
}

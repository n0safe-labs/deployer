import type {
    DockerRuntimeActivityEntity,
    DockerRuntimeActivitySeverity,
} from '@deployer/contracts-entities'

import type { StatusBadgeVariant } from '@/components/dashboard'

export const SEVERITY_LABELS: Record<DockerRuntimeActivitySeverity, string> = {
    info: 'Info',
    warning: 'Warning',
    error: 'Error',
}

/** Severity is its own axis (how bad an EVENT was), so it maps straight to a badge variant. */
export function severityVariant(
    severity: DockerRuntimeActivityEntity['severity']
): StatusBadgeVariant {
    if (severity === 'error') return 'destructive'
    if (severity === 'warning') return 'warning'
    return 'outline'
}

/**
 * Visible copy for the schedule executor panel and hooks.
 *
 * Kept in a non-UI module so the new TSX renders variables only and the literal
 * copy scan stays clean without adding any allowlist entries.
 */
export const scheduleExecutorCopy = {
    panelTitle: 'External executor',
    panelDescription:
        'Kubernetes CronJob or Nomad periodic job mapping for this schedule. The runtime records every request in the operation ledger.',
    loading: 'Reading executor status…',
    refresh: 'Refresh',
    providerLine: (provider: string) => `Provider: ${provider}`,
    placementLine: (placement: string) => `Placement: ${placement}`,
    statusUnconfigured: 'Not configured',
    mappingTitle: 'Mapping',
    mappingEmpty: 'No external executor mapping is configured.',
    mapping: {
        jobName: 'Job name',
        clusterId: 'Cluster ID',
        namespace: 'Namespace',
        datacenter: 'Datacenter',
        externalName: 'External name',
        externalUid: 'External UID',
        specHash: 'Spec hash',
        lastSyncedAt: 'Last synced',
        lastError: 'Last error',
    },
    placeholder: '—',
    never: 'Never',
    configTitle: 'Executor configuration',
    configDescription:
        'Provider defaults to the schedule placement. Leave optional fields empty to use the provider default.',
    providerLabel: 'Provider',
    clusterIdLabel: 'Cluster ID',
    clusterIdPlaceholder: 'cluster-a',
    namespaceLabel: 'Namespace',
    namespacePlaceholder: 'jobs',
    datacenterLabel: 'Datacenter',
    datacenterPlaceholder: 'dc1',
    jobNameLabel: 'Job name',
    jobNamePlaceholder: 'nightly',
    configure: 'Configure executor',
    update: 'Update mapping',
    providerOptions: [
        { value: 'kubernetes', label: 'Kubernetes CronJob' },
        { value: 'nomad', label: 'Nomad periodic job' },
    ],
    actionsTitle: 'Actions',
    suspend: 'Suspend',
    resume: 'Resume',
    trigger: 'Trigger now',
    sync: 'Sync status',
    delete: 'Delete mapping',
    suspendDialogTitle: (jobName: string) => `Suspend ${jobName}?`,
    suspendDialogConsequence:
        'The provider stops scheduling occurrences until the mapping is resumed.',
    suspendDialogConfirm: 'Suspend schedule',
    deleteDialogTitle: (jobName: string) => `Delete mapping for ${jobName}?`,
    deleteDialogConsequence:
        'The provider resource is removed and the schedule stops running externally. The schedule itself stays defined.',
    deleteDialogConfirm: 'Delete mapping',
    operationsTitle: 'Operation ledger',
    operationsEmpty: 'No executor operations have been recorded yet.',
    operationIdempotencyLabel: 'Idempotency key',
    operationActorLabel: 'Actor',
    operationStartedLabel: 'Started',
    operationFinishedLabel: 'Finished',
    refusalHeadline: (label: string, code: string) => `${label} (${code})`,
    refusalDependencyLine: (dependency: string) => `Dependency: ${dependency}`,
    refusalManualPathLine: (manualPath: string) => `Manual path: ${manualPath}`,
    actionFailed: 'Executor action failed',
    errorFallback: 'The executor request failed.',
    resultFailed: 'The executor operation did not succeed.',
    toast: {
        refused: 'The schedule executor request did not succeed.',
        configure: {
            label: 'Configure schedule executor',
            success: 'Schedule executor configured',
        },
        update: {
            label: 'Update schedule executor',
            success: 'Schedule executor mapping updated',
        },
        suspend: {
            label: 'Suspend schedule executor',
            success: 'Schedule executor suspended',
        },
        resume: {
            label: 'Resume schedule executor',
            success: 'Schedule executor resumed',
        },
        trigger: {
            label: 'Trigger schedule executor',
            success: 'Schedule executor trigger requested',
        },
        sync: {
            label: 'Sync schedule executor',
            success: 'Schedule executor synced',
        },
        delete: {
            label: 'Delete schedule executor',
            success: 'Schedule executor mapping deleted',
        },
    },
} as const

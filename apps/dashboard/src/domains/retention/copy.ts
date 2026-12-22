/**
 * Copy for runtime-log retention (H08 feature 5).
 *
 * All user-visible text lives here so the panel TSX contains no JSX literals
 * and every string can move to the message catalog later.
 */
export const copy = {
    common: {
        none: '—',
        loading: 'Loading…',
        yes: 'Yes',
        no: 'No',
        cancel: 'Cancel',
    },
    page: {
        title: 'Runtime-log retention',
        description:
            'Tenant-scoped retention policies, bounded enforcement runs and the archive sink dependency for persisted runtime logs.',
        loadingLabel: 'Loading runtime-log retention',
        errorArea: 'runtime-log retention',
        refresh: 'Refresh',
        readOnlyHint:
            'Your role can view retention state but cannot change policies or run enforcement.',
    },
    reads: {
        deniedTitle: 'Not available to your role',
        deniedMessage: (what: string): string =>
            `Your role cannot read ${what}.`,
        policiesWhat: 'runtime-log retention policies',
        statusWhat: 'retention status',
        runsWhat: 'retention runs',
        staleTitle: 'This view may be out of date',
        staleMessage:
            'The last refresh failed, so you are seeing what was read before.',
    },
    status: {
        title: 'Archive sink and last run',
        description:
            'Honest dependency state: an unavailable archive sink means archive-before-delete policies refuse without deleting.',
        archiveLabel: 'Archive sink',
        archiveAvailable: 'Available',
        archiveUnavailable: 'Unavailable',
        manualPathLabel: 'Manual path',
        archiveDependency: (dependency: string): string =>
            `Dependency ${dependency}`,
        archiveManualPath: (manualPath: string): string =>
            `Manual path: ${manualPath}`,
        lastRunLabel: 'Last run',
        noRun: 'No retention run has been recorded in this organization yet.',
        workerNote:
            'Scheduled enforcement runs server-side; this screen refreshes explicitly and never polls.',
        generatedAtLabel: 'Status generated',
    },
    policies: {
        title: 'Policies',
        description:
            'Most specific scope wins: service/app over project over organization. A disabled policy parks deletion.',
        listReadRefused: 'The policy list could not be read',
        empty: 'No runtime-log retention policy is configured for this organization.',
        columns: {
            scope: 'Scope',
            name: 'Name',
            limits: 'Limits',
            archive: 'Archive',
            status: 'Status',
            updated: 'Updated',
            actions: 'Actions',
        },
        archiveBeforeDelete: 'Archive before delete',
        archiveDisabled: 'Delete directly',
        dryRunAction: 'Dry run',
        enforceAction: 'Run now',
        deleteAction: 'Delete',
        deleteConfirm: 'Delete policy',
        createTitle: 'Create or replace policy',
        createDescription:
            'Upsert by scope. The server derives the organization from your session and validates every limit.',
        form: {
            nameLabel: 'Name',
            namePlaceholder: 'Keep 14 days',
            projectIdLabel: 'Project id (optional)',
            projectIdPlaceholder: '00000000-0000-0000-0000-000000000000',
            serviceIdLabel: 'Service id (optional)',
            serviceIdPlaceholder: '00000000-0000-0000-0000-000000000000',
            daysLabel: 'Retention days (1–3650)',
            daysPlaceholder: '14',
            maxBytesLabel: 'Max bytes',
            maxBytesPlaceholder: 'Optional',
            maxEntriesLabel: 'Max entries',
            maxEntriesPlaceholder: 'Optional',
            enabledLabel: 'Enabled',
            archiveBeforeDeleteLabel: 'Archive before delete',
            submit: 'Save policy',
            invalidLimits:
                'Enter at least one limit: days, max bytes or max entries.',
            numberInvalid: 'Limits must be positive whole numbers.',
        },
    },
    runs: {
        title: 'Recent runs',
        description:
            'Persisted counts, errors, refusal dependency and checkpoint state. Partial runs resume from their saved checkpoint.',
        empty: 'No runtime-log retention runs yet.',
        listReadRefused: 'The run ledger could not be read',
        timelineTitle: 'Last run timeline',
        columns: {
            status: 'Status',
            mode: 'Mode',
            counts: 'Counts',
            checkpoint: 'Checkpoint',
            actor: 'Actor',
            started: 'Started',
            finished: 'Finished',
        },
        checkpointSaved: (cursorOccurredAt: string | null): string =>
            `Checkpoint at ${cursorOccurredAt ?? 'unknown'}`,
        noCheckpoint: 'No checkpoint',
    },
    runStatus: {
        running: 'Running',
        succeeded: 'Succeeded',
        partial: 'Partial',
        failed: 'Failed',
        refused: 'Refused',
    },
    policyStatus: {
        enabled: 'Enabled',
        disabled: 'Disabled — deletion parked',
    },
    scope: {
        organization: 'Organization',
        project: (projectId: string): string => `Project ${projectId}`,
        service: (serviceId: string): string => `Service ${serviceId}`,
        serviceInProject: (serviceId: string, projectId: string): string =>
            `Service ${serviceId} in project ${projectId}`,
    },
    limits: {
        days: (days: number): string =>
            `${String(days)} ${days === 1 ? 'day' : 'days'}`,
        bytes: (bytes: number): string => `${String(bytes)} bytes`,
        entries: (entries: number): string =>
            `${String(entries)} ${entries === 1 ? 'entry' : 'entries'}`,
        joined: (parts: readonly string[]): string => parts.join(' · '),
    },
    runMode: {
        dryRun: 'Dry run (estimate only)',
        run: 'Enforcement run',
        manual: 'Manual',
        scheduled: 'Scheduled',
    },
    counts: {
        eligible: (count: number): string => `${String(count)} eligible`,
        eligibleBytes: (bytes: number): string =>
            `${String(bytes)} eligible bytes`,
        deleted: (count: number): string => `${String(count)} deleted`,
        archived: (count: number): string => `${String(count)} archived`,
        batches: (count: number): string => `${String(count)} batches`,
    },
    dependency: {
        archiveUnavailable: (dependency: string): string =>
            `Archive dependency ${dependency} is unavailable; nothing was deleted.`,
        note: (dependency: string): string => `Depends on ${dependency}`,
    },
    errors: {
        refused: 'Action refused',
        conflict:
            'A retention run is already in progress for this scope. Wait for its lease to finish.',
        dependencyMissing:
            'A required dependency is missing; inspect the dependency name and manual path in the run ledger.',
        notFound: 'That retention policy no longer exists.',
        validation:
            'The policy limits are invalid; check days, bytes and entries.',
        unknown: 'The retention action did not complete.',
    },
    toasts: {
        saved: 'Retention policy saved',
        deleted: 'Retention policy deleted',
        dryRunDone: 'Dry run completed',
        enforceDone: 'Retention run completed',
    },
} as const

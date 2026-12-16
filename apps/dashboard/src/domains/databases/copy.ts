/**
 * Copy for the managed-database console's detail and backup surfaces
 * (operation history, branch detail, offsite destination and schedules).
 *
 * Kept in a `.ts` module so `.tsx` screens render these strings as values and
 * add no new unlisted JSX copy.
 */
export const databaseCopy = {
    common: {
        close: 'Close',
        notRecorded: 'Not recorded',
        systemActor: 'System',
    },
    operation: {
        viewDetails: 'View details…',
        rowActionsLabel: (kind: string): string =>
            `Actions for the ${kind} operation`,
        sheetTitle: 'Operation detail',
        sheetDescription:
            'This reads the recorded lifecycle ledger row from the runtime. It never carries a credential, a command output or a token.',
        readWhat: 'this operation',
        loadFailedTitle: 'Could not read this operation',
        failureTitle: 'The operation did not succeed',
        fields: {
            database: 'Database',
            operationId: 'Operation ID',
            kind: 'Kind',
            status: 'Status',
            actor: 'Actor',
            attempt: 'Attempt',
            created: 'Created',
            started: 'Started',
            finished: 'Finished',
            params: 'Parameters',
            result: 'Result',
        },
        noParams: 'No parameters were recorded for this operation.',
        noResult: 'No result was recorded for this operation.',
        truncated:
            'The payload is longer than shown; it was truncated for display.',
    },
    branch: {
        viewDetails: 'View details…',
        sheetTitle: 'Branch detail',
        sheetDescription:
            'This reads the stored branch row and its connection reference from the runtime. The password is never part of a branch row.',
        readWhat: 'this branch',
        loadFailedTitle: 'Could not read this branch',
        preview: 'Preview branch',
        fields: {
            id: 'Branch ID',
            name: 'Name',
            databaseName: 'Database name',
            engine: 'Engine',
            source: 'Source',
            status: 'Status',
            expiry: 'Expiry',
            usable: 'Usable',
            size: 'Size',
            sourceBackupExecutionId: 'Source backup execution',
            pitrTargetAt: 'PITR target time',
            expiresAt: 'Expires at',
            createdBy: 'Created by',
            lastError: 'Last error',
            createdAt: 'Created at',
            updatedAt: 'Updated at',
            deletedAt: 'Deleted at',
        },
        sections: {
            connection: 'Connection reference',
            metadata: 'Metadata',
        },
        noConnection: 'No connection reference was recorded for this branch.',
        noMetadata: 'No metadata was recorded for this branch.',
    },
    backup: {
        destination: {
            panelTitle: 'Offsite destination',
            panelDescription:
                'Offsite copies go to the S3-compatible destination configured on the runtime. This read is safe: it never returns a credential.',
            primary: 'Primary',
            secondary: 'Secondary',
            endpoint: 'Endpoint',
            bucket: 'Bucket',
            prefix: 'Prefix',
            noPrefix: 'No prefix (bucket root)',
            localNotice:
                'Local backups continue when S3 is not configured. Offsite copies are never faked: an upload that fails keeps its local artifact and records a safe error on the execution row.',
            configureHint:
                'Set the BACKUP_S3_* variables on the runtime to enable offsite copies.',
            readWhat: 'the offsite destination',
            problemTitle: 'Offsite destination needs attention',
            overallLocal: 'Local only',
            overallOffsite: 'Offsite configured',
            overallMisconfigured: 'Offsite misconfigured',
            localTitle: 'Local backup directory',
            localDescription:
                'Encrypted managed-database artifacts are written under DATABASE_BACKUP_DIR, a mounted durable directory. When it is unset, backup, drill and restore refuse with backup_destination_not_configured instead of claiming a writable-layer path.',
            localConfigured: 'DATABASE_BACKUP_DIR configured',
            localUnconfigured: 'DATABASE_BACKUP_DIR not set',
            localNotChecked: 'Not checked',
            localPath: 'Mounted path',
            localEnvVar: 'Environment variable',
            localCheckedAt: 'Checked at',
            localManualPath:
                'Manual path: set DATABASE_BACKUP_DIR to a mounted durable directory (or perform an operator copy/restore from that directory).',
        },
        schedule: {
            editTitle: 'Edit backup schedule',
            editDescription:
                'The runtime updates the stored schedule and records the change in its history. A paused schedule stays paused until it is resumed.',
            editSubmit: 'Save schedule',
            emptyHint:
                'Add a cron schedule, or run a one-off backup with Back up now. The runtime requires DATABASE_BACKUP_DIR to point at a mounted durable directory; when it is unset backups are refused with backup_destination_not_configured instead of falling back to the container writable layer.',
            destinationLabel: 'Destination',
            destinationHint:
                'Local keeps the encrypted artifact on the runtime host. S3 also uploads a verified copy to the configured offsite destination (BACKUP_S3_*).',
            destinationLocal: 'Local storage',
            destinationLocalDescription:
                'Encrypted artifact on the runtime host only',
            destinationS3: 'S3 offsite',
            destinationS3Description:
                'Encrypted artifact plus an offsite S3-compatible copy',
            pausedTitle: 'This schedule is paused',
            pausedHint: (by: string | null): string =>
                by === null
                    ? 'The runtime will not run this schedule until it is resumed.'
                    : `Paused by ${by}. The runtime will not run this schedule until it is resumed.`,
            destinationColumn: 'Destination',
            editAction: 'Edit schedule…',
            pauseAction: 'Pause schedule…',
            resumeAction: 'Resume schedule',
            pauseTitle: (cron: string): string => `Pause the schedule ${cron}?`,
            pauseConsequence:
                'The runtime stops running this cron until it is resumed. Existing backups are kept, and Back up now still works.',
            pauseConfirm: 'Pause schedule',
            pauseReasonLabel: 'Reason (optional)',
            pauseReasonHint:
                'Recorded in the schedule history so the pause has an audit trail.',
            historyTitle: 'Schedule history',
            historyMeta: (count: number): string =>
                `${String(count)} most recent`,
            historyDescription:
                "Every create, update, pause, resume and delete the runtime recorded for this database's schedules.",
            historyReadWhat: 'the schedule history',
            fields: {
                kind: 'Change',
                actor: 'Actor',
                cron: 'Cron',
                summary: 'Summary',
                at: 'When',
            },
            eventKinds: {
                created: 'Created',
                updated: 'Updated',
                paused: 'Paused',
                resumed: 'Resumed',
                deleted: 'Deleted',
            },
        },
        execution: {
            destinationColumn: 'Destination',
            offsiteColumn: 'Offsite copy',
            offsiteNote:
                'A restore drill restores the artifact into a scratch database, verifies its checksum and row probes, and drops the scratch database. When an offsite copy exists, the drill downloads and checksum-verifies that copy too; “not configured” only means the runtime kept this backup locally.',
            banner: 'Backups are encrypted artifacts written under the mounted DATABASE_BACKUP_DIR. Restores and drills use the persisted restore/drill endpoints; Redis refuses logical restore and drill with restore_unsupported/engine_unsupported. Postgres supports PITR; other engines use artifact restore only.',
            listDescription:
                "Newest first. A failed execution carries the runtime's own safe sentence; the password is never part of it. Restore drills are supported for Postgres, MySQL, MariaDB and MongoDB; Redis is refused with engine_unsupported naming redis and drill.",
        },
    },
    ha: {
        policyTitle: 'HA policy and topology',
        policyDescription:
            'Update auto-failover and standby count without disabling HA. A standby resize reconciles real standby services; the runtime refuses unsupported engines with engine_unsupported.',
        autoFailoverLabel: 'Automatic failover',
        autoFailoverHint:
            'Off by default. When on, the reconciler promotes the most advanced healthy standby only after the primary is unreachable past the grace period and the lease/fencing rules pass.',
        standbyCountLabel: 'Desired standbys',
        standbyCountHint:
            'Between 1 and 3 standbys, each on a distinct eligible node.',
        saveAction: 'Save HA policy',
        savedMessage: 'HA policy updated',
        unavailableTitle: 'HA policy cannot be changed',
        editableHint: 'updatable on this screen',
        enableConsequence:
            "The runtime converges a primary plus standbys on separate Swarm nodes and clones the primary into each standby's own volume. Auto-failover and the standby count can be updated later from this screen; the runtime still refuses unsupported engines with engine_unsupported. If this screen reports a timeout, the runtime may still be working; refresh the status before retrying.",
    },
    pitr: {
        historyTitle: 'Restore history',
        historyDescription:
            'Every point-in-time restore point persisted by the runtime, newest first. A completed restore keeps its previous volume so an operator can roll back with explicit confirmation.',
        historyReadWhat: 'the PITR restore history',
        noHistoryTitle: 'No restore history',
        noHistoryHint:
            'Run a point-in-time restore to create a persisted restore point with its previous volume and timeline evidence.',
        columns: {
            requestedAt: 'Requested',
            status: 'Status',
            targetTime: 'Target',
            timeline: 'Timeline',
            recoveredVolume: 'Recovered volume',
            previousVolume: 'Previous volume',
            rolledBackAt: 'Rolled back',
            error: 'Detail',
        },
        rollbackAction: 'Roll back to previous volume',
        rollbackTitle: 'Roll back this point-in-time restore?',
        rollbackConsequence:
            'The runtime reconciles the database service back onto the previous volume kept by this restore point and marks the restore point rolled_back. The volume that was live before the rollback is kept in place. Pass confirm to proceed.',
        rollbackConfirm: 'Roll back restore',
        rollbackUnavailable: 'Rollback is unavailable for this restore point',
        rollbackHint:
            'Use the row action to roll back a completed restore point to its previous volume with explicit confirmation. The volume that was live before rollback is kept.',
        restoreConsequencePlanned: (name: string): string =>
            `Restore ${name} to the planned point? The runtime restores into a scratch volume and then cuts the live service over. The previous data volume is kept, and restore history plus rollback to that previous volume are available on this screen. A restore runs inside the request; if the screen times out, the runtime may still be working; refresh the status before retrying.`,
        restoreConsequence: (
            baseId: string,
            first: string,
            last: string
        ): string =>
            `The runtime restores base ${baseId} and WAL ${first} → ${last} into a scratch volume, verifies it, and cuts the live service over. The previous data volume is kept, and restore history plus rollback to that previous volume are available on this screen. A restore runs inside the request; if the screen times out, the runtime may still be working; refresh the status before retrying.`,
        rollbackRowLabel: (id: string): string =>
            `Rollback actions for restore point ${id}`,
    },
    volumeSchedule: {
        title: 'Service-volume backup schedules',
        description:
            'Persisted cron schedules for service volumes. Each due tick runs the existing VolumeBackup service (encrypted archive in the platform backup volume with optional offsite copies) and records an execution ledger row before the side effect. Missing service/volume/destination refusals are recorded as failed runs.',
        serviceIdLabel: 'Service ID',
        serviceIdHint: 'UUID of the service whose volume is scheduled.',
        volumeNameLabel: 'Volume name',
        volumeNameHint:
            'A Docker volume the service owns (listed by the volume backup surface).',
        cronLabel: 'Cron (UTC)',
        cronHint: 'Five-field cron expression, e.g. 0 3 * * *.',
        retentionLabel: 'Retention (keep N)',
        retentionHint: 'Between 1 and 100 completed archives per volume.',
        addAction: 'Add volume schedule',
        runAction: 'Run now',
        deleteAction: 'Delete schedule',
        runsAction: 'Runs',
        emptyTitle: 'No service-volume backup schedule',
        emptyHint:
            'Create a schedule for one service volume; the runtime persists it and its execution ledger.',
        readWhat: 'the service-volume backup schedules',
        runsTitle: 'Volume backup runs',
        runsDescription:
            'Newest run ledger rows for this schedule, including failed/refused attempts.',
        fields: {
            service: 'Service',
            volume: 'Volume',
            cron: 'Cron',
            enabled: 'State',
            retention: 'Retention',
            lastRunAt: 'Last run',
            nextRunAt: 'Next run',
            status: 'Status',
            error: 'Detail',
            startedAt: 'Started',
            backupId: 'Backup',
            size: 'Size',
        },
        enabledLabel: 'Enabled',
        disabledLabel: 'Disabled',
        createSuccess: 'Volume backup schedule created',
        runSuccess: 'Volume backup schedule run completed',
        deleteSuccess: 'Volume backup schedule deleted',
        notRecorded: '—',
        rowActionsLabel: (volume: string): string =>
            `Actions for volume backup schedule ${volume}`,
        formErrorTitle: 'Could not save the volume backup schedule',
        listErrorTitle: 'Could not read volume backup schedules',
        runsErrorTitle: 'Could not read volume backup runs',
        runsFor: (volume: string): string => `Runs for ${volume}`,
        showRunsAction: 'Show runs',
    },
} as const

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
        },
        schedule: {
            editTitle: 'Edit backup schedule',
            editDescription:
                'The runtime updates the stored schedule and records the change in its history. A paused schedule stays paused until it is resumed.',
            editSubmit: 'Save schedule',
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
        },
    },
} as const

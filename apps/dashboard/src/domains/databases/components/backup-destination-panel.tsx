'use client'

import type { DatabaseBackupDestinationStatus } from '@deployer/bff-contracts'
import {
    InlineAlert,
    KeyValueList,
    Panel,
    ReadError,
    StatusMark,
    Time,
    type KeyValueItem,
} from '@deployer/ui/dashboard'

import { databaseCopy } from '../copy'
import { useDatabaseBackupDestinationStatus } from '../hooks'
import {
    backupDestinationOverallMark,
    backupDestinationStatusMark,
    localBackupDestinationDetail,
    localBackupDestinationMark,
} from '../models/backup-model'

type DestinationSide = DatabaseBackupDestinationStatus['primary']

function DestinationSidePanel({
    label,
    status,
}: {
    label: string
    status: DestinationSide
}) {
    const copy = databaseCopy.backup.destination
    const mark = backupDestinationStatusMark(status)
    const items: KeyValueItem[] = [
        { label: copy.endpoint, value: status.endpoint, mono: true },
        { label: copy.bucket, value: status.bucket },
        { label: copy.prefix, value: status.prefix ?? copy.noPrefix },
    ]
    return (
        <section className="space-y-2" aria-label={label}>
            <div className="flex flex-wrap items-center gap-2">
                <h3 className="font-medium">{label}</h3>
                <StatusMark tone={mark.tone} word={mark.word} />
            </div>
            {status.reason === null ? null : (
                <p className="text-muted-foreground text-sm">{status.reason}</p>
            )}
            <KeyValueList items={items} />
        </section>
    )
}

/**
 * The safe S3 destination read. An unconfigured destination is a real install
 * state: local backups keep running and the panel says so instead of showing a
 * failure. Reasons are the runtime's own credential-free sentences.
 */
export function BackupDestinationPanel({ databaseId }: { databaseId: string }) {
    const copy = databaseCopy.backup.destination
    const status = useDatabaseBackupDestinationStatus(databaseId)

    if (status.isError && status.data === undefined) {
        return (
            <Panel title={copy.panelTitle} description={copy.panelDescription}>
                <ReadError
                    what={copy.readWhat}
                    onRetry={() => {
                        void status.refetch()
                    }}
                />
            </Panel>
        )
    }

    const data = status.data
    if (data == null) return null
    const overall = backupDestinationOverallMark(data)

    return (
        <Panel
            title={copy.panelTitle}
            description={copy.panelDescription}
            meta={<StatusMark tone={overall.tone} word={overall.word} />}
            padded
        >
            <div className="space-y-4">
                {data.reason === null ? null : (
                    <InlineAlert
                        tone={data.misconfigured ? 'danger' : 'warn'}
                        title={copy.problemTitle}
                    >
                        {data.reason}
                    </InlineAlert>
                )}
                {data.configured ? null : (
                    <p className="text-muted-foreground text-sm">
                        {copy.configureHint}
                    </p>
                )}
                {data.local === undefined ? null : (
                    <section className="space-y-2">
                        <div className="flex flex-wrap items-center gap-2">
                            <h3 className="font-medium">{copy.localTitle}</h3>
                            <StatusMark
                                {...localBackupDestinationMark(data.local)}
                            />
                        </div>
                        <p className="text-muted-foreground text-sm">
                            {copy.localDescription}
                        </p>
                        <KeyValueList
                            items={[
                                {
                                    label: copy.localEnvVar,
                                    value: data.local.envVar,
                                    mono: true,
                                },
                                {
                                    label: copy.localPath,
                                    value:
                                        data.local.path ?? copy.localManualPath,
                                    mono: data.local.path !== null,
                                },
                                {
                                    label: copy.localCheckedAt,
                                    value: (
                                        <Time value={data.local.checkedAt} />
                                    ),
                                },
                            ]}
                        />
                        {localBackupDestinationDetail(data.local) === null ||
                        data.local.configured ? null : (
                            <p className="text-fault text-sm">
                                {localBackupDestinationDetail(data.local)}
                            </p>
                        )}
                    </section>
                )}
                <div className="grid gap-5 md:grid-cols-2">
                    <DestinationSidePanel
                        label={copy.primary}
                        status={data.primary}
                    />
                    <DestinationSidePanel
                        label={copy.secondary}
                        status={data.secondary}
                    />
                </div>
                <p className="text-muted-foreground text-sm">
                    {copy.localNotice}
                </p>
            </div>
        </Panel>
    )
}

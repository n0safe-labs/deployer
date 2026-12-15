'use client'

import {
    Button,
    DataTable,
    EmptyState,
    InlineAlert,
    Panel,
    ReadError,
    StatusMark,
    Time,
} from '@deployer/ui/dashboard'

import { copy } from '@/domains/certificates/copy'
import { useCertificateAttempts } from '@/domains/certificates/hooks'
import {
    ATTEMPT_CHALLENGE,
    ATTEMPT_STATUS,
    ATTEMPT_TRIGGER,
    checklistSummary,
} from '@/domains/certificates/models/management'

export function CertificateAttemptsSection() {
    const attempts = useCertificateAttempts()
    const rows = attempts.attempts

    return (
        <Panel
            title={copy.attempts.title}
            meta={
                attempts.loaded ? copy.attempts.count(rows.length) : undefined
            }
            description={copy.attempts.description}
        >
            {attempts.stale ? (
                <div className="p-4">
                    <InlineAlert
                        tone="warn"
                        title={copy.reads.staleTitle}
                        action={
                            <Button
                                size="sm"
                                onClick={() => {
                                    attempts.refetch()
                                }}
                            >
                                {copy.common.tryAgain}
                            </Button>
                        }
                    >
                        {copy.reads.staleMessage}
                    </InlineAlert>
                </div>
            ) : null}
            <DataTable
                caption={copy.attempts.caption}
                rows={rows}
                getRowId={(row) => row.id}
                maxHeight="none"
                minWidth={1120}
                loading={attempts.isPending}
                error={
                    attempts.denied ? (
                        <InlineAlert title={copy.reads.deniedTitle}>
                            {copy.reads.deniedMessage(copy.reads.attemptsWhat)}
                        </InlineAlert>
                    ) : attempts.failed ? (
                        <ReadError
                            what={copy.reads.attemptsWhat}
                            onRetry={attempts.refetch}
                        />
                    ) : undefined
                }
                empty={
                    <EmptyState
                        title={copy.attempts.emptyTitle}
                        hint={copy.attempts.emptyHint}
                    />
                }
                columns={[
                    {
                        id: 'host',
                        header: copy.attempts.columns.host,
                        primary: true,
                        cell: (row) => (
                            <span className="truncate font-mono text-sm">
                                {row.host}
                            </span>
                        ),
                    },
                    {
                        id: 'trigger',
                        header: copy.attempts.columns.trigger,
                        cell: (row) => ATTEMPT_TRIGGER[row.trigger],
                    },
                    {
                        id: 'challenge',
                        header: copy.attempts.columns.challenge,
                        hideBelow: 'md',
                        cell: (row) => ATTEMPT_CHALLENGE[row.challenge],
                    },
                    {
                        id: 'ca',
                        header: copy.attempts.columns.ca,
                        hideBelow: 'lg',
                        cell: (row) => (
                            <span className="block max-w-48 truncate text-sm">
                                {row.ca}
                            </span>
                        ),
                    },
                    {
                        id: 'status',
                        header: copy.attempts.columns.status,
                        cell: (row) => (
                            <StatusMark
                                tone={ATTEMPT_STATUS[row.status].tone}
                                word={ATTEMPT_STATUS[row.status].word}
                            />
                        ),
                    },
                    {
                        id: 'failureCode',
                        header: copy.attempts.columns.failureCode,
                        hideBelow: 'lg',
                        cell: (row) => (
                            <span className="font-mono text-xs">
                                {row.failureCode ?? copy.common.placeholder}
                            </span>
                        ),
                    },
                    {
                        id: 'detail',
                        header: copy.attempts.columns.detail,
                        hideBelow: 'md',
                        cell: (row) => (
                            <span className="block max-w-48 break-words text-sm">
                                {row.detail ?? copy.common.placeholder}
                            </span>
                        ),
                    },
                    {
                        id: 'startedAt',
                        header: copy.attempts.columns.startedAt,
                        cell: (row) => <Time value={row.startedAt} />,
                    },
                    {
                        id: 'finishedAt',
                        header: copy.attempts.columns.finishedAt,
                        hideBelow: 'sm',
                        cell: (row) =>
                            row.finishedAt === null ? (
                                <span className="text-muted-foreground">
                                    {copy.common.placeholder}
                                </span>
                            ) : (
                                <Time value={row.finishedAt} />
                            ),
                    },
                    {
                        id: 'checklist',
                        header: copy.attempts.columns.checklist,
                        hideBelow: 'md',
                        cell: (row) => {
                            const summary = checklistSummary(row.checklist)
                            return summary === null ? (
                                <span className="text-muted-foreground text-sm">
                                    {copy.common.placeholder}
                                </span>
                            ) : (
                                <span className="flex flex-col gap-0.5">
                                    <StatusMark
                                        tone={summary.tone}
                                        word={summary.word}
                                    />
                                    <span className="text-muted-foreground text-xs">
                                        {summary.detail}
                                    </span>
                                </span>
                            )
                        },
                    },
                ]}
            />
        </Panel>
    )
}

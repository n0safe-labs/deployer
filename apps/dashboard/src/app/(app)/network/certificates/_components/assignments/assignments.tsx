'use client'

import { useState } from 'react'

import {
    Button,
    DataTable,
    EmptyState,
    InlineAlert,
    MonoId,
    Panel,
    ReadError,
    StatusMark,
    Time,
} from '@deployer/ui/dashboard'

import { copy } from '@/domains/certificates/copy'
import {
    useCertificateAssignments,
    useManagedCertificates,
} from '@/domains/certificates/hooks'
import {
    assignmentRows,
    MANAGED_STATUS,
} from '@/domains/certificates/models/management'

import { AssignCertificateSheet } from '../managed/assign-certificate-sheet'
import { RevokeCertificateSheet } from '../managed/revoke-certificate-sheet'

export function CertificateAssignmentsSection() {
    const assignments = useCertificateAssignments()
    const managed = useManagedCertificates()
    const rows = assignmentRows(assignments.assignments, managed.certificates)
    const [assigning, setAssigning] = useState(false)
    const [revoking, setRevoking] = useState<{
        certificateId: string
        host: string
    } | null>(null)

    return (
        <>
            <Panel
                title={copy.assignments.title}
                meta={
                    assignments.loaded
                        ? copy.assignments.count(rows.length)
                        : undefined
                }
                description={copy.assignments.description}
                actions={
                    <Button
                        variant="secondary"
                        onClick={() => {
                            setAssigning(true)
                        }}
                    >
                        {copy.assignments.assignButton}
                    </Button>
                }
            >
                {assignments.stale ? (
                    <div className="p-4">
                        <InlineAlert
                            tone="warn"
                            title={copy.reads.staleTitle}
                            action={
                                <Button
                                    size="sm"
                                    onClick={() => {
                                        assignments.refetch()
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
                    caption={copy.assignments.caption}
                    rows={rows}
                    getRowId={(row) => row.id}
                    maxHeight="none"
                    minWidth={760}
                    loading={assignments.isPending}
                    error={
                        assignments.denied ? (
                            <InlineAlert title={copy.reads.deniedTitle}>
                                {copy.reads.deniedMessage(
                                    copy.reads.assignmentsWhat
                                )}
                            </InlineAlert>
                        ) : assignments.failed ? (
                            <ReadError
                                what={copy.reads.assignmentsWhat}
                                onRetry={assignments.refetch}
                            />
                        ) : undefined
                    }
                    empty={
                        <EmptyState
                            title={copy.assignments.emptyTitle}
                            hint={copy.assignments.emptyHint}
                            action={
                                <Button
                                    onClick={() => {
                                        setAssigning(true)
                                    }}
                                >
                                    {copy.assignments.assignButton}
                                </Button>
                            }
                        />
                    }
                    rowActions={(row) => [
                        {
                            label: copy.assignments.revokeAction,
                            tone: 'danger' as const,
                            onSelect: () => {
                                setRevoking({
                                    certificateId: row.certificateId,
                                    host: row.certificateHost ?? row.hostname,
                                })
                            },
                        },
                    ]}
                    rowActionsLabel={(row) =>
                        copy.assignments.rowActionsLabel(row.hostname)
                    }
                    columns={[
                        {
                            id: 'hostname',
                            header: copy.assignments.columns.hostname,
                            primary: true,
                            cell: (row) => (
                                <span className="truncate font-mono text-sm">
                                    {row.hostname}
                                </span>
                            ),
                        },
                        {
                            id: 'certificate',
                            header: copy.assignments.columns.certificate,
                            cell: (row) => (
                                <span className="flex min-w-0 flex-col gap-0.5">
                                    <span className="block max-w-48 truncate text-sm">
                                        {row.certificateHost ??
                                            (managed.failed
                                                ? copy.assignments
                                                      .certificateUnavailable
                                                : copy.assignments
                                                      .certificateMissing)}
                                    </span>
                                    {row.certificateHost === null ? (
                                        <MonoId
                                            value={row.certificateId}
                                            short={12}
                                            label={
                                                copy.assignments
                                                    .certificateLabel
                                            }
                                        />
                                    ) : null}
                                    {row.certificateStatus === null ? null : (
                                        <StatusMark
                                            tone={
                                                MANAGED_STATUS[
                                                    row.certificateStatus
                                                ].tone
                                            }
                                            word={
                                                MANAGED_STATUS[
                                                    row.certificateStatus
                                                ].word
                                            }
                                        />
                                    )}
                                </span>
                            ),
                        },
                        {
                            id: 'version',
                            header: copy.assignments.columns.version,
                            align: 'end',
                            cell: (row) => copy.managed.version(row.version),
                        },
                        {
                            id: 'assignedBy',
                            header: copy.assignments.columns.assignedBy,
                            hideBelow: 'md',
                            cell: (row) =>
                                row.assignedBy ?? copy.common.placeholder,
                        },
                        {
                            id: 'assignedAt',
                            header: copy.assignments.columns.assignedAt,
                            hideBelow: 'sm',
                            cell: (row) => <Time value={row.assignedAt} />,
                        },
                    ]}
                />
            </Panel>
            {assigning ? (
                <AssignCertificateSheet
                    certificates={managed.certificates}
                    onClose={() => {
                        setAssigning(false)
                    }}
                />
            ) : null}
            {revoking !== null ? (
                <RevokeCertificateSheet
                    certificateId={revoking.certificateId}
                    host={revoking.host}
                    onClose={() => {
                        setRevoking(null)
                    }}
                />
            ) : null}
        </>
    )
}

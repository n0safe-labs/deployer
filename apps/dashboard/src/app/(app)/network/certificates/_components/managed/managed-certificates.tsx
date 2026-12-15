'use client'

import { useState } from 'react'

import {
    Button,
    DataTable,
    EmptyState,
    InlineAlert,
    Panel,
    ReadError,
    StatusMark,
    Time,
    Tooltip,
} from '@deployer/ui/dashboard'

import { copy } from '@/domains/certificates/copy'
import { useManagedCertificates } from '@/domains/certificates/hooks'
import {
    CERT_SOURCE,
    MANAGED_STATUS,
    certificateExpiryModel,
    domainsSummary,
    shortFingerprint,
} from '@/domains/certificates/models/management'
import { useNow } from '@/lib/state/use-now'

import { AssignCertificateSheet } from './assign-certificate-sheet'
import { RevokeCertificateSheet } from './revoke-certificate-sheet'
import { UploadCertificateSheet } from './upload-certificate-sheet'

type ActiveSheet =
    | { kind: 'upload'; host?: string }
    | { kind: 'assign'; certificateId?: string }
    | { kind: 'revoke'; certificateId: string; host: string }
    | null

export function ManagedCertificatesSection() {
    const managed = useManagedCertificates()
    const now = useNow()
    const [sheet, setSheet] = useState<ActiveSheet>(null)
    const rows = managed.certificates

    return (
        <>
            <Panel
                title={copy.managed.title}
                meta={
                    managed.loaded ? copy.managed.count(rows.length) : undefined
                }
                description={copy.managed.description}
                actions={
                    <>
                        <Button
                            variant="secondary"
                            onClick={() => {
                                setSheet({ kind: 'assign' })
                            }}
                        >
                            {copy.managed.assignButton}
                        </Button>
                        <Button
                            variant="primary"
                            onClick={() => {
                                setSheet({ kind: 'upload' })
                            }}
                        >
                            {copy.managed.uploadButton}
                        </Button>
                    </>
                }
            >
                {managed.stale ? (
                    <div className="p-4">
                        <InlineAlert
                            tone="warn"
                            title={copy.reads.staleTitle}
                            action={
                                <Button
                                    size="sm"
                                    onClick={() => {
                                        managed.refetch()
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
                    caption={copy.managed.caption}
                    rows={rows}
                    getRowId={(row) => row.id}
                    maxHeight="none"
                    minWidth={960}
                    loading={managed.isPending}
                    error={
                        managed.denied ? (
                            <InlineAlert title={copy.reads.deniedTitle}>
                                {copy.reads.deniedMessage(
                                    copy.reads.managedWhat
                                )}
                            </InlineAlert>
                        ) : managed.failed ? (
                            <ReadError
                                what={copy.reads.managedWhat}
                                onRetry={managed.refetch}
                            />
                        ) : undefined
                    }
                    empty={
                        <EmptyState
                            title={copy.managed.emptyTitle}
                            hint={copy.managed.emptyHint}
                            action={
                                <Button
                                    onClick={() => {
                                        setSheet({ kind: 'upload' })
                                    }}
                                >
                                    {copy.managed.uploadButton}
                                </Button>
                            }
                        />
                    }
                    rowActions={(row) => [
                        {
                            label: copy.managed.actions.rotate,
                            onSelect: () => {
                                setSheet({ kind: 'upload', host: row.host })
                            },
                        },
                        ...(row.status === 'active'
                            ? [
                                  {
                                      label: copy.managed.actions.assign,
                                      onSelect: () => {
                                          setSheet({
                                              kind: 'assign',
                                              certificateId: row.id,
                                          })
                                      },
                                  },
                              ]
                            : []),
                        ...(row.status === 'revoked'
                            ? []
                            : [
                                  {
                                      label: copy.managed.actions.revoke,
                                      tone: 'danger' as const,
                                      separatorBefore: true,
                                      onSelect: () => {
                                          setSheet({
                                              kind: 'revoke',
                                              certificateId: row.id,
                                              host: row.host,
                                          })
                                      },
                                  },
                              ]),
                    ]}
                    rowActionsLabel={(row) =>
                        copy.managed.rowActionsLabel(row.host)
                    }
                    columns={[
                        {
                            id: 'host',
                            header: copy.managed.columns.host,
                            primary: true,
                            cell: (row) => (
                                <span className="truncate font-mono text-sm">
                                    {row.host}
                                </span>
                            ),
                        },
                        {
                            id: 'domains',
                            header: copy.managed.columns.domains,
                            hideBelow: 'lg',
                            cell: (row) => (
                                <span className="block max-w-48 break-words text-sm">
                                    {domainsSummary(row.domains)}
                                </span>
                            ),
                        },
                        {
                            id: 'version',
                            header: copy.managed.columns.version,
                            align: 'end',
                            cell: (row) => copy.managed.version(row.version),
                        },
                        {
                            id: 'source',
                            header: copy.managed.columns.source,
                            hideBelow: 'sm',
                            cell: (row) => CERT_SOURCE[row.source],
                        },
                        {
                            id: 'status',
                            header: copy.managed.columns.status,
                            cell: (row) => (
                                <StatusMark
                                    tone={MANAGED_STATUS[row.status].tone}
                                    word={MANAGED_STATUS[row.status].word}
                                />
                            ),
                        },
                        {
                            id: 'issuer',
                            header: copy.managed.columns.issuer,
                            hideBelow: 'lg',
                            cell: (row) => (
                                <span className="block max-w-48 truncate text-sm">
                                    {row.issuer ?? copy.common.placeholder}
                                </span>
                            ),
                        },
                        {
                            id: 'expiry',
                            header: copy.managed.columns.expiry,
                            cell: (row) => {
                                const expiry = certificateExpiryModel(
                                    row.notAfter,
                                    now
                                )
                                return (
                                    <span className="flex flex-col gap-0.5">
                                        <Time value={row.notAfter} />
                                        <StatusMark
                                            tone={expiry.tone}
                                            word={expiry.word}
                                        />
                                    </span>
                                )
                            },
                        },
                        {
                            id: 'fingerprint',
                            header: copy.managed.columns.fingerprint,
                            hideBelow: 'md',
                            cell: (row) => (
                                <Tooltip content={row.fingerprintSha256}>
                                    <span
                                        tabIndex={0}
                                        className="font-mono text-xs"
                                    >
                                        {shortFingerprint(
                                            row.fingerprintSha256
                                        )}
                                    </span>
                                </Tooltip>
                            ),
                        },
                    ]}
                />
            </Panel>
            {sheet?.kind === 'upload' ? (
                <UploadCertificateSheet
                    certificates={rows}
                    initialHost={sheet.host}
                    onClose={() => {
                        setSheet(null)
                    }}
                />
            ) : null}
            {sheet?.kind === 'assign' ? (
                <AssignCertificateSheet
                    certificates={rows}
                    initialCertificateId={sheet.certificateId}
                    onClose={() => {
                        setSheet(null)
                    }}
                />
            ) : null}
            {sheet?.kind === 'revoke' ? (
                <RevokeCertificateSheet
                    certificateId={sheet.certificateId}
                    host={sheet.host}
                    onClose={() => {
                        setSheet(null)
                    }}
                />
            ) : null}
        </>
    )
}

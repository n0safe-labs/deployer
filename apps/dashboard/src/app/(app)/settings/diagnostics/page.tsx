'use client'

import { Download, FileSearch, RefreshCw, Send, Upload } from 'lucide-react'
import { useState } from 'react'

import type {
    DiagnosticBundleOutput,
    DiagnosticBundleSummary,
    DiagnosticUploadResultOutput,
} from '@deployer/bff-contracts/modules/diagnostics'
import {
    Bytes,
    Button,
    CopyButton,
    DataTable,
    EmptyState,
    InlineAlert,
    PageFrame,
    PageHeader,
    Panel,
    ReadError,
    StatusMark,
    Time,
    type DataTableColumn,
} from '@deployer/ui/dashboard'

import { useCan } from '@/domains/access/hooks/use-can'
import {
    useCollectDiagnostic,
    useDiagnostic,
    useDiagnosticsList,
    useDownloadDiagnostic,
    useUploadDiagnostic,
} from '@/domains/diagnostics/hooks'
import {
    diagnosticBundleStatusMark,
    sectionCollectionLabel,
    supportReferenceLabel,
    uploadDestinationLabel,
    uploadResultSentence,
    uploadStatusMark,
} from '@/domains/diagnostics/model'

import { BundleSectionsPanel } from './_components/bundle-sections-panel'
import { TriagePanel } from './_components/triage-panel'

/**
 * Diagnostics bundles: redacted snapshots an operator collects from this
 * platform and hands to support under one support reference.
 *
 * Collecting, downloading and uploading are gated on the same capability the
 * other settings screens ask for (`settings:manage`); the server stays the
 * authority either way. A failed bundle has no archive, so its download and
 * upload actions are disabled with the reason named — never offered as if
 * they could succeed.
 */
export default function DiagnosticsPage() {
    const canManage = useCan('settings:manage')
    const query = useDiagnosticsList()
    const collect = useCollectDiagnostic()
    const download = useDownloadDiagnostic()
    const upload = useUploadDiagnostic()
    const [selectedId, setSelectedId] = useState<string | null>(null)
    const [fresh, setFresh] = useState<DiagnosticBundleOutput | null>(null)
    const [uploadResult, setUploadResult] =
        useState<DiagnosticUploadResultOutput | null>(null)

    const summaries = query.data?.bundles ?? []
    const selectedSummary =
        selectedId === null
            ? (fresh?.summary ?? null)
            : (summaries.find((summary) => summary.id === selectedId) ?? null)
    const detail = useDiagnostic(selectedSummary?.id ?? null)
    const bundle =
        detail.data?.bundle ??
        (fresh !== null &&
        (selectedId === null || fresh.summary.id === selectedId)
            ? fresh.bundle
            : null)

    const busy = collect.pending || download.pending || upload.pending

    const columns: DataTableColumn<DiagnosticBundleSummary>[] = [
        {
            id: 'supportReference',
            header: 'Support reference',
            primary: true,
            cell: (summary) => (
                <span className="flex flex-col gap-0.5">
                    <span className="font-mono font-medium">
                        {summary.supportReference}
                    </span>
                    <span className="text-muted-foreground text-xs">
                        {summary.createdByLabel ?? summary.createdBy}
                    </span>
                </span>
            ),
        },
        {
            id: 'createdAt',
            header: 'Created',
            cell: (summary) => <Time value={summary.createdAt} />,
        },
        {
            id: 'status',
            header: 'Status',
            cell: (summary) => {
                const mark = diagnosticBundleStatusMark(summary.status)
                return <StatusMark tone={mark.tone} word={mark.word} />
            },
        },
        {
            id: 'sections',
            header: 'Sections',
            cell: (summary) => sectionCollectionLabel(summary.sections),
        },
        {
            id: 'size',
            header: 'Size',
            align: 'end',
            cell: (summary) =>
                summary.sizeBytes === null ? (
                    '—'
                ) : (
                    <Bytes value={summary.sizeBytes} />
                ),
        },
        {
            id: 'upload',
            header: 'Upload',
            cell: (summary) => {
                const mark = uploadStatusMark(summary.upload.status)
                return (
                    <span className="flex flex-col gap-1">
                        <span className="flex flex-wrap items-center gap-2">
                            <StatusMark tone={mark.tone} word={mark.word} />
                            <span className="text-muted-foreground text-xs">
                                {uploadDestinationLabel(
                                    summary.upload.destination
                                )}
                            </span>
                        </span>
                        {summary.upload.attemptedAt === null ? null : (
                            <span className="text-muted-foreground text-xs">
                                <Time value={summary.upload.attemptedAt} />
                            </span>
                        )}
                    </span>
                )
            },
        },
        {
            id: 'actions',
            header: '',
            align: 'end',
            cell: (summary) => {
                const failed = summary.status === 'failed'
                const blockedReason = failed
                    ? 'A failed bundle has no archive to download or send.'
                    : canManage
                      ? null
                      : 'This needs the settings:manage capability.'
                const actionDisabled = busy || blockedReason !== null
                return (
                    <span className="flex flex-wrap items-center justify-end gap-2">
                        <Button
                            variant={
                                summary.id === selectedSummary?.id
                                    ? 'secondary'
                                    : 'quiet'
                            }
                            size="sm"
                            onClick={() => {
                                setSelectedId(summary.id)
                                setUploadResult(null)
                            }}
                        >
                            View
                        </Button>
                        <span title={blockedReason ?? undefined}>
                            <Button
                                variant="secondary"
                                size="sm"
                                disabled={actionDisabled}
                                onClick={() => {
                                    download.mutate(summary.id)
                                }}
                            >
                                <Download aria-hidden />
                                Download
                            </Button>
                        </span>
                        <span title={blockedReason ?? undefined}>
                            <Button
                                variant="secondary"
                                size="sm"
                                disabled={actionDisabled}
                                onClick={() => {
                                    upload.mutate(
                                        { id: summary.id, destination: 's3' },
                                        {
                                            onSuccess: (result) => {
                                                setUploadResult(result)
                                            },
                                        }
                                    )
                                }}
                            >
                                <Upload aria-hidden />
                                Upload to S3
                            </Button>
                        </span>
                        <span title={blockedReason ?? undefined}>
                            <Button
                                variant="secondary"
                                size="sm"
                                disabled={actionDisabled}
                                onClick={() => {
                                    upload.mutate(
                                        {
                                            id: summary.id,
                                            destination: 'webhook',
                                        },
                                        {
                                            onSuccess: (result) => {
                                                setUploadResult(result)
                                            },
                                        }
                                    )
                                }}
                            >
                                <Send aria-hidden />
                                Send webhook
                            </Button>
                        </span>
                    </span>
                )
            },
        },
    ]

    return (
        <PageFrame>
            <PageHeader
                title="Diagnostics bundles"
                description="Redacted snapshots of this platform — versions, health, recent errors, deployments and activity — collected under one support reference you can hand to support. A bundle is what was true at collection time, never live state."
                actions={
                    <Button
                        variant="secondary"
                        onClick={() => {
                            void query.refetch()
                        }}
                        loading={query.isFetching}
                        disabled={busy}
                    >
                        <RefreshCw aria-hidden />
                        Refresh
                    </Button>
                }
            />

            <Panel
                title="Collect a diagnostics bundle"
                description="Collection reads the platform's own facts and seals them in one gzip archive with a manifest. Secrets are redacted by the collector; the bundle is still sensitive operational detail, so treat downloads as internal."
                padded
            >
                <div className="flex flex-wrap items-center gap-3">
                    <Button
                        onClick={() => {
                            collect.mutate(undefined, {
                                onSuccess: (data) => {
                                    setFresh(data)
                                    setSelectedId(data.summary.id)
                                    setUploadResult(null)
                                },
                            })
                        }}
                        loading={collect.pending}
                        disabled={!canManage || collect.pending}
                    >
                        <FileSearch aria-hidden />
                        Collect diagnostics bundle
                    </Button>
                    {canManage ? null : (
                        <span className="text-muted-foreground text-sm">
                            Collecting a bundle needs the settings:manage
                            capability.
                        </span>
                    )}
                </div>
                {fresh === null ? null : (
                    <div className="mt-4 flex flex-wrap items-center gap-3">
                        <span className="text-sm font-medium">
                            {supportReferenceLabel(
                                fresh.bundle.supportReference
                            )}
                        </span>
                        <span className="font-mono text-lg font-semibold">
                            {fresh.bundle.supportReference}
                        </span>
                        <CopyButton
                            value={fresh.bundle.supportReference}
                            label="support reference"
                        />
                        <span className="text-muted-foreground text-sm">
                            Quote this reference to support; it names exactly
                            this bundle in the history below.
                        </span>
                    </div>
                )}
            </Panel>

            {uploadResult === null ? null : (
                <InlineAlert
                    tone={
                        uploadResult.status === 'uploaded'
                            ? 'info'
                            : uploadResult.status === 'failed'
                              ? 'danger'
                              : 'warn'
                    }
                    title={`Upload to ${uploadDestinationLabel(uploadResult.destination)}`}
                >
                    {uploadResultSentence(uploadResult)}{' '}
                    <span className="text-xs">
                        Attempted at <Time value={uploadResult.attemptedAt} />.
                    </span>
                </InlineAlert>
            )}

            {query.isError && query.data === undefined ? (
                <ReadError
                    what="diagnostics bundles"
                    onRetry={() => {
                        void query.refetch()
                    }}
                />
            ) : query.data === undefined ? (
                <Panel padded>
                    <p className="text-muted-foreground text-sm">
                        Reading diagnostics bundles…
                    </p>
                </Panel>
            ) : (
                <>
                    <Panel
                        title="Bundle history"
                        description="Newest first. Each row is a stored collection: its sections, size and latest upload state. View opens the bundle; Download and the upload actions act on the stored archive."
                    >
                        <DataTable
                            caption="Diagnostics bundles"
                            rows={summaries}
                            getRowId={(summary) => summary.id}
                            columns={columns}
                            loading={query.isLoading}
                            empty={
                                <EmptyState
                                    title="No bundles yet"
                                    hint="Collect the first diagnostics bundle to record this platform's state under a support reference."
                                />
                            }
                        />
                    </Panel>

                    <BundleSectionsPanel
                        bundle={bundle}
                        summary={selectedSummary}
                        loading={detail.isLoading}
                    />

                    <TriagePanel bundle={bundle} />
                </>
            )}
        </PageFrame>
    )
}

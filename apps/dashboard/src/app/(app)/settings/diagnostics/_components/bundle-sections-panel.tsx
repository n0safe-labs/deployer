'use client'

import type {
    DiagnosticBundle,
    DiagnosticBundleSummary,
    DiagnosticSectionSummary,
} from '@deployer/bff-contracts/modules/diagnostics'
import {
    Bytes,
    DataTable,
    EmptyState,
    InlineAlert,
    KeyValueList,
    Num,
    Panel,
    StatusMark,
    Time,
    type DataTableColumn,
} from '@deployer/ui/dashboard'

import {
    diagnosticBundleTitle,
    manifestFacts,
    sectionLabel,
    sectionStatusMark,
    uploadDestinationLabel,
    uploadStateSentence,
    uploadStatusMark,
} from '@/domains/diagnostics/model'

const sectionColumns: DataTableColumn<DiagnosticSectionSummary>[] = [
    {
        id: 'section',
        header: 'Section',
        primary: true,
        cell: (section) => (
            <span className="flex flex-col gap-0.5">
                <span className="font-medium">{sectionLabel(section.id)}</span>
                <span className="text-muted-foreground font-mono text-xs">
                    {section.id}
                </span>
            </span>
        ),
    },
    {
        id: 'status',
        header: 'Status',
        cell: (section) => {
            const mark = sectionStatusMark(section.status)
            return <StatusMark tone={mark.tone} word={mark.word} />
        },
    },
    {
        id: 'reason',
        header: 'Reason',
        cell: (section) => section.reason ?? '—',
    },
    {
        id: 'entries',
        header: 'Entries',
        align: 'end',
        cell: (section) => <Num value={section.entries} />,
    },
    {
        id: 'size',
        header: 'Size',
        align: 'end',
        cell: (section) => <Bytes value={section.byteSize} />,
    },
]

/**
 * The selected bundle's sections and archive facts.
 *
 * Section rows come from the bundle when it is open, else from the summary
 * the history selected — a failed bundle has no openable archive, but its
 * section outcomes and failure sentence are still the stored facts.
 */
export function BundleSectionsPanel({
    bundle,
    summary,
    loading,
}: {
    bundle: DiagnosticBundle | null
    summary: DiagnosticBundleSummary | null
    loading: boolean
}) {
    const sections = bundle?.sections ?? summary?.sections ?? []
    const facts = bundle === null ? null : manifestFacts(bundle)
    const uploadMark =
        bundle === null ? null : uploadStatusMark(bundle.upload.status)

    return (
        <Panel
            title={
                summary === null
                    ? 'Bundle sections'
                    : diagnosticBundleTitle(summary)
            }
            description="What each section contributed when this bundle was collected, and the facts its manifest states."
        >
            {summary?.status === 'failed' ? (
                <div className="p-4">
                    <InlineAlert
                        tone="danger"
                        title="This bundle failed to collect"
                    >
                        {summary.error ??
                            'The collection failed before an archive was stored.'}
                    </InlineAlert>
                </div>
            ) : null}

            {sections.length === 0 ? (
                loading ? (
                    <div className="p-4">
                        <p className="text-muted-foreground text-sm">
                            Reading bundle…
                        </p>
                    </div>
                ) : (
                    <EmptyState
                        title="No bundle selected"
                        hint="Collect a bundle or select one from history to inspect its sections."
                    />
                )
            ) : (
                <>
                    <DataTable
                        caption="Diagnostics bundle sections"
                        rows={sections}
                        getRowId={(section) => section.id}
                        columns={sectionColumns}
                    />
                    {bundle === null ||
                    facts === null ||
                    uploadMark === null ? null : (
                        <div className="border-t p-4">
                            <KeyValueList
                                items={[
                                    {
                                        label: 'Support reference',
                                        value: (
                                            <span className="font-mono">
                                                {bundle.supportReference}
                                            </span>
                                        ),
                                    },
                                    {
                                        label: 'Created',
                                        value: (
                                            <Time value={bundle.createdAt} />
                                        ),
                                    },
                                    {
                                        label: 'Created by',
                                        value:
                                            bundle.createdByLabel ??
                                            bundle.createdBy,
                                    },
                                    {
                                        label: 'Schema version',
                                        value: `v${String(facts.schemaVersion)}`,
                                    },
                                    {
                                        label: 'Archive size',
                                        value: (
                                            <Bytes value={facts.totalBytes} />
                                        ),
                                    },
                                    {
                                        label: 'Files',
                                        value: <Num value={facts.fileCount} />,
                                    },
                                    {
                                        label: 'Upload',
                                        value: (
                                            <span className="flex flex-col gap-1">
                                                <span className="flex flex-wrap items-center gap-2">
                                                    <StatusMark
                                                        tone={uploadMark.tone}
                                                        word={uploadMark.word}
                                                    />
                                                    <span className="text-muted-foreground text-xs">
                                                        {uploadDestinationLabel(
                                                            bundle.upload
                                                                .destination
                                                        )}
                                                        {bundle.upload
                                                            .attemptedAt ===
                                                        null
                                                            ? ''
                                                            : ' · '}
                                                        {bundle.upload
                                                            .attemptedAt ===
                                                        null ? null : (
                                                            <Time
                                                                value={
                                                                    bundle
                                                                        .upload
                                                                        .attemptedAt
                                                                }
                                                            />
                                                        )}
                                                    </span>
                                                </span>
                                                <span className="text-muted-foreground text-sm">
                                                    {uploadStateSentence(
                                                        bundle.upload
                                                    )}
                                                </span>
                                            </span>
                                        ),
                                    },
                                ]}
                            />
                        </div>
                    )}
                </>
            )}
        </Panel>
    )
}

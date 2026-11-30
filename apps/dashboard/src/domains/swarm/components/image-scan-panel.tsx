'use client'

import { useState } from 'react'

import { PreviewBadge } from '@/mocks/preview-note'

import {
    Badge,
    Bytes,
    Button,
    CountBadge,
    DataTable,
    EmptyState,
    Panel,
    ProgressBar,
    ReadError,
    SegmentedControl,
    StatusMark,
    Time,
    VisuallyHidden,
} from '@deployer/ui/dashboard'

import { useImageScan, useScanNow } from '../hooks'
import type { Vulnerability } from '../mock-data'
import { SEVERITIES, countBySeverity, severityMark, type Severity } from '../model'

type Filter = 'all' | Severity

/**
 * Security scan of one image: findings by severity, each with the package, the installed and
 * fixed versions and its CVE id, a "Scan now" button, and the image's layers.
 *
 * Preview data (the scanner is not wired to the BFF yet). Mount it on any image screen:
 * `<ImageScanPanel imageId={image.id} imageName={`${image.name}:${image.tag}`} />`.
 */
export function ImageScanPanel({
    imageId,
    imageName,
}: {
    imageId: string
    imageName: string
}) {
    const scan = useImageScan(imageId)
    const now = useScanNow(imageId)
    const [filter, setFilter] = useState<Filter>('all')
    const data = scan.data

    if (scan.isError && !data) {
        return <ReadError what="the scan results" onRetry={() => void scan.refetch()} />
    }

    const counts = countBySeverity(data?.vulnerabilities ?? [])
    const rows = (data?.vulnerabilities ?? []).filter(
        (vulnerability) => filter === 'all' || vulnerability.severity === filter
    )

    return (
        <div className="space-y-6">
            <Panel
                title="Vulnerabilities"
                description={`Known issues in the packages of ${imageName}.`}
                actions={
                    <div className="flex flex-wrap items-center gap-2">
                        <PreviewBadge />
                        <Button variant="secondary" loading={now.scanning} onClick={now.start}>
                            Scan now
                        </Button>
                    </div>
                }
            >
                <div className="border-border space-y-3 border-b px-4 py-3">
                    {now.progress !== null ? (
                        <ProgressBar label={`Scanning ${imageName}`} value={now.progress} showValue />
                    ) : (
                        <p className="text-muted-foreground text-sm">
                            {data ? (
                                <>
                                    Last scanned <Time value={new Date(data.scannedAt).toISOString()} />.
                                </>
                            ) : (
                                'Reading the last scan'
                            )}
                        </p>
                    )}
                    <ul className="flex flex-wrap items-center gap-x-6 gap-y-2" aria-label="Findings by severity">
                        {SEVERITIES.map((severity) => (
                            <li key={severity} className="flex items-center gap-2">
                                <StatusMark {...severityMark(severity)} />
                                <CountBadge count={data ? counts[severity] : undefined} />
                            </li>
                        ))}
                    </ul>
                </div>
                <DataTable
                    caption={`Vulnerabilities in ${imageName}`}
                    rows={rows}
                    getRowId={(vulnerability) => vulnerability.id}
                    maxHeight="none"
                    columns={[
                        {
                            id: 'cve',
                            header: 'CVE',
                            primary: true,
                            cell: (vulnerability: Vulnerability) => (
                                <a
                                    href={`https://nvd.nist.gov/vuln/detail/${vulnerability.cve}`}
                                    target="_blank"
                                    rel="noreferrer"
                                    className="text-primary font-mono text-xs hover:underline"
                                >
                                    {vulnerability.cve}
                                    <VisuallyHidden> (opens the National Vulnerability Database)</VisuallyHidden>
                                </a>
                            ),
                        },
                        {
                            id: 'severity',
                            header: 'Severity',
                            cell: (vulnerability) => <StatusMark {...severityMark(vulnerability.severity)} />,
                        },
                        {
                            id: 'package',
                            header: 'Package',
                            cell: (vulnerability) => (
                                <span className="font-mono text-xs">{vulnerability.packageName}</span>
                            ),
                        },
                        {
                            id: 'installed',
                            header: 'Installed',
                            hideBelow: 'sm',
                            cell: (vulnerability) => (
                                <span className="font-mono text-xs">{vulnerability.installed}</span>
                            ),
                        },
                        {
                            id: 'fixed',
                            header: 'Fixed in',
                            cell: (vulnerability) =>
                                vulnerability.fixedIn === null ? (
                                    <Badge>No fix yet</Badge>
                                ) : (
                                    <span className="font-mono text-xs">{vulnerability.fixedIn}</span>
                                ),
                        },
                        {
                            id: 'title',
                            header: 'Summary',
                            hideBelow: 'lg',
                            cell: (vulnerability) => vulnerability.title,
                        },
                    ]}
                    toolbar={
                        <SegmentedControl
                            aria-label="Severity"
                            size="sm"
                            value={filter}
                            onValueChange={(next) => setFilter(next as Filter)}
                            options={[
                                { value: 'all', label: 'All' },
                                ...SEVERITIES.map((severity) => ({
                                    value: severity,
                                    label: severityMark(severity).word,
                                })),
                            ]}
                        />
                    }
                    loading={scan.isPending}
                    empty={
                        <EmptyState
                            title={filter === 'all' ? 'No known vulnerabilities' : 'Nothing at this severity'}
                            hint={
                                filter === 'all'
                                    ? 'The scan found no issue in this image’s packages. Scan again after the base image changes.'
                                    : 'Choose another severity to see the other findings.'
                            }
                        />
                    }
                />
            </Panel>

            <Panel
                title="Layers"
                description="Each build step and the space it adds. Large layers are where a smaller base image saves the most."
                meta={data ? `${String(data.layers.length)} layers` : undefined}
            >
                <DataTable
                    caption={`Layers of ${imageName}`}
                    rows={data?.layers ?? []}
                    getRowId={(layer) => String(layer.index)}
                    maxHeight="none"
                    loading={scan.isPending}
                    columns={[
                        {
                            id: 'index',
                            header: 'Step',
                            primary: true,
                            cell: (layer) => String(layer.index + 1),
                        },
                        {
                            id: 'command',
                            header: 'Command',
                            cell: (layer) => <span className="font-mono text-xs">{layer.command}</span>,
                        },
                        {
                            id: 'size',
                            header: 'Size',
                            align: 'end',
                            cell: (layer) =>
                                layer.sizeBytes === 0 ? 'No data' : <Bytes value={layer.sizeBytes} />,
                        },
                    ]}
                    empty={<EmptyState title="No layers" hint="The image has no history the engine can read." />}
                />
            </Panel>
        </div>
    )
}

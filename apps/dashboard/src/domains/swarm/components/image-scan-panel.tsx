'use client'

import { useEffect, useRef, useState } from 'react'

import type {
    FleetImageScanFinding,
    FleetImageScanHistoryEntry,
    FleetImageScanScannerResult,
    FleetImageScanStage,
} from '@deployer/bff-contracts'
import {
    Badge,
    Bytes,
    Button,
    CountBadge,
    DataTable,
    EmptyState,
    InlineAlert,
    NotChecked,
    Panel,
    ProgressBar,
    ReadError,
    SegmentedControl,
    StatusMark,
    Time,
    VisuallyHidden,
    type DataTableColumn,
    type Tone,
} from '@deployer/ui/dashboard'

import { useImageScan, useImageScanHistory } from '../hooks'
import {
    SEVERITIES,
    countBySeverity,
    incompleteVulnerabilityScanners,
    scannerOutcomeLine,
    severityMark,
    vulnerabilityScannerCompleted,
    type Severity,
} from '../model'

type Filter = 'all' | Severity

const STAGE_LABEL: Record<FleetImageScanStage, string> = {
    queued: 'Queued',
    'pulling-scanner': 'Pulling scanner',
    scanning: 'Scanning',
    parsing: 'Parsing',
    merging: 'Merging',
    completed: 'Completed',
    error: 'Failed',
}

const SCANNER_TONE: Record<FleetImageScanScannerResult['status'], Tone> = {
    completed: 'live',
    failed: 'fault',
    unavailable: 'idle',
    skipped: 'idle',
}

/** One findings table for the live result and for a selected stored scan. */
const FINDING_COLUMNS: readonly DataTableColumn<FleetImageScanFinding>[] = [
    {
        id: 'id',
        header: 'Advisory',
        primary: true,
        cell: (finding: FleetImageScanFinding) =>
            isCveId(finding.id) ? (
                <a
                    href={`https://nvd.nist.gov/vuln/detail/${finding.id}`}
                    target="_blank"
                    rel="noreferrer"
                    className="text-primary font-mono text-xs hover:underline"
                >
                    {finding.id}
                    <VisuallyHidden>
                        {' '}
                        (opens the National Vulnerability Database)
                    </VisuallyHidden>
                </a>
            ) : (
                <span className="font-mono text-xs">{finding.id}</span>
            ),
    },
    {
        id: 'severity',
        header: 'Severity',
        cell: (finding) => <StatusMark {...severityMark(finding.severity)} />,
    },
    {
        id: 'package',
        header: 'Package',
        cell: (finding) => (
            <span className="font-mono text-xs">{finding.packageName}</span>
        ),
    },
    {
        id: 'installed',
        header: 'Installed',
        hideBelow: 'sm',
        cell: (finding) => (
            <span className="font-mono text-xs">{finding.installed}</span>
        ),
    },
    {
        id: 'fixed',
        header: 'Fixed in',
        cell: (finding) =>
            finding.fixedIn === null ? (
                <Badge>No fix yet</Badge>
            ) : (
                <span className="font-mono text-xs">{finding.fixedIn}</span>
            ),
    },
    {
        id: 'title',
        header: 'Summary',
        hideBelow: 'lg',
        cell: (finding) => finding.title,
    },
]

function historyStatusMark(status: FleetImageScanHistoryEntry['status']): {
    tone: Tone
    word: string
} {
    return status === 'completed'
        ? { tone: 'live', word: 'Completed' }
        : { tone: 'fault', word: 'Failed' }
}

function historyScannerLine(scan: FleetImageScanHistoryEntry): string {
    const scanners = scan.summary?.scanners ?? []
    return scanners.length === 0
        ? '—'
        : scanners
              .map((result) => `${result.scanner} ${result.status}`)
              .join(' · ')
}

/** The stored summary's count is the scan's own; without one, only what the row stored is claimed. */
function historyFindingCount(scan: FleetImageScanHistoryEntry): number | null {
    if (scan.summary !== null) {
        return scan.summary.totalFindings
    }
    return scan.findings.length > 0 ? scan.findings.length : null
}

/** Only a CVE id has an NVD page; another advisory id (GHSA, …) is shown as text. */
function isCveId(id: string): boolean {
    return /^CVE-\d{4}-\d+$/i.test(id)
}

/**
 * One stored scan's summary and findings.
 *
 * A row that reports findings without storing the list says so; it is never drawn as a clean
 * image. A row with neither a summary nor findings says that too.
 */
function ScanHistoryDetail({
    scan,
    imageName,
    onClose,
}: {
    scan: FleetImageScanHistoryEntry
    imageName: string
    onClose: () => void
}) {
    const totalFindings = scan.summary?.totalFindings ?? 0
    const findingsMissing = totalFindings > 0 && scan.findings.length === 0
    const efficiency = scan.summary?.layerEfficiency ?? null
    const historyScanners = scan.summary?.scanners ?? []
    const historyProblems = incompleteVulnerabilityScanners(historyScanners)
    const historyVulnerabilityScannerRan =
        vulnerabilityScannerCompleted(historyScanners)

    return (
        <div className="border-border space-y-3 border-t px-4 py-4">
            <div className="flex flex-wrap items-start justify-between gap-2">
                <div>
                    <h3 className="text-sm font-medium">
                        Stored scan from <Time value={scan.scannedAt} />
                    </h3>
                    <p className="text-muted-foreground text-sm">
                        {scan.summary === null
                            ? 'This row has no readable summary.'
                            : `${String(totalFindings)} ${totalFindings === 1 ? 'finding' : 'findings'} from ${String(scan.summary.scanners.length)} ${scan.summary.scanners.length === 1 ? 'scanner' : 'scanners'}.`}
                    </p>
                </div>
                <Button variant="secondary" size="sm" onClick={onClose}>
                    Close
                </Button>
            </div>

            {scan.summary === null ? null : (
                <dl className="grid gap-3 text-sm sm:grid-cols-3">
                    <div>
                        <dt className="text-muted-foreground">Attempted</dt>
                        <dd>
                            <Time value={scan.summary.scannedAt} />
                        </dd>
                    </div>
                    <div>
                        <dt className="text-muted-foreground">Scanners</dt>
                        <dd className="font-mono text-xs">
                            {historyScannerLine(scan)}
                        </dd>
                    </div>
                    <div>
                        <dt className="text-muted-foreground">
                            Layer efficiency
                        </dt>
                        <dd>
                            {efficiency?.score == null
                                ? '—'
                                : `${String(Math.round(efficiency.score))} / 100`}
                            {efficiency?.wastedPercent == null
                                ? null
                                : ` · ${String(Math.round(efficiency.wastedPercent))}% wasted`}
                        </dd>
                    </div>
                </dl>
            )}

            {findingsMissing ? (
                <InlineAlert tone="warn" title="Findings not stored">
                    <p>
                        This row reports {String(totalFindings)} findings, but
                        the stored row did not include the list. That is not the
                        same as a clean scan.
                    </p>
                </InlineAlert>
            ) : (
                <>
                    {scan.summary !== null &&
                    (!historyVulnerabilityScannerRan ||
                        historyProblems.length > 0) ? (
                        <InlineAlert
                            tone="warn"
                            title="Scanner unavailable — not a clean result"
                        >
                            <p>
                                {historyScanners.length === 0
                                    ? 'The stored summary lists no scanner results.'
                                    : historyProblems.length > 0
                                      ? scannerOutcomeLine(historyProblems)
                                      : 'No vulnerability scanner (Trivy or Grype) completed.'}
                            </p>
                            <p>
                                {historyVulnerabilityScannerRan
                                    ? 'At least one vulnerability scanner did not complete; findings cover only the scanners that completed.'
                                    : 'No vulnerability scanner completed for this image, so this is not a clean result.'}
                            </p>
                        </InlineAlert>
                    ) : null}
                    {scan.findings.length === 0 ? (
                        <p className="text-muted-foreground text-sm">
                            {scan.summary === null
                                ? 'This row carries neither a summary nor a findings list.'
                                : !historyVulnerabilityScannerRan
                                  ? 'No findings are listed, but no vulnerability scanner completed. This is not a clean result.'
                                  : 'This scan stored no findings. It is a completed scan of the image at that time.'}
                        </p>
                    ) : (
                        <DataTable
                            caption={`Stored findings of ${imageName}`}
                            rows={scan.findings}
                            getRowId={(finding) =>
                                `${scan.id}:${finding.id}:${finding.packageName}:${finding.installed}`
                            }
                            maxHeight="none"
                            columns={FINDING_COLUMNS}
                        />
                    )}
                </>
            )}
        </div>
    )
}

/**
 * Security scan of one image: the runtime's scan stream (progress, scanner statuses and the
 * merged findings), with a rescan that asks for `forceScan: true`.
 *
 * The runtime keeps the last scan and replays it as a `complete` event while the cache is
 * fresh. When the stream sends no summary event, the panel says so: it never turns "not
 * scanned" into an empty findings table with zero severities.
 */
export function ImageScanPanel({
    imageId,
    imageName,
}: {
    imageId: string
    imageName: string
}) {
    const scan = useImageScan(imageId)
    const [filter, setFilter] = useState<Filter>('all')
    const [historyCursorStack, setHistoryCursorStack] = useState<string[]>([])
    const [selectedHistoryId, setSelectedHistoryId] = useState<string | null>(
        null
    )
    const historyCursor = historyCursorStack[historyCursorStack.length - 1]
    const history = useImageScanHistory(imageId, historyCursor)
    const historyItems = history.data?.items ?? []
    const selectedHistory =
        historyItems.find((item) => item.id === selectedHistoryId) ?? null

    // A finished scan wrote a history row; read it once, without waiting for a manual refresh.
    const lastScanStatus = useRef(scan.status)
    useEffect(() => {
        if (
            lastScanStatus.current !== 'complete' &&
            scan.status === 'complete'
        ) {
            void history.refetch()
        }
        lastScanStatus.current = scan.status
    }, [scan.status, history.refetch, history])

    const counts = countBySeverity(scan.findings)
    const rows = scan.findings.filter(
        (finding) => filter === 'all' || finding.severity === filter
    )
    const efficiency = scan.summary?.layerEfficiency ?? null
    const stage = scan.stage === null ? null : STAGE_LABEL[scan.stage]
    const hasResult = scan.summary !== null
    const scanners = scan.summary?.scanners ?? []
    // Dive measures layers, not packages: a clean claim needs Trivy or Grype to have run.
    const vulnerabilityScannerRan = vulnerabilityScannerCompleted(scanners)
    const scannerProblems = incompleteVulnerabilityScanners(scanners)
    const summaryFindings = scan.summary?.totalFindings ?? 0
    const findingsMissing =
        hasResult && summaryFindings > 0 && scan.findings.length === 0
    // Never turn a summary that claims findings into an empty "clean" table.
    const canClaimClean =
        hasResult &&
        !findingsMissing &&
        (vulnerabilityScannerRan || scan.findings.length > 0)

    return (
        <div className="space-y-6">
            <Panel
                title="Vulnerabilities"
                description={`Known issues in the packages of ${imageName}.`}
                actions={
                    <Button
                        variant="secondary"
                        loading={scan.scanning}
                        disabled={scan.denied}
                        onClick={scan.start}
                    >
                        {scan.status === 'reading'
                            ? 'Reading…'
                            : scan.scanning
                              ? 'Scanning…'
                              : hasResult || scan.lastEvent !== null
                                ? 'Scan again'
                                : 'Scan now'}
                    </Button>
                }
            >
                <div className="border-border space-y-3 border-b px-4 py-3">
                    {scan.scanning && scan.progress !== null ? (
                        <ProgressBar
                            label={`Scanning ${imageName}`}
                            value={scan.progress}
                            showValue
                        />
                    ) : null}
                    <p className="text-muted-foreground text-sm">
                        {scan.scanning ? (
                            <>
                                {stage ?? 'Scanning'}
                                {scan.message === null
                                    ? null
                                    : ` · ${scan.message}`}
                            </>
                        ) : hasResult ? (
                            <>
                                {vulnerabilityScannerRan
                                    ? 'Last scanned '
                                    : 'Last attempt '}
                                {scan.summary === null ? (
                                    '—'
                                ) : (
                                    <Time value={scan.summary.scannedAt} />
                                )}
                                {scan.summary?.cached === true
                                    ? ' (cached result).'
                                    : '.'}
                            </>
                        ) : scan.status === 'denied' ? (
                            'The runtime refused this caller.'
                        ) : scan.status === 'error' ? (
                            (scan.error ??
                            scan.message ??
                            'The scan did not finish.')
                        ) : scan.status === 'not-checked' ? (
                            (scan.message ??
                            'No recent scan result is available for this image.')
                        ) : scan.status === 'complete' ? (
                            'The scan finished without a summary.'
                        ) : (
                            'Reading the last scan'
                        )}
                    </p>
                    {scan.scanning &&
                    scan.logLine !== null &&
                    scan.logLine !== scan.message ? (
                        <p className="text-muted-foreground max-h-16 overflow-hidden font-mono text-xs break-all">
                            {scan.logLine}
                        </p>
                    ) : null}
                    <ul
                        className="flex flex-wrap items-center gap-x-6 gap-y-2"
                        aria-label="Findings by severity"
                    >
                        {SEVERITIES.map((severity) => (
                            <li
                                key={severity}
                                className="flex items-center gap-2"
                            >
                                <StatusMark {...severityMark(severity)} />
                                <CountBadge
                                    count={
                                        canClaimClean
                                            ? counts[severity]
                                            : undefined
                                    }
                                />
                            </li>
                        ))}
                    </ul>
                    {scan.scannerResults.length === 0 ? null : (
                        <ul
                            className="flex flex-wrap items-center gap-x-6 gap-y-2"
                            aria-label="Scanners"
                        >
                            {scan.scannerResults.map((result) => (
                                <li
                                    key={result.scanner}
                                    className="flex items-center gap-2"
                                >
                                    <StatusMark
                                        tone={SCANNER_TONE[result.status]}
                                        word={`${result.scanner} ${result.status}`}
                                    />
                                    {result.status === 'completed' &&
                                    result.scanner !== 'dive' ? (
                                        <CountBadge count={result.findings} />
                                    ) : null}
                                </li>
                            ))}
                        </ul>
                    )}
                    {hasResult &&
                    (!vulnerabilityScannerRan || scannerProblems.length > 0) ? (
                        <InlineAlert
                            tone="warn"
                            title="Scanner unavailable — not a clean result"
                        >
                            <p>
                                {scanners.length === 0
                                    ? 'The scan summary lists no scanner results.'
                                    : scannerProblems.length > 0
                                      ? scannerOutcomeLine(scannerProblems)
                                      : 'No vulnerability scanner (Trivy or Grype) completed.'}
                            </p>
                            <p>
                                {vulnerabilityScannerRan
                                    ? 'At least one vulnerability scanner did not complete; findings cover only the scanners that completed.'
                                    : 'Neither Trivy nor Grype completed, so this image is not verified clean.'}
                            </p>
                        </InlineAlert>
                    ) : null}
                </div>

                {scan.status === 'denied' ? (
                    <EmptyState
                        title="You may not scan this image"
                        hint="The runtime refused this caller the image security scan. Sign in again, or ask an administrator for the Operator role."
                    />
                ) : scan.status === 'error' ? (
                    <div className="px-4 py-4">
                        <InlineAlert
                            tone="danger"
                            title="The scan did not finish"
                            action={
                                <Button size="sm" onClick={scan.start}>
                                    Try again
                                </Button>
                            }
                        >
                            <p>
                                {scan.error ??
                                    scan.message ??
                                    'The runtime did not report a result.'}
                            </p>
                        </InlineAlert>
                    </div>
                ) : scan.status === 'not-checked' ? (
                    <div className="px-4 py-4">
                        <InlineAlert
                            tone="warn"
                            title="No scan result"
                            action={
                                <Button size="sm" onClick={scan.start}>
                                    Scan now
                                </Button>
                            }
                        >
                            <p>
                                {scan.message ??
                                    'No recent scan result is available for this image.'}{' '}
                                This is the live scan stream. The stored scan
                                history below is separate: it lists scans the
                                runtime already recorded and never starts one.
                            </p>
                            {scan.lastEvent === null ||
                            (scan.lastEvent.message === scan.message &&
                                scan.lastEvent.logLine === null) ? null : (
                                <p className="text-muted-foreground text-xs">
                                    Last event:{' '}
                                    {STAGE_LABEL[scan.lastEvent.stage]} ·{' '}
                                    {scan.lastEvent.message}
                                    {scan.lastEvent.logLine === null
                                        ? null
                                        : ` — ${scan.lastEvent.logLine}`}
                                </p>
                            )}
                        </InlineAlert>
                    </div>
                ) : (
                    <DataTable
                        caption={`Vulnerabilities in ${imageName}`}
                        rows={rows}
                        getRowId={(finding) =>
                            `${finding.id}:${finding.packageName}:${finding.installed}`
                        }
                        maxHeight="none"
                        loading={scan.scanning && !hasResult}
                        columns={FINDING_COLUMNS}
                        toolbar={
                            <SegmentedControl
                                aria-label="Severity"
                                size="sm"
                                value={filter}
                                onValueChange={(next) => {
                                    setFilter(next as Filter)
                                }}
                                options={[
                                    { value: 'all', label: 'All' },
                                    ...SEVERITIES.map((severity) => ({
                                        value: severity,
                                        label: severityMark(severity).word,
                                    })),
                                ]}
                            />
                        }
                        empty={
                            <EmptyState
                                title={
                                    !hasResult
                                        ? 'No scan result'
                                        : findingsMissing
                                          ? 'Findings not listed'
                                          : !canClaimClean
                                            ? 'No scanner produced a result'
                                            : filter === 'all'
                                              ? 'No known vulnerabilities'
                                              : 'Nothing at this severity'
                                }
                                hint={
                                    !hasResult
                                        ? 'The stream ended before a scan result. Run a scan to see findings.'
                                        : findingsMissing
                                          ? `The scan reported ${String(summaryFindings)} findings but the stream did not list them. Scan again to fetch the result.`
                                          : !canClaimClean
                                            ? 'The scan finished, but neither Trivy nor Grype completed. This is not the same as a clean image.'
                                            : filter === 'all'
                                              ? 'This scan found no issue in the image’s packages. Scan again after the base image changes.'
                                              : 'Choose another severity to see the other findings.'
                                }
                            />
                        }
                    />
                )}
            </Panel>

            <Panel
                title="Scan history"
                description="Scans the runtime stored for this image, newest first."
                actions={
                    history.data === undefined ? null : (
                        <span className="text-muted-foreground text-sm">
                            {historyItems.length} on this page
                        </span>
                    )
                }
            >
                <DataTable<FleetImageScanHistoryEntry>
                    caption={`Stored scans of ${imageName}`}
                    rows={historyItems}
                    getRowId={(storedScan) => storedScan.id}
                    maxHeight="none"
                    loading={history.isPending}
                    error={
                        history.isError && history.data === undefined ? (
                            <ReadError
                                what="the scan history"
                                onRetry={() => void history.refetch()}
                            />
                        ) : undefined
                    }
                    notChecked={
                        history.data?.notChecked.includes('scan') ? (
                            <NotChecked
                                sources={['the scan history']}
                                onRetry={() => void history.refetch()}
                            />
                        ) : undefined
                    }
                    onRowClick={(storedScan) => {
                        setSelectedHistoryId(storedScan.id)
                    }}
                    columns={[
                        {
                            id: 'scannedAt',
                            header: 'Scanned',
                            primary: true,
                            cell: (storedScan) => (
                                <button
                                    type="button"
                                    className="text-left font-medium hover:underline"
                                    onClick={() => {
                                        setSelectedHistoryId(storedScan.id)
                                    }}
                                >
                                    <Time value={storedScan.scannedAt} />
                                </button>
                            ),
                        },
                        {
                            id: 'status',
                            header: 'Status',
                            cell: (storedScan) => (
                                <StatusMark
                                    {...historyStatusMark(storedScan.status)}
                                />
                            ),
                        },
                        {
                            id: 'scanners',
                            header: 'Scanners',
                            hideBelow: 'sm',
                            cell: (storedScan) => (
                                <span className="text-muted-foreground font-mono text-xs">
                                    {historyScannerLine(storedScan)}
                                </span>
                            ),
                        },
                        {
                            id: 'findings',
                            header: 'Findings',
                            align: 'end',
                            cell: (storedScan) => {
                                const count = historyFindingCount(storedScan)
                                return count === null ? (
                                    <span className="text-muted-foreground">
                                        —
                                    </span>
                                ) : (
                                    <CountBadge count={count} />
                                )
                            },
                        },
                        {
                            id: 'hash',
                            header: 'Scan hash',
                            hideBelow: 'lg',
                            cell: (storedScan) => (
                                <span className="text-muted-foreground font-mono text-xs">
                                    {storedScan.scanHash.slice(0, 12)}
                                </span>
                            ),
                        },
                    ]}
                    empty={
                        <EmptyState
                            title="No scan history"
                            hint="The runtime stores a scan when one completes. Run a scan to add the first entry; this view never invents older ones."
                        />
                    }
                    footer={
                        <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-2">
                            <Button
                                variant="secondary"
                                size="sm"
                                disabled={
                                    historyCursorStack.length === 0 ||
                                    history.isFetching
                                }
                                onClick={() => {
                                    setHistoryCursorStack((stack) =>
                                        stack.slice(0, -1)
                                    )
                                }}
                            >
                                Newer scans
                            </Button>
                            <Button
                                variant="secondary"
                                size="sm"
                                disabled={
                                    history.data?.nextCursor == null ||
                                    history.isFetching
                                }
                                onClick={() => {
                                    const next = history.data?.nextCursor
                                    if (next !== null && next !== undefined) {
                                        setHistoryCursorStack((stack) => [
                                            ...stack,
                                            next,
                                        ])
                                    }
                                }}
                            >
                                Older scans
                            </Button>
                        </div>
                    }
                />
                {selectedHistory === null ? null : (
                    <ScanHistoryDetail
                        scan={selectedHistory}
                        imageName={imageName}
                        onClose={() => {
                            setSelectedHistoryId(null)
                        }}
                    />
                )}
            </Panel>

            {efficiency === null ? null : (
                <Panel
                    title="Layer efficiency"
                    description="Dive's estimate of wasted space in this image."
                >
                    <dl className="grid gap-4 px-4 py-3 sm:grid-cols-3">
                        <div>
                            <dt className="text-muted-foreground text-sm">
                                Efficiency score
                            </dt>
                            <dd className="font-medium">
                                {efficiency.score === null
                                    ? '—'
                                    : `${String(Math.round(efficiency.score))} / 100`}
                            </dd>
                        </div>
                        <div>
                            <dt className="text-muted-foreground text-sm">
                                Estimated waste
                            </dt>
                            <dd className="font-medium">
                                {efficiency.wastedBytes === null ? (
                                    '—'
                                ) : (
                                    <Bytes value={efficiency.wastedBytes} />
                                )}
                                {efficiency.wastedPercent === null
                                    ? null
                                    : ` (${String(Math.round(efficiency.wastedPercent))}%)`}
                            </dd>
                        </div>
                        <div>
                            <dt className="text-muted-foreground text-sm">
                                Attempted
                            </dt>
                            <dd className="font-medium">
                                {scan.summary === null ? (
                                    '—'
                                ) : (
                                    <Time value={scan.summary.scannedAt} />
                                )}
                            </dd>
                        </div>
                    </dl>
                    {efficiency.notes.length === 0 ? null : (
                        <ul className="border-border space-y-1 border-t px-4 py-3 text-sm">
                            {efficiency.notes.map((note, index) => (
                                <li key={`${String(index)}:${note}`}>{note}</li>
                            ))}
                        </ul>
                    )}
                </Panel>
            )}
        </div>
    )
}

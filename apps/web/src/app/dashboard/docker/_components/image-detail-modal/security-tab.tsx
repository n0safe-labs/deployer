'use client'

import { Loader2, RefreshCw } from 'lucide-react'
import { useMemo, useState } from 'react'

import { Badge } from '@n0safe-labs/ui/components/shadcn/badge'
import { Button } from '@n0safe-labs/ui/components/shadcn/button'

import { isDefinedORPCError, getErrorMessage } from '@/lib/orpc/typed-errors'

import { useOnDepsChange } from '../../_hooks/use-on-deps-change'
import {
    DockerImageSecurityFlow,
    type DockerImageSecurityFlowStage,
} from '../docker-image-security-flow'

import { SecurityLogsPane } from './security-logs-pane'
import { SecurityResultsPane } from './security-results-pane'

import type { ImageScanSession } from './use-image-scan-session'

interface SecurityTabProps {
    session: ImageScanSession
    inspectError: unknown
    onRescan: () => void
}

function errorText(error: unknown): string {
    return isDefinedORPCError(error) ? getErrorMessage(error) : String(error)
}

/**
 * Security tab: the severity strip and the scan's two panes — the log the
 * scanners printed and the findings they produced. No percentage is derived
 * from log lines; a scan that has not finished simply has logs so far.
 */
export function SecurityTab({
    session,
    inspectError,
    onRescan,
}: SecurityTabProps) {
    const [stage, setStage] = useState<DockerImageSecurityFlowStage>('logs')
    const {
        effectiveScanEvents: events,
        hasCompletedScan,
        severityCounts,
        streamStatus,
    } = session

    const streamLogEvents = useMemo(
        () => events.filter((event) => event.type === 'log').slice(-160),
        [events]
    )

    // Follow the scan: logs while it runs, findings the moment it completes.
    useOnDepsChange([hasCompletedScan], () => {
        if (hasCompletedScan) setStage('results')
    })

    return (
        <div className="flex min-h-0 flex-1 flex-col gap-2">
            <div className="flex flex-wrap items-center justify-between gap-2 rounded border px-3 py-2">
                <div className="flex flex-wrap items-center gap-2">
                    <Badge
                        className="text-xs"
                        variant={
                            severityCounts.critical > 0
                                ? 'destructive'
                                : 'outline'
                        }
                    >
                        critical: {severityCounts.critical}
                    </Badge>
                    <Badge
                        className="text-xs"
                        variant={
                            severityCounts.high > 0 ? 'destructive' : 'outline'
                        }
                    >
                        high: {severityCounts.high}
                    </Badge>
                    <Badge className="text-xs" variant="outline">
                        medium: {severityCounts.medium}
                    </Badge>
                    <Badge className="text-xs" variant="outline">
                        low: {severityCounts.low}
                    </Badge>
                    <Badge
                        className="text-xs"
                        variant={
                            streamStatus === 'error'
                                ? 'destructive'
                                : streamStatus === 'streaming'
                                  ? 'default'
                                  : 'outline'
                        }
                    >
                        live updates: {streamStatus}
                    </Badge>
                </div>
                {hasCompletedScan ? (
                    <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        className="h-8 gap-1"
                        onClick={onRescan}
                    >
                        {streamStatus === 'streaming' ? (
                            <Loader2
                                aria-hidden
                                className="h-3.5 w-3.5 animate-spin"
                            />
                        ) : (
                            <RefreshCw aria-hidden className="h-3.5 w-3.5" />
                        )}
                        Rescan
                    </Button>
                ) : (
                    <Badge className="text-xs" variant="secondary">
                        Waiting for the first scan to finish
                    </Badge>
                )}
            </div>

            <DockerImageSecurityFlow
                activeStage={stage}
                onStageChange={setStage}
                logsCount={streamLogEvents.length}
                resultsCount={session.vulnerabilities.length}
                logsContent={
                    <SecurityLogsPane
                        events={events}
                        streamStatus={streamStatus}
                        hasCompletedScan={hasCompletedScan}
                    />
                }
                resultsContent={
                    <SecurityResultsPane
                        vulnerabilities={session.vulnerabilities}
                        scannerSummaries={session.scannerSummaries}
                        layerEfficiency={
                            session.effectiveScanSummary?.layerEfficiency
                        }
                    />
                }
            />

            {inspectError ? (
                <div
                    role="alert"
                    className="border-destructive/40 bg-destructive/5 text-destructive rounded border p-3 text-xs"
                >
                    Could not refresh image details: {errorText(inspectError)}
                </div>
            ) : null}
            {session.streamError ? (
                <div
                    role="alert"
                    className="border-destructive/40 bg-destructive/5 text-destructive rounded border p-3 text-xs"
                >
                    Scan updates stopped: {errorText(session.streamError)}
                </div>
            ) : null}
        </div>
    )
}

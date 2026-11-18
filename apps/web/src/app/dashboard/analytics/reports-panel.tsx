'use client'

import { Download, FileBarChart, Loader2 } from 'lucide-react'
import { useEffect, useState } from 'react'
import { toast } from 'sonner'

import { Badge } from '@n0safe-labs/ui/components/shadcn/badge'
import { Button } from '@n0safe-labs/ui/components/shadcn/button'
import {
    Card,
    CardContent,
    CardDescription,
    CardHeader,
    CardTitle,
} from '@n0safe-labs/ui/components/shadcn/card'
import { Input } from '@n0safe-labs/ui/components/shadcn/input'
import { Label } from '@n0safe-labs/ui/components/shadcn/label'
import {
    Select,
    SelectContent,
    SelectItem,
    SelectTrigger,
    SelectValue,
} from '@n0safe-labs/ui/components/shadcn/select'

import { useDownloadReport, useGenerateReport } from '@/domains/analytics/hooks'
import { getApiUrl } from '@/lib/api-url'
import { getErrorMessage, isDefinedORPCError } from '@/lib/orpc/typed-errors'

import { RelativeTime } from '../_components/relative-time'

import { CardBody, DataSourceBadge } from './_components/card-states'
import { selectAnalyticsCardState } from './_utils/history-state'

export interface DeploymentReportRow {
    id: string
    name: string
    status: string
    generatedAt?: string | Date | undefined
    period: { start: string | Date; end: string | Date }
    format: string
    size?: number | undefined
}

const day = (value: string | Date): string =>
    new Date(value).toISOString().slice(0, 10)

function isoDay(offsetDays: number): string {
    const date = new Date()
    date.setDate(date.getDate() + offsetDays)
    return date.toISOString().slice(0, 10)
}

/** A stored report's bytes are served by the authenticated content route; the row is not a public link. */
async function download(
    handle: { downloadUrl: string; format: string },
    name: string
): Promise<void> {
    const response = await fetch(getApiUrl(handle.downloadUrl), {
        credentials: 'include',
    })
    if (!response.ok)
        throw new Error(
            `The report content route answered ${String(response.status)}.`
        )
    const blob = await response.blob()
    const url = URL.createObjectURL(blob)
    const anchor = document.createElement('a')
    anchor.href = url
    anchor.download = `${name.replace(/[^\w.-]+/g, '-') || 'report'}.${handle.format}`
    document.body.append(anchor)
    anchor.click()
    anchor.remove()
    URL.revokeObjectURL(url)
}

/**
 * Generated usage reports — the surface for `generateReport`, `listReports` and
 * `downloadReport`.
 *
 * The list is the only stored-report read, so an empty list means none were
 * generated, not that history is missing. A card that could not read the API
 * says so; it never renders "no history" as a feature.
 */
export function DeploymentReportsPanel({
    rows,
    loading,
    error,
    onRetry,
}: {
    rows: DeploymentReportRow[]
    loading: boolean
    error: boolean
    onRetry: () => void
}) {
    const state = selectAnalyticsCardState({
        loading,
        error,
        dataSource: loading ? undefined : 'reports',
        hasData: rows.length > 0,
    })
    const generate = useGenerateReport()
    const downloadReport = useDownloadReport()
    const [start, setStart] = useState('')
    const [end, setEnd] = useState('')
    const [format, setFormat] = useState<'json' | 'csv'>('json')
    const invalidPeriod = start !== '' && end !== '' && start > end

    // Defaults are set after mount: this app must not read the clock during render.
    useEffect(() => {
        // Deferred one microtask: two synchronous setState calls in the mount
        // effect cascade a render (react-hooks/set-state-in-effect).
        queueMicrotask(() => {
            setStart(isoDay(-7))
            setEnd(isoDay(0))
        })
    }, [])

    const create = async () => {
        if (start === '' || end === '' || start > end) return
        try {
            const result = await generate.mutateAsync({
                period: { start: new Date(start), end: new Date(end) },
                format,
            })
            toast.success(result.message || 'Report generation started')
            onRetry()
        } catch (err) {
            toast.error('Could not generate the report', {
                description: isDefinedORPCError(err)
                    ? getErrorMessage(err)
                    : err instanceof Error
                      ? err.message
                      : 'The analytics API did not answer.',
            })
        }
    }

    const fetchDownload = async (row: DeploymentReportRow) => {
        try {
            const handle = await downloadReport.mutateAsync({
                params: { reportId: row.id },
            })
            await download(handle, row.name)
        } catch (err) {
            toast.error('Could not download the report', {
                description: isDefinedORPCError(err)
                    ? getErrorMessage(err)
                    : err instanceof Error
                      ? err.message
                      : 'The download handle could not be used.',
            })
        }
    }

    return (
        <Card>
            <CardHeader className="flex flex-row items-start justify-between gap-3 pb-2">
                <div>
                    <CardTitle className="flex items-center gap-2 text-base">
                        <FileBarChart className="size-4" /> Deploy usage reports
                    </CardTitle>
                    <CardDescription>
                        Generate a report for a period, then download the stored
                        file. Downloads go through the authenticated content
                        route the API returns; there is no public link.
                    </CardDescription>
                </div>
                <DataSourceBadge source={loading ? undefined : 'reports'} />
            </CardHeader>
            <CardContent className="space-y-4">
                <div className="flex flex-wrap items-end gap-3 rounded-md border p-3">
                    <div className="grid gap-1.5">
                        <Label htmlFor="report-start">Start</Label>
                        <Input
                            id="report-start"
                            type="date"
                            value={start}
                            onChange={(event) => {
                                setStart(event.target.value)
                            }}
                        />
                    </div>
                    <div className="grid gap-1.5">
                        <Label htmlFor="report-end">End</Label>
                        <Input
                            id="report-end"
                            type="date"
                            value={end}
                            onChange={(event) => {
                                setEnd(event.target.value)
                            }}
                        />
                    </div>
                    <div className="grid gap-1.5">
                        <Label htmlFor="report-format">Format</Label>
                        <Select
                            value={format}
                            onValueChange={(value) => {
                                setFormat(value === 'csv' ? 'csv' : 'json')
                            }}
                        >
                            <SelectTrigger id="report-format" className="w-28">
                                <SelectValue />
                            </SelectTrigger>
                            <SelectContent>
                                <SelectItem value="json">JSON</SelectItem>
                                <SelectItem value="csv">CSV</SelectItem>
                            </SelectContent>
                        </Select>
                    </div>
                    <Button
                        type="button"
                        size="sm"
                        disabled={
                            generate.isPending ||
                            start === '' ||
                            end === '' ||
                            invalidPeriod
                        }
                        onClick={() => {
                            void create()
                        }}
                    >
                        {generate.isPending ? (
                            <Loader2 className="mr-1.5 size-4 animate-spin" />
                        ) : null}
                        Generate report
                    </Button>
                    {invalidPeriod ? (
                        <p className="text-destructive text-xs" role="alert">
                            The end date must not be before the start date.
                        </p>
                    ) : null}
                </div>

                <CardBody
                    loading={state === 'loading'}
                    error={state === 'error'}
                    onRetry={onRetry}
                    empty={state === 'empty' || state === 'not-recorded'}
                    height="h-40"
                    emptyText="No usage reports have been generated yet. Pick a period above and generate the first one."
                    emptyAction={
                        <Button size="sm" variant="outline" onClick={onRetry}>
                            Check again
                        </Button>
                    }
                >
                    <ul className="divide-border/50 divide-y">
                        {rows.map((row) => (
                            <li
                                key={row.id}
                                className="flex flex-wrap items-center justify-between gap-2 py-2"
                            >
                                <div className="min-w-0">
                                    <p className="truncate text-sm font-medium">
                                        {row.name}
                                    </p>
                                    <p className="text-muted-foreground text-xs tabular-nums">
                                        {day(row.period.start)} →{' '}
                                        {day(row.period.end)} · {row.format}
                                        {row.size === undefined
                                            ? ''
                                            : ` · ${String(row.size)} B`}
                                    </p>
                                </div>
                                <span className="flex shrink-0 items-center gap-2">
                                    {row.generatedAt === undefined ? null : (
                                        <span className="text-muted-foreground text-xs">
                                            <RelativeTime
                                                value={row.generatedAt}
                                            />
                                        </span>
                                    )}
                                    <Badge variant="outline">
                                        {row.status}
                                    </Badge>
                                    <Button
                                        type="button"
                                        size="sm"
                                        variant="outline"
                                        disabled={
                                            row.status !== 'completed' ||
                                            downloadReport.isPending
                                        }
                                        onClick={() => {
                                            void fetchDownload(row)
                                        }}
                                        title={
                                            row.status === 'completed'
                                                ? 'Download the stored file'
                                                : 'Only a completed report can be downloaded'
                                        }
                                    >
                                        <Download className="mr-1 size-3.5" />
                                        Download
                                    </Button>
                                </span>
                            </li>
                        ))}
                    </ul>
                </CardBody>
            </CardContent>
        </Card>
    )
}

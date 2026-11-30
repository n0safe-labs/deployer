'use client'

import { Download, Pause, Play } from 'lucide-react'
import { useServiceRoute } from '../_components/params'
import { useMemo, useState } from 'react'

import { useServiceLogStream } from '@/domains/service-runtime/hooks'
import {
    formatLogClock,
    logsToText,
    type RuntimeLogLevel,
    type RuntimeLogSource,
} from '@/domains/service-runtime/logs-mock'
import { PreviewBadge, PreviewNote } from '@/mocks/preview-note'

import {
    Button,
    LogViewer,
    Panel,
    SearchInput,
    SegmentedControl,
    StatusMark,
    type LogLine,
} from '@deployer/ui/dashboard'

import { ServiceFrame } from '../_components/service-frame'

type LevelFilter = 'all' | RuntimeLogLevel
type SourceFilter = 'all' | RuntimeLogSource

function download(name: string, text: string) {
    const url = URL.createObjectURL(new Blob([text], { type: 'text/plain;charset=utf-8' }))
    const anchor = document.createElement('a')
    anchor.href = url
    anchor.download = name
    document.body.append(anchor)
    anchor.click()
    anchor.remove()
    URL.revokeObjectURL(url)
}

function LogsPanel({ serviceId, serviceName }: { serviceId: string; serviceName: string }) {
    const { entries, paused, setPaused } = useServiceLogStream(serviceId)
    const [level, setLevel] = useState<LevelFilter>('all')
    const [source, setSource] = useState<SourceFilter>('all')
    const [query, setQuery] = useState('')

    const filtered = useMemo(() => {
        const needle = query.trim().toLowerCase()
        return entries.filter(
            (entry) =>
                (level === 'all' || entry.level === level) &&
                (source === 'all' || entry.source === source) &&
                (needle === '' || entry.text.toLowerCase().includes(needle))
        )
    }, [entries, level, source, query])

    const lines = useMemo<LogLine[]>(
        () =>
            filtered.map((entry) => ({
                id: entry.id,
                at: formatLogClock(entry.at),
                level: entry.level,
                text: entry.source === 'stderr' ? `[stderr] ${entry.text}` : entry.text,
            })),
        [filtered]
    )

    const filtering = level !== 'all' || source !== 'all' || query.trim() !== ''

    return (
        <Panel
            title="Live output"
            meta={
                paused ? (
                    <StatusMark tone="idle" word="Paused" />
                ) : (
                    <StatusMark tone="live" word="Streaming" />
                )
            }
            actions={
                <div className="flex flex-wrap items-center gap-2">
                    <PreviewBadge />
                    <Button
                        iconStart={paused ? <Play aria-hidden /> : <Pause aria-hidden />}
                        onClick={() => {
                            setPaused(!paused)
                        }}
                    >
                        {paused ? 'Resume' : 'Pause'}
                    </Button>
                    <Button
                        iconStart={<Download aria-hidden />}
                        disabled={filtered.length === 0}
                        onClick={() => {
                            download(
                                `${serviceName}-logs-${new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-')}.txt`,
                                logsToText(filtered)
                            )
                        }}
                    >
                        Download
                    </Button>
                </div>
            }
        >
            <div className="border-border flex flex-wrap items-center gap-3 border-b px-4 py-3">
                <SearchInput
                    className="w-full sm:max-w-xs"
                    aria-label="Search logs"
                    placeholder="Search log lines"
                    value={query}
                    onValueChange={setQuery}
                    debounceMs={200}
                />
                <SegmentedControl
                    aria-label="Log level"
                    size="sm"
                    value={level}
                    onValueChange={(next) => {
                        setLevel(next as LevelFilter)
                    }}
                    options={[
                        { value: 'all', label: 'All' },
                        { value: 'info', label: 'Info' },
                        { value: 'warn', label: 'Warnings' },
                        { value: 'error', label: 'Errors' },
                    ]}
                />
                <SegmentedControl
                    aria-label="Output stream"
                    size="sm"
                    value={source}
                    onValueChange={(next) => {
                        setSource(next as SourceFilter)
                    }}
                    options={[
                        { value: 'all', label: 'All streams' },
                        { value: 'stdout', label: 'stdout' },
                        { value: 'stderr', label: 'stderr' },
                    ]}
                />
            </div>
            <LogViewer
                label={`Logs of ${serviceName}`}
                lines={lines}
                query={query.trim()}
                lineNumbers
                className="rounded-none border-0"
                emptyLabel={
                    filtering
                        ? 'No line matches these filters. Widen the level or stream, or clear the search.'
                        : 'No output yet. New lines appear here as the service writes them.'
                }
            />
        </Panel>
    )
}

export default function ServiceLogsPage() {
    const { serviceId } = useServiceRoute()
    return (
        <ServiceFrame>
            {(service) => (
                <>
                    <PreviewNote what="The log lines" />
                    <LogsPanel serviceId={serviceId} serviceName={service.name} />
                </>
            )}
        </ServiceFrame>
    )
}

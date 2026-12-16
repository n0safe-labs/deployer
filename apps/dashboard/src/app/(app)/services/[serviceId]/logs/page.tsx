'use client'

import { Download, Pause, Play } from 'lucide-react'
import { useMemo, useState } from 'react'

import {
    Button,
    InlineAlert,
    LogViewer,
    Panel,
    SearchInput,
    SegmentedControl,
    Select,
    StatusMark,
    type LogLine,
} from '@deployer/ui/dashboard'

import {
    useServiceLogStream,
    type ServiceLogWindow,
} from '@/domains/service-config/hooks/observability-hooks'
import {
    filterLogLinesByNode,
    logLineNodeLabel,
    logNodeOptions,
    logStreamStatus,
} from '@/domains/service-config/models/observability-logs.model'
import { AppLink } from '@/lib/nav/app-link'
import { Logs } from '@/routes'

import { useServiceRoute } from '../_components/params'
import { ServiceFrame } from '../_components/service-frame'

type LevelFilter = 'all' | 'info' | 'warn' | 'error'
type SourceFilter = 'all' | 'stdout' | 'stderr'

function clock(at: string): string {
    const date = new Date(at)
    const pad = (value: number, size = 2) => String(value).padStart(size, '0')
    return `${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}.${pad(date.getMilliseconds(), 3)}`
}

function linesToText(lines: ServiceLogWindow['lines']): string {
    return `${lines
        .map(
            (line) =>
                `${line.at} ${line.level.toUpperCase().padEnd(5)} ${line.containerName} ${line.stream} ${line.text}`
        )
        .join('\n')}\n`
}

function download(name: string, text: string) {
    const url = URL.createObjectURL(
        new Blob([text], { type: 'text/plain;charset=utf-8' })
    )
    const anchor = document.createElement('a')
    anchor.href = url
    anchor.download = name
    document.body.append(anchor)
    anchor.click()
    anchor.remove()
    URL.revokeObjectURL(url)
}

function LogsPanel({
    serviceId,
    serviceName,
}: {
    serviceId: string
    serviceName: string
}) {
    const logs = useServiceLogStream(serviceId)
    const [level, setLevel] = useState<LevelFilter>('all')
    const [source, setSource] = useState<SourceFilter>('all')
    const [nodeId, setNodeId] = useState('')
    const [query, setQuery] = useState('')
    const nodeOptions = useMemo(
        () => [
            { value: '', label: 'All nodes' },
            ...logNodeOptions(logs.lines),
        ],
        [logs.lines]
    )

    const filtered = useMemo(() => {
        const needle = query.trim().toLowerCase()
        return filterLogLinesByNode(logs.lines, nodeId).filter(
            (line) =>
                (level === 'all' || line.level === level) &&
                (source === 'all' || line.stream === source) &&
                (needle === '' || line.text.toLowerCase().includes(needle))
        )
    }, [logs.lines, level, source, nodeId, query])

    const lines = useMemo<LogLine[]>(
        () =>
            filtered.map((line) => ({
                id: line.id,
                at: clock(line.at),
                level: line.level,
                text: `${
                    logLineNodeLabel(line) === null
                        ? ''
                        : `[${logLineNodeLabel(line) ?? ''}] `
                }${logs.containers.length > 1 ? `[${line.containerName}] ` : ''}${line.text}`,
            })),
        [filtered, logs.containers.length]
    )

    const filtering =
        level !== 'all' ||
        source !== 'all' ||
        nodeId !== '' ||
        query.trim() !== ''
    const unavailable = [...logs.notChecked, ...logs.denied]
    const streamStatus = logStreamStatus({
        paused: logs.paused,
        streaming: logs.streaming,
        retrying: logs.retrying,
        error: logs.error,
    })

    return (
        <Panel
            title="Live output"
            meta={
                <StatusMark tone={streamStatus.tone} word={streamStatus.word} />
            }
            actions={
                <div className="flex flex-wrap items-center gap-2">
                    <Button
                        variant="quiet"
                        disabled={!logs.hasOlder}
                        loading={logs.loadingOlder}
                        onClick={logs.loadOlder}
                    >
                        Load older
                    </Button>
                    <Button
                        iconStart={
                            logs.paused ? (
                                <Play aria-hidden />
                            ) : (
                                <Pause aria-hidden />
                            )
                        }
                        onClick={() => {
                            logs.setPaused(!logs.paused)
                        }}
                    >
                        {logs.paused ? 'Resume' : 'Pause'}
                    </Button>
                    <Button
                        iconStart={<Download aria-hidden />}
                        disabled={filtered.length === 0}
                        onClick={() => {
                            download(
                                `${serviceName}-logs-${new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-')}.txt`,
                                linesToText(filtered)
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
                <Select
                    value={nodeId}
                    onValueChange={(next) => {
                        setNodeId(next)
                    }}
                    options={nodeOptions}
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
            <p className="text-muted-foreground border-border border-b px-4 py-2 text-xs">
                The newest lines are tailed live from the containers; older
                lines are read from the runtime&apos;s persisted log store, so a
                line survives the replica that wrote it.
                {logs.retentionFrom !== null
                    ? ` History is kept from ${new Date(logs.retentionFrom).toLocaleString()}.`
                    : ''}
                {unavailable.length > 0
                    ? ` Not read: ${unavailable.join(', ')}.`
                    : ''}
                {logs.historyError !== null
                    ? ` History error: ${logs.historyError}`
                    : ''}
                {logs.error !== null ? (
                    <span role="alert">{` Stream error: ${logs.error}`}</span>
                ) : null}
            </p>
            {logs.atCap ? (
                <p className="text-muted-foreground border-border border-b px-4 py-2 text-xs">
                    Showing the newest {logs.maxLines.toLocaleString('en-US')}{' '}
                    lines. Older lines are in the{' '}
                    <AppLink
                        href={Logs(undefined, { service: serviceId })}
                        className="underline underline-offset-2"
                    >
                        Logs explorer
                    </AppLink>
                    .
                </p>
            ) : null}
            {logs.readError !== null ? (
                <div className="border-border border-b px-4 py-3">
                    <InlineAlert
                        tone="danger"
                        title="Could not read the recent output"
                        action={
                            <Button
                                size="sm"
                                variant="quiet"
                                onClick={logs.refresh}
                            >
                                Retry
                            </Button>
                        }
                    >
                        {logs.readError}
                    </InlineAlert>
                </div>
            ) : null}
            <LogViewer
                label={`Logs of ${serviceName}`}
                lines={lines}
                query={query.trim()}
                lineNumbers
                className="rounded-none border-0"
                emptyLabel={
                    logs.loading
                        ? 'Reading the containers’ recent output…'
                        : filtering
                          ? 'No line matches these filters. Widen the level or stream, or clear the search.'
                          : 'No output in this window. New lines appear here as the service writes them.'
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
                <LogsPanel serviceId={serviceId} serviceName={service.name} />
            )}
        </ServiceFrame>
    )
}

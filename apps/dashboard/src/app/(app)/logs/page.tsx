'use client'

import { Download, RefreshCw } from 'lucide-react'
import { useMemo } from 'react'

import {
    Button,
    LogViewer,
    PageFrame,
    PageHeader,
    Panel,
    ReadError,
    SearchInput,
    SegmentedControl,
    Select,
    StatusMark,
    type LogLine,
} from '@deployer/ui/dashboard'

import { LOG_TAIL_COPY } from '@/domains/logs/copy'
import {
    useLogExplorer,
    useLogProjects,
    useLogTail,
} from '@/domains/logs/hooks'
import {
    LOG_RANGES,
    LOG_RANGE_VALUES,
    logClock,
    logHighlightTerm,
    logLineText,
    logLinesToText,
    logRangeLabel,
    logRetentionLabel,
    type LogRange,
} from '@/domains/logs/model'
import {
    appendLogTailLines,
    logTailLineView,
    type LogTailCursor,
} from '@/domains/logs/models/live-tail'
import { AppLink } from '@/lib/nav/app-link'
import { param } from '@/lib/url-state/search-params/search-params'
import { useUrlState } from '@/lib/url-state/use-search-param'
import { Audit, ServicesServiceIdLogs, SettingsLogDrains } from '@/routes'

import { LiveTailControls } from './_components/live-tail-controls'
import { SavedLogViews } from './_components/saved-views'

const LEVELS = ['all', 'info', 'warn', 'error'] as const
const STREAMS = ['all', 'stdout', 'stderr'] as const
/** The viewer's in-memory page cap; older lines are not loaded past it. */
const LOADED_LINE_CAP = 5_000

/** The screen's address: filters and window survive a reload and can be shared. */
const FILTERS = {
    project: param.string(),
    service: param.string(),
    environment: param.string(),
    deployment: param.string(),
    level: param.oneOf(LEVELS, 'all'),
    stream: param.oneOf(STREAMS, 'all'),
    q: param.string(),
    range: param.oneOf(LOG_RANGE_VALUES, '24h'),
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

export default function LogsPage() {
    const { state, set, reset } = useUrlState(FILTERS)
    const projectsQuery = useLogProjects()
    const projects = projectsQuery.data?.items ?? []
    const query = useLogExplorer({
        projectId: state.project,
        serviceIds: state.service === '' ? [] : [state.service],
        environment: state.environment,
        deploymentId: state.deployment,
        levels: state.level === 'all' ? [] : [state.level],
        streams: state.stream === 'all' ? [] : [state.stream],
        search: state.q,
        range: state.range,
    })

    // Keep the flattened-page dependencies stable: a fresh `[]` per render would
    // invalidate both memos below on every parent render.
    const pages = useMemo(() => query.data?.pages ?? [], [query.data?.pages])
    const newest = pages[0]
    const services = newest?.services ?? []
    const deployments = newest?.deployments ?? []

    // Page 0 is the newest window and every later page is older, so reversing the
    // page order gives the viewer one oldest-first scrollback.
    const rawLines = useMemo(
        () => [...pages].reverse().flatMap((page) => page.lines),
        [pages]
    )
    const scrollbackCursor = useMemo<LogTailCursor | null>(() => {
        const newestLine = rawLines.at(-1)
        return newestLine === undefined
            ? null
            : { occurredAt: newestLine.occurredAt, id: newestLine.id }
    }, [rawLines])
    const tailReady = query.data !== undefined && !query.isPlaceholderData
    const tail = useLogTail(
        {
            projectId: state.project,
            serviceIds: state.service === '' ? [] : [state.service],
            environment: state.environment,
            deploymentId: state.deployment,
            levels: state.level === 'all' ? [] : [state.level],
            streams: state.stream === 'all' ? [] : [state.stream],
            search: state.q,
            range: state.range,
        },
        { enabled: tailReady, initialCursor: scrollbackCursor }
    )

    const projectOptions = [
        { value: '', label: 'All projects' },
        ...projects.map((project) => ({
            value: project.id,
            label: project.name,
        })),
        ...(state.project !== '' &&
        !projects.some((project) => project.id === state.project)
            ? [{ value: state.project, label: state.project }]
            : []),
    ]

    const serviceOptions = [
        { value: '', label: 'All services' },
        ...services.map((service) => ({
            value: service.id,
            label: service.name,
        })),
        ...(state.service !== '' &&
        !services.some((service) => service.id === state.service)
            ? [{ value: state.service, label: state.service }]
            : []),
    ]

    const environments = [
        ...new Set(deployments.map((deployment) => deployment.environment)),
    ].sort()
    const environmentOptions = [
        { value: '', label: 'All environments' },
        ...environments.map((environment) => ({
            value: environment,
            label: environment,
        })),
        ...(state.environment !== '' &&
        !environments.includes(state.environment)
            ? [{ value: state.environment, label: state.environment }]
            : []),
    ]

    const serviceName = useMemo(
        () => new Map(services.map((service) => [service.id, service.name])),
        [services]
    )
    const liveLines = useMemo(
        () => tail.lines.map((line) => logTailLineView(line, serviceName)),
        [serviceName, tail.lines]
    )
    // The live tail appends after the loaded persisted scrollback; both share the
    // viewer's bounded window and de-duplicate by persisted line id.
    const allLines = useMemo(
        () => appendLogTailLines(rawLines, liveLines, LOADED_LINE_CAP),
        [liveLines, rawLines]
    )
    const lines = useMemo(
        () =>
            allLines.map<LogLine>((line) => ({
                id: line.id,
                at: logClock(line.occurredAt),
                level: line.level,
                text: logLineText(line),
            })),
        [allLines]
    )
    const deploymentOptions = [
        { value: '', label: 'All deployments' },
        ...deployments
            .filter(
                (deployment) =>
                    state.service === '' ||
                    deployment.serviceId === state.service
            )
            .map((deployment) => ({
                value: deployment.id,
                label: `${serviceName.get(deployment.serviceId) ?? deployment.serviceId} · ${deployment.environment} · ${deployment.status} · ${deployment.createdAt.slice(0, 10)}`,
            })),
    ]

    const unavailable = [...(newest?.notChecked ?? [])]
    const denied = [...(newest?.denied ?? [])]
    const retention = logRetentionLabel({
        retentionFrom: newest?.retentionFrom,
        storeRead: newest !== undefined && !unavailable.includes('logs'),
        hasServices: services.length > 0,
    })
    const atCap = allLines.length >= LOADED_LINE_CAP
    const filtering =
        state.project !== '' ||
        state.service !== '' ||
        state.environment !== '' ||
        state.deployment !== '' ||
        state.level !== 'all' ||
        state.stream !== 'all' ||
        state.q.trim() !== ''

    return (
        <PageFrame>
            <PageHeader
                title="Logs"
                description="One window across the services you can see (the filter lists up to 200): search the persisted lines, narrow by service, environment or deployment, and page backwards from the newest."
                actions={
                    <div className="flex flex-wrap items-center gap-2">
                        <Button asChild variant="quiet" size="sm">
                            <AppLink href={SettingsLogDrains()}>
                                Log drains
                            </AppLink>
                        </Button>
                        <Button asChild variant="quiet" size="sm">
                            <AppLink href={Audit()}>Retention</AppLink>
                        </Button>
                        {state.service === '' ? null : (
                            <Button asChild variant="quiet" size="sm">
                                <AppLink
                                    href={ServicesServiceIdLogs({
                                        serviceId: state.service,
                                    })}
                                >
                                    Live tail
                                </AppLink>
                            </Button>
                        )}
                        <StatusMark
                            tone={query.isError ? 'fault' : 'idle'}
                            word={query.isError ? 'Read failed' : 'Persisted'}
                        />
                        <Button
                            size="sm"
                            loading={
                                query.isFetching && !query.isFetchingNextPage
                            }
                            iconStart={<RefreshCw aria-hidden />}
                            onClick={() => {
                                void query.resetToNewest()
                            }}
                        >
                            Refresh
                        </Button>
                        <Button
                            size="sm"
                            variant="secondary"
                            iconStart={<Download aria-hidden />}
                            title="Download the loaded lines"
                            disabled={allLines.length === 0}
                            onClick={() => {
                                download(
                                    `logs-${new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-')}.txt`,
                                    logLinesToText(allLines)
                                )
                            }}
                        >
                            Download
                        </Button>
                        <SavedLogViews
                            current={{
                                project: state.project,
                                service: state.service,
                                environment: state.environment,
                                deployment: state.deployment,
                                level: state.level,
                                stream: state.stream,
                                q: state.q,
                                range: state.range,
                            }}
                            filtersActive={filtering}
                            onApply={(view) => {
                                set({
                                    project: view.project,
                                    service: view.service,
                                    environment: view.environment,
                                    deployment: view.deployment,
                                    level: view.level,
                                    stream: view.stream,
                                    q: view.q,
                                    range: view.range,
                                })
                            }}
                        />
                    </div>
                }
            />

            <Panel
                title="Filters"
                meta={
                    <span className="text-muted-foreground text-xs">
                        {logRangeLabel(state.range)} · {allLines.length} line
                        {allLines.length === 1 ? '' : 's'} loaded
                    </span>
                }
                padded
            >
                <div className="flex flex-wrap items-center gap-3">
                    <SearchInput
                        className="w-full sm:max-w-xs"
                        aria-label="Search logs"
                        placeholder='Search: level:error "phrase" -term'
                        value={state.q}
                        onValueChange={(next) => {
                            set({ q: next })
                        }}
                        debounceMs={250}
                    />
                    <Select
                        aria-label="Project"
                        className="w-full sm:w-56"
                        value={state.project}
                        onValueChange={(next) => {
                            set({ project: next, service: '', deployment: '' })
                        }}
                        options={projectOptions}
                    />
                    <Select
                        aria-label="Service"
                        className="w-full sm:w-56"
                        value={state.service}
                        onValueChange={(next) => {
                            set({ service: next, deployment: '' })
                        }}
                        options={serviceOptions}
                    />
                    <Select
                        aria-label="Environment"
                        className="w-full sm:w-44"
                        value={state.environment}
                        onValueChange={(next) => {
                            set({ environment: next })
                        }}
                        options={environmentOptions}
                    />
                    <Select
                        aria-label="Deployment"
                        className="w-full sm:w-80"
                        value={state.deployment}
                        onValueChange={(next) => {
                            set({ deployment: next })
                        }}
                        options={deploymentOptions}
                    />
                </div>
                <div className="mt-3 flex flex-wrap items-center gap-3">
                    <SegmentedControl
                        aria-label="Log level"
                        size="sm"
                        value={state.level}
                        onValueChange={(next) => {
                            set({
                                level: next as (typeof LEVELS)[number],
                            })
                        }}
                        options={[
                            { value: 'all', label: 'All levels' },
                            { value: 'info', label: 'Info' },
                            { value: 'warn', label: 'Warnings' },
                            { value: 'error', label: 'Errors' },
                        ]}
                    />
                    <SegmentedControl
                        aria-label="Output stream"
                        size="sm"
                        value={state.stream}
                        onValueChange={(next) => {
                            set({
                                stream: next as (typeof STREAMS)[number],
                            })
                        }}
                        options={[
                            { value: 'all', label: 'All streams' },
                            { value: 'stdout', label: 'stdout' },
                            { value: 'stderr', label: 'stderr' },
                        ]}
                    />
                    <SegmentedControl
                        aria-label="Window"
                        size="sm"
                        value={state.range}
                        onValueChange={(next) => {
                            set({ range: next as LogRange })
                        }}
                        options={LOG_RANGES.map((entry) => ({
                            value: entry.value,
                            label: entry.label,
                        }))}
                    />
                    <Button
                        variant="quiet"
                        size="sm"
                        onClick={() => {
                            reset()
                        }}
                    >
                        Clear
                    </Button>
                </div>
                <p className="text-muted-foreground mt-3 text-xs">
                    {
                        'Search: bare words, "quoted phrases", -term exclusions, and field filters (level:error, stream:stderr, environment:production, deployment:<uuid>, project:<uuid>, container:<name|id>). Levels are inferred from the message text (error/fatal/panic, warn/warning), not a structured severity.'
                    }
                </p>
            </Panel>

            {query.isError && query.data === undefined ? (
                <ReadError
                    what="the log explorer"
                    onRetry={() => {
                        void query.refetch()
                    }}
                />
            ) : (
                <Panel
                    title="Lines"
                    meta={
                        <span className="text-muted-foreground text-xs">
                            {newest === undefined && !query.isError
                                ? 'Reading the store…'
                                : retention}
                        </span>
                    }
                    actions={
                        <Button
                            variant="quiet"
                            disabled={!query.hasNextPage || atCap}
                            loading={query.isFetchingNextPage}
                            onClick={() => {
                                void query.fetchNextPage()
                            }}
                        >
                            Load older
                        </Button>
                    }
                >
                    <p className="text-muted-foreground border-border border-b px-4 py-2 text-xs">
                        This is persisted history, not a live tail. Newest last.
                        Deployments keep writing while you read; Refresh
                        re-reads the newest window.
                        {unavailable.length > 0
                            ? ` Not read: ${unavailable.join(', ')}.`
                            : ''}
                        {denied.length > 0
                            ? ` Refused: ${denied.join(', ')}.`
                            : ''}
                        {query.isError
                            ? ' The newest read failed; the lines below are the last page that answered.'
                            : ''}
                        {atCap
                            ? ' The viewer keeps the newest 5,000 loaded lines; older lines are not loaded.'
                            : ''}
                    </p>
                    <div className="border-border space-y-2 border-b px-4 py-3">
                        <p className="text-muted-foreground text-xs">
                            {LOG_TAIL_COPY.description}
                        </p>
                        <LiveTailControls
                            follow={tail.follow}
                            onFollowChange={tail.setFollow}
                            status={tail.status}
                            retrying={tail.retrying}
                            ended={tail.ended}
                            error={tail.error}
                            onReconnect={tail.reconnect}
                        />
                    </div>
                    <LogViewer
                        label="Cross-service logs"
                        lines={lines}
                        query={logHighlightTerm(state.q)}
                        lineNumbers
                        className="rounded-none border-0"
                        emptyLabel={
                            query.isPending
                                ? 'Reading the persisted log store…'
                                : filtering
                                  ? 'No line matches these filters. Widen the window or clear a filter.'
                                  : 'No persisted line in this window. Deployments write here as they run.'
                        }
                    />
                </Panel>
            )}
        </PageFrame>
    )
}

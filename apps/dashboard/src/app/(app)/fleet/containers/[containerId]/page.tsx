'use client'

import { RefreshCw } from 'lucide-react'
import { useParams } from 'next/navigation'

import {
    Breadcrumbs,
    Button,
    EmptyState,
    MonoId,
    PageFrame,
    PageHeader,
    ReadError,
    SegmentedControl,
    SkeletonCard,
    StatusMark,
} from '@deployer/ui/dashboard'

import { useContainer } from '@/domains/containers/hooks'
import { containerMark } from '@/domains/fleet/models/labels'
import { AppLink } from '@/lib/nav/app-link'
import { param } from '@/lib/url-state/search-params/search-params'
import { useUrlState } from '@/lib/url-state/use-search-param'
import { Fleet, FleetContainers } from '@/routes'

import { ContainerActions } from './_components/container-actions'
import { FilesTab } from './_components/files-tab'
import { LogsTab } from './_components/logs-tab'
import { OverviewTab } from './_components/overview-tab'
import { ProcessesTab } from './_components/processes-tab'
import { TerminalTab } from './_components/terminal-tab'

const TABS = ['overview', 'logs', 'processes', 'files', 'terminal'] as const
const TAB_LABEL: Record<(typeof TABS)[number], string> = {
    overview: 'Overview',
    logs: 'Logs',
    processes: 'Processes',
    files: 'Files',
    terminal: 'Terminal',
}

const DETAIL = {
    tab: param.oneOf(TABS, 'overview'),
    path: param.string('/'),
    open: param.string(),
}

export default function ContainerDetailPage() {
    const params = useParams<{ containerId: string }>()
    const containerId = decodeURIComponent(params.containerId)
    const { state, set } = useUrlState(DETAIL)
    const { query, detail, container } = useContainer(containerId)
    const retry = () => void query.refetch()

    const crumbs = (
        <Breadcrumbs
            link={AppLink}
            items={[
                { label: 'Fleet', href: Fleet() },
                { label: 'Containers', href: FleetContainers() },
                { label: container?.name ?? 'Container' },
            ]}
        />
    )

    if (container === undefined) {
        return (
            <PageFrame>
                <PageHeader title="Container" breadcrumbs={crumbs} />
                {query.isError && !detail ? (
                    <ReadError what="the container" onRetry={retry} />
                ) : detail?.notChecked.includes('container') ? (
                    <ReadError what="the container" onRetry={retry} />
                ) : detail ? (
                    <EmptyState
                        title="This container is not on the node"
                        hint="It was removed, or the address is wrong. The list shows what the engine runs now."
                        action={
                            <Button asChild variant="secondary">
                                <AppLink href={FleetContainers()}>
                                    Back to containers
                                </AppLink>
                            </Button>
                        }
                    />
                ) : (
                    <SkeletonCard lines={5} />
                )}
            </PageFrame>
        )
    }

    const running = container.status === 'running'

    return (
        <PageFrame>
            <PageHeader
                title={container.name}
                breadcrumbs={crumbs}
                meta={
                    <span className="flex flex-wrap items-center gap-x-4 gap-y-1">
                        <StatusMark
                            {...containerMark(
                                container.status,
                                container.health
                            )}
                        />
                        <span className="font-mono text-xs break-all">
                            {container.image ?? 'No image'}
                        </span>
                        <MonoId value={container.id} short />
                    </span>
                }
                actions={
                    <>
                        <Button
                            variant="secondary"
                            loading={query.isFetching}
                            onClick={retry}
                        >
                            <RefreshCw aria-hidden />
                            Refresh
                        </Button>
                        <ContainerActions container={container} />
                    </>
                }
            />
            <SegmentedControl
                aria-label="Container view"
                value={state.tab}
                onValueChange={(tab) => {
                    set({ tab: tab as (typeof TABS)[number] })
                }}
                options={TABS.map((tab) => ({
                    value: tab,
                    label: TAB_LABEL[tab],
                }))}
            />
            {state.tab === 'overview' ? (
                <OverviewTab
                    container={container}
                    config={detail?.config ?? null}
                    configRead={!detail?.notChecked.includes('config')}
                    configDenied={detail?.denied.includes('config') ?? false}
                />
            ) : null}
            {state.tab === 'logs' ? (
                <LogsTab containerId={container.id} name={container.name} />
            ) : null}
            {state.tab === 'processes' ? (
                <ProcessesTab
                    containerId={container.id}
                    name={container.name}
                    running={running}
                />
            ) : null}
            {state.tab === 'files' ? (
                <FilesTab
                    containerId={container.id}
                    name={container.name}
                    dir={state.path}
                    openPath={state.open}
                    onDirChange={(path) => {
                        set({ path, open: '' })
                    }}
                    onOpenChange={(open) => {
                        set({ open })
                    }}
                />
            ) : null}
            {state.tab === 'terminal' ? (
                <TerminalTab
                    containerId={container.id}
                    name={container.name}
                    running={running}
                />
            ) : null}
        </PageFrame>
    )
}

'use client'

import { useMemo, useState } from 'react'

import {
    Button,
    EmptyState,
    InlineAlert,
    ReadError,
    SegmentedControl,
    Skeleton,
    SkeletonCard,
    StatusMark,
    Time,
} from '@deployer/ui/dashboard'

import { usePlatformServices } from '@/domains/topology/detect-match/internal-hooks'

import { PlatformList } from './platform-list'
import { PlatformMap } from './platform-map'
import { summary } from './platform-model'
import { sampleServices, SAMPLE_LINKS } from './platform-sample'
import { PlatformServiceSheet } from './platform-service-sheet'

import type { GroupNode } from '../../core/types'

type View = 'map' | 'list'

const VIEWS = [
    { value: 'map', label: 'Map' },
    { value: 'list', label: 'List' },
] as const

const isView = (value: string): value is View =>
    VIEWS.some((view) => view.value === value)

function plural(count: number, one: string, many: string): string {
    return `${String(count)} ${count === 1 ? one : many}`
}

/**
 * What the reserved `_internal` group shows: every service of the platform itself, read live from
 * the engine, as a map of how they connect or as a list. Read only.
 */
export function InternalGroupView({ group }: { group: GroupNode }) {
    const live = usePlatformServices()
    const [view, setView] = useState<View>('map')
    const [openName, setOpenName] = useState<string | null>(null)
    const [sample, setSample] = useState(false)

    // A sample replaces the live list only on request, and is always labelled.
    const sampled = useMemo(() => (sample ? sampleServices() : null), [sample])
    const platform = useMemo(
        () =>
            sampled === null
                ? live
                : {
                      ...live,
                      services: sampled,
                      links: SAMPLE_LINKS(sampled),
                      updatedAt: 0,
                      notChecked: false,
                      truncated: false,
                  },
        [live, sampled]
    )

    const counts = summary(platform.services)
    const opened =
        openName === null
            ? undefined
            : platform.services.find((service) => service.name === openName)
    const hasServices = platform.services.length > 0

    if (platform.isPending) {
        return (
            <div
                aria-busy="true"
                aria-label={`${group.name}, loading`}
                className="space-y-4"
            >
                <Skeleton className="h-12 w-full" />
                <Skeleton className="h-10 w-full max-w-xl" />
                <SkeletonCard lines={6} />
            </div>
        )
    }

    if (platform.isError) {
        return (
            <ReadError
                what="the platform services"
                onRetry={platform.refetch}
            />
        )
    }

    return (
        <section aria-label={group.name} className="space-y-4">
            <InlineAlert tone="info" title="The platform’s own services">
                Read only. The platform runs these itself, so nothing here can
                be changed or redeployed.
            </InlineAlert>

            {live.source === 'fallback' ? (
                <InlineAlert tone="warn" title="Approximate list">
                    This platform&apos;s API does not serve the
                    orchestrator&apos;s service list yet, so these services are
                    inferred from container names. Update the API for the exact
                    list.
                </InlineAlert>
            ) : null}

            {sample ? (
                <InlineAlert
                    tone="warn"
                    title="This is a sample"
                    action={
                        <Button
                            size="sm"
                            onClick={() => {
                                setSample(false)
                                setOpenName(null)
                            }}
                        >
                            Hide the sample
                        </Button>
                    }
                >
                    The names and connections are the platform&apos;s real ones.
                    Every status and figure is invented, because the engine
                    reported no platform containers.
                </InlineAlert>
            ) : null}

            {platform.notChecked ? (
                <InlineAlert
                    tone="warn"
                    title="The engine did not answer"
                    action={
                        <Button size="sm" onClick={platform.refetch}>
                            Try again
                        </Button>
                    }
                >
                    The services below are unknown, not stopped. Nothing is
                    known about what runs until the engine answers again.
                </InlineAlert>
            ) : null}

            {platform.truncated ? (
                <InlineAlert tone="warn" title="The list is partial">
                    The engine runs more containers than were read (the first
                    200), so some platform services may be missing here.
                </InlineAlert>
            ) : null}

            {platform.notChecked && !hasServices ? null : !hasServices ? (
                <EmptyState
                    title="No platform services found"
                    hint="The engine answered but reported no container that belongs to the platform. This usually means the runtime service cannot reach the container engine in this setup. They appear here as soon as it reports them."
                    action={
                        <div className="flex flex-wrap justify-center gap-2">
                            <Button onClick={platform.refetch}>
                                Check again
                            </Button>
                            <Button
                                variant="primary"
                                onClick={() => {
                                    setSample(true)
                                }}
                            >
                                Show a sample platform
                            </Button>
                        </div>
                    }
                />
            ) : (
                <>
                    <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-3">
                        <ul
                            aria-label="Platform health"
                            className="flex flex-wrap items-center gap-x-5 gap-y-1 text-sm"
                        >
                            <li className="font-medium">
                                {plural(counts.total, 'service', 'services')}
                            </li>
                            <li>
                                <StatusMark
                                    tone="live"
                                    word={`${String(counts.healthy)} healthy`}
                                />
                            </li>
                            <li>
                                <StatusMark
                                    tone="fault"
                                    word={`${String(counts.degraded)} degraded`}
                                />
                            </li>
                            <li>
                                <StatusMark
                                    tone="fault"
                                    word={`${String(counts.down)} down`}
                                />
                            </li>
                            {counts.unknown > 0 ? (
                                <li>
                                    <StatusMark
                                        tone="idle"
                                        word={`${String(counts.unknown)} not reported`}
                                    />
                                </li>
                            ) : null}
                        </ul>
                        <div className="flex flex-wrap items-center gap-3">
                            {platform.updatedAt > 0 ? (
                                <span className="text-muted-foreground text-xs">
                                    Read{' '}
                                    <Time
                                        value={new Date(platform.updatedAt)}
                                    />
                                </span>
                            ) : null}
                            <SegmentedControl
                                aria-label="Platform view"
                                value={view}
                                onValueChange={(next) => {
                                    if (isView(next)) setView(next)
                                }}
                                options={VIEWS}
                            />
                        </div>
                    </div>

                    {view === 'map' ? (
                        <PlatformMap
                            services={platform.services}
                            links={platform.links}
                            onOpen={setOpenName}
                        />
                    ) : (
                        <PlatformList
                            services={platform.services}
                            links={platform.links}
                            onOpen={setOpenName}
                        />
                    )}
                </>
            )}

            <PlatformServiceSheet
                service={opened}
                links={platform.links}
                updatedAt={platform.updatedAt}
                onSelect={setOpenName}
                onClose={() => {
                    setOpenName(null)
                }}
            />
        </section>
    )
}

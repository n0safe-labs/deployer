'use client'

import { Cpu, HardDrive, MemoryStick, Network } from 'lucide-react'

import {
    Card,
    CardContent,
    CardDescription,
    CardHeader,
    CardTitle,
} from '@n0safe-labs/ui/components/shadcn/card'
import { StatStrip, StatStripItem } from '@/components/dashboard'

import { selectAnalyticsCardState } from '../_utils/history-state'

import { CardBody, DataSourceBadge, NotRecordedNotice } from './card-states'
import { LiveStreamStatus } from './live-stream'

import type { LiveQueryState } from '../_utils/history-state'

export interface RealtimeSystem {
    cpu: number
    memory: number
    disk: number
    network: { inbound: number; outbound: number }
}

const rate = (bytesPerSecond: number): string => {
    if (!Number.isFinite(bytesPerSecond)) return '—'
    if (bytesPerSecond >= 1_000_000)
        return `${(bytesPerSecond / 1_000_000).toFixed(1)} MB/s`
    if (bytesPerSecond >= 1_000)
        return `${(bytesPerSecond / 1_000).toFixed(1)} KB/s`
    return `${String(Math.round(bytesPerSecond))} B/s`
}

const percent = (value: number): string =>
    Number.isFinite(value) ? `${String(value)}%` : '—'

export function HostResourcesCard({
    system,
    dataSource,
    query,
    loading,
    error,
    onRetry,
}: {
    system: RealtimeSystem | undefined
    dataSource: string | undefined
    query: LiveQueryState
    loading: boolean
    error: boolean
    onRetry: () => void
}) {
    const state = selectAnalyticsCardState({
        loading,
        error,
        dataSource,
        hasData: system !== undefined,
    })
    const notRecorded = state === 'not-recorded'

    return (
        <Card>
            <CardHeader className="flex flex-row items-start justify-between gap-3 pb-2">
                <div>
                    <CardTitle className="text-base">Host resources</CardTitle>
                    <CardDescription>
                        One live reading of the machine serving this console.
                        This is a gauge, not a recorded history.
                    </CardDescription>
                </div>
                <DataSourceBadge source={dataSource} />
            </CardHeader>
            <CardContent>
                <CardBody
                    loading={state === 'loading'}
                    error={state === 'error'}
                    onRetry={onRetry}
                    empty={state === 'empty' || notRecorded}
                    height="h-32"
                    emptyText={
                        notRecorded ? (
                            <NotRecordedNotice willAppear="CPU, memory, disk and network readings appear once the host reports them." />
                        ) : (
                            'The host did not report a resource reading.'
                        )
                    }
                >
                    {system === undefined ? null : (
                        <StatStrip bare label="Host resources, latest reading">
                            <StatStripItem
                                icon={Cpu}
                                label="CPU"
                                value={percent(system.cpu)}
                            />
                            <StatStripItem
                                icon={MemoryStick}
                                label="Memory"
                                value={percent(system.memory)}
                            />
                            <StatStripItem
                                icon={HardDrive}
                                label="Disk"
                                value={percent(system.disk)}
                            />
                            <StatStripItem
                                icon={Network}
                                label="Network"
                                value={`${rate(system.network.inbound)} in / ${rate(system.network.outbound)} out`}
                            />
                        </StatStrip>
                    )}
                </CardBody>
                <LiveStreamStatus query={query} staleAfterMs={25_000} />
            </CardContent>
        </Card>
    )
}

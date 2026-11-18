import { CartesianGrid, Line, LineChart, XAxis, YAxis } from 'recharts'

import type {
    DockerContainerInspectDetail,
    DockerContainerLinks,
} from '@deployer/contracts-entities'
import { Badge } from '@n0safe-labs/ui/components/shadcn/badge'
import {
    ChartContainer,
    ChartLegend,
    ChartLegendContent,
    ChartTooltip,
    ChartTooltipContent,
    type ChartConfig,
} from '@n0safe-labs/ui/components/shadcn/chart'

import type { ReactNode } from 'react'

const overviewChartConfig = {
    cpu: {
        label: 'CPU %',
        color: 'var(--chart-1)',
    },
    memory: {
        label: 'Memory %',
        color: 'var(--chart-2)',
    },
} satisfies ChartConfig

interface DockerContainerOverviewTabProps {
    detail: {
        name: string
        status: string
        health: string
        environment: string | null
        updatedAt: string
        serviceId: string
        stackId: string | null
        imageId: string | null
    }
    inspectDetail: DockerContainerInspectDetail | null
    metricSummary: {
        cpuPeak: number
        memPeak: number
        rxPeak: number
        txPeak: number
        cpuCurrent: number
        memCurrent: number
        rxCurrent: number
        txCurrent: number
        rxTotal: number
        txTotal: number
    }
    metricChartData: {
        tick: string
        index: number
        cpu: number
        memory: number
    }[]
    /** False until a real `metrics` event arrived — nothing is seeded. */
    hasSamples: boolean
    links: DockerContainerLinks | null
    linksLoading: boolean
    linksError: boolean
}

function LinkField({
    label,
    children,
}: {
    label: string
    children: ReactNode
}) {
    return (
        <div className="bg-muted/30 min-w-0 rounded px-2 py-1.5">
            <p className="text-muted-foreground">{label}</p>
            <div className="truncate font-mono text-xs">{children}</div>
        </div>
    )
}

export function DockerContainerOverviewTab({
    detail,
    inspectDetail,
    metricSummary,
    metricChartData,
    hasSamples,
    links,
    linksLoading,
    linksError,
}: DockerContainerOverviewTabProps) {
    return (
        <div className="space-y-3 text-sm">
            <div className="grid gap-3 md:grid-cols-[1.2fr_1fr]">
                <div className="space-y-2 rounded border p-3">
                    <div className="flex items-center justify-between gap-2">
                        <p className="font-medium">{detail.name}</p>
                        <Badge
                            variant={
                                detail.status === 'running'
                                    ? 'default'
                                    : detail.status === 'restarting'
                                      ? 'secondary'
                                      : 'outline'
                            }
                        >
                            {detail.status}
                        </Badge>
                    </div>
                    <div className="flex flex-wrap gap-2">
                        <Badge
                            variant={
                                detail.health === 'healthy'
                                    ? 'default'
                                    : detail.health === 'starting'
                                      ? 'secondary'
                                      : 'outline'
                            }
                        >
                            health: {detail.health}
                        </Badge>
                        <Badge variant="outline">
                            env: {detail.environment ?? '—'}
                        </Badge>
                        <Badge variant="outline">
                            updated: {detail.updatedAt}
                        </Badge>
                    </div>
                    <div className="grid gap-2 text-xs md:grid-cols-2">
                        <div className="bg-muted/30 rounded px-2 py-1.5">
                            <p className="text-muted-foreground">Service ID</p>
                            <p className="font-mono break-all">
                                {detail.serviceId}
                            </p>
                        </div>
                        <div className="bg-muted/30 rounded px-2 py-1.5">
                            <p className="text-muted-foreground">Stack ID</p>
                            <p className="font-mono break-all">
                                {detail.stackId ?? '—'}
                            </p>
                        </div>
                        <div className="bg-muted/30 rounded px-2 py-1.5 md:col-span-2">
                            <p className="text-muted-foreground">Image ID</p>
                            <p className="font-mono break-all">
                                {detail.imageId ?? '—'}
                            </p>
                        </div>
                    </div>
                </div>

                <div className="space-y-2 rounded border p-3">
                    <p className="text-muted-foreground text-xs">
                        Runtime capabilities
                    </p>
                    <div className="flex flex-wrap gap-2 text-xs">
                        <Badge variant="outline">
                            logs:{' '}
                            {inspectDetail?.streamingLogsSupported
                                ? 'streaming'
                                : 'disabled'}
                        </Badge>
                        <Badge variant="outline">
                            watch:{' '}
                            {inspectDetail?.runtimeConfig.watchMode ??
                                'disabled'}
                        </Badge>
                        <Badge variant="outline">
                            restart:{' '}
                            {inspectDetail?.runtimeConfig.restartPolicy ??
                                'n/a'}
                        </Badge>
                        <Badge variant="outline">
                            depends_on:{' '}
                            {inspectDetail?.composeConfig?.dependsOn.length ??
                                0}
                        </Badge>
                    </div>
                    <div className="grid grid-cols-2 gap-2 text-xs">
                        <div className="rounded bg-blue-500/10 px-2 py-1.5 text-blue-700 dark:text-blue-300">
                            <p>RX total</p>
                            <p className="font-semibold">
                                {hasSamples
                                    ? `${String(Math.round(metricSummary.rxTotal))} KB`
                                    : '—'}
                            </p>
                        </div>
                        <div className="rounded bg-purple-500/10 px-2 py-1.5 text-purple-700 dark:text-purple-300">
                            <p>TX total</p>
                            <p className="font-semibold">
                                {hasSamples
                                    ? `${String(Math.round(metricSummary.txTotal))} KB`
                                    : '—'}
                            </p>
                        </div>
                    </div>
                </div>
            </div>

            <div className="rounded border p-3 text-xs">
                <p className="text-muted-foreground mb-2">
                    Linked records (from the deployment database)
                </p>
                {linksLoading ? (
                    <p className="text-muted-foreground">
                        Loading the linked deployment, service and project…
                    </p>
                ) : linksError ? (
                    <p className="text-destructive">
                        The linked records could not be read. The engine data
                        below is unaffected.
                    </p>
                ) : links &&
                  (links.deployment || links.service || links.project) ? (
                    <div className="grid gap-2 md:grid-cols-3">
                        <LinkField label="Project">
                            {links.project?.name ?? '—'}
                        </LinkField>
                        <LinkField label="Service">
                            {links.service?.name ?? '—'}
                        </LinkField>
                        <LinkField label="Deployment">
                            {links.deployment
                                ? `${links.deployment.status} · ${links.deployment.environment}`
                                : '—'}
                        </LinkField>
                    </div>
                ) : (
                    <p className="text-muted-foreground">
                        No deployment, service or project is recorded for this
                        container.
                    </p>
                )}
            </div>

            <div className="rounded border p-3">
                <div className="mb-3 flex items-center justify-between gap-2 text-xs">
                    <p className="text-muted-foreground">
                        CPU/Memory telemetry
                    </p>
                    <div className="flex items-center gap-2">
                        <Badge variant="outline">
                            CPU{' '}
                            {hasSamples
                                ? `${metricSummary.cpuCurrent.toFixed(1)}%`
                                : '—'}
                        </Badge>
                        <Badge variant="outline">
                            Memory{' '}
                            {hasSamples
                                ? `${metricSummary.memCurrent.toFixed(1)}%`
                                : '—'}
                        </Badge>
                    </div>
                </div>

                {!hasSamples ? (
                    <p className="text-muted-foreground border border-dashed p-4 text-xs">
                        No metrics sample has arrived for this container yet.
                        The chart fills in from the engine&apos;s live `metrics`
                        events; nothing is estimated.
                    </p>
                ) : null}

                {hasSamples ? (
                    <ChartContainer
                        config={overviewChartConfig}
                        className="aspect-auto h-56 w-full"
                    >
                        <LineChart
                            data={metricChartData}
                            margin={{ left: 8, right: 8, top: 8, bottom: 8 }}
                        >
                            <CartesianGrid vertical={false} />
                            <XAxis
                                dataKey="tick"
                                tickLine={false}
                                axisLine={false}
                                minTickGap={24}
                                tickFormatter={(
                                    value: string | number,
                                    index: number
                                ) => (index % 4 === 0 ? String(value) : '')}
                            />
                            <YAxis
                                domain={[0, 100]}
                                tickLine={false}
                                axisLine={false}
                                tickFormatter={(value: string | number) =>
                                    `${String(value)}%`
                                }
                                width={36}
                            />
                            <ChartTooltip
                                cursor={false}
                                content={
                                    <ChartTooltipContent indicator="line" />
                                }
                            />
                            <ChartLegend content={<ChartLegendContent />} />
                            <Line
                                type="monotone"
                                dataKey="cpu"
                                stroke="var(--color-cpu)"
                                strokeWidth={2}
                                dot={false}
                                activeDot={{ r: 4 }}
                                isAnimationActive={false}
                            />
                            <Line
                                type="monotone"
                                dataKey="memory"
                                stroke="var(--color-memory)"
                                strokeWidth={2}
                                dot={false}
                                activeDot={{ r: 4 }}
                                isAnimationActive={false}
                            />
                        </LineChart>
                    </ChartContainer>
                ) : null}
            </div>

            <div className="grid gap-2 text-xs md:grid-cols-4">
                <div className="bg-muted/30 rounded border p-2">
                    CPU peak:{' '}
                    <span className="font-semibold">
                        {hasSamples
                            ? `${metricSummary.cpuPeak.toFixed(1)}%`
                            : '—'}
                    </span>
                </div>
                <div className="bg-muted/30 rounded border p-2">
                    Mem peak:{' '}
                    <span className="font-semibold">
                        {hasSamples
                            ? `${metricSummary.memPeak.toFixed(1)}%`
                            : '—'}
                    </span>
                </div>
                <div className="bg-muted/30 rounded border p-2">
                    RX now:{' '}
                    <span className="font-semibold">
                        {hasSamples
                            ? `${metricSummary.rxCurrent.toFixed(0)} KB/s`
                            : '—'}
                    </span>
                </div>
                <div className="bg-muted/30 rounded border p-2">
                    TX now:{' '}
                    <span className="font-semibold">
                        {hasSamples
                            ? `${metricSummary.txCurrent.toFixed(0)} KB/s`
                            : '—'}
                    </span>
                </div>
            </div>
        </div>
    )
}

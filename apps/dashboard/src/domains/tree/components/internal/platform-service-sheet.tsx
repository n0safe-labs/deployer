'use client'

import {
    Button,
    KeyValueList,
    Sheet,
    SheetClose,
    SheetContent,
    StatusMark,
    Time,
} from '@deployer/ui/dashboard'

import {
    describeInternal,
    INTERNAL_ROLE_LABEL,
} from '@/domains/topology/detect-match/internal'
import type {
    InternalLink,
    InternalProcess,
    InternalService,
} from '@/domains/topology/detect-match/internal'
import {
    useServiceSamples,
    type ServiceSample,
} from '@/domains/topology/detect-match/internal-hooks'

import {
    blastRadius,
    blastSentence,
    connectionCount,
    HEALTH_TONE,
    healthOf,
    healthWord,
    KIND_LABEL,
    linksOf,
    percentLabel,
    portLabel,
    processState,
    replicasLabel,
    usageOf,
} from './platform-model'

import type { ReactNode } from 'react'

/**
 * Everything the platform knows about one of its own services. Read only: there is no action here
 * on purpose, the platform runs these itself.
 */
export function PlatformServiceSheet({
    service,
    links,
    updatedAt,
    onSelect,
    onClose,
}: {
    service: InternalService | undefined
    links: readonly InternalLink[]
    updatedAt: number
    /** Switch the sheet to another service (a link in or out). */
    onSelect: (name: string) => void
    onClose: () => void
}) {
    return (
        <Sheet
            open={service !== undefined}
            onOpenChange={(open) => {
                if (!open) onClose()
            }}
        >
            {service ? (
                <SheetContent
                    size="lg"
                    title={service.name}
                    description={`${INTERNAL_ROLE_LABEL[service.role]}. ${describeInternal(service.name)}`}
                    footer={
                        <SheetClose asChild>
                            <Button>Close</Button>
                        </SheetClose>
                    }
                >
                    <ServiceBody
                        key={service.name}
                        service={service}
                        links={links}
                        updatedAt={updatedAt}
                        onSelect={onSelect}
                    />
                </SheetContent>
            ) : null}
        </Sheet>
    )
}

function ServiceBody({
    service,
    links,
    updatedAt,
    onSelect,
}: {
    service: InternalService
    links: readonly InternalLink[]
    updatedAt: number
    onSelect: (name: string) => void
}) {
    const health = healthOf(service)
    const own = linksOf(service, links)
    const affected = blastRadius(service.name, links)
    const usage = usageOf(service)
    const samples = useServiceSamples(service, updatedAt)

    return (
        <div className="space-y-6">
            <p className="text-muted-foreground bg-muted rounded-lg px-4 py-3 text-sm">
                Read only. The platform runs these itself; they cannot be
                changed or redeployed from here.
            </p>

            <KeyValueList
                items={[
                    {
                        label: 'Health',
                        value: (
                            <StatusMark
                                tone={HEALTH_TONE[health]}
                                word={healthWord(service)}
                            />
                        ),
                    },
                    { label: 'Role', value: INTERNAL_ROLE_LABEL[service.role] },
                    {
                        label: 'Running',
                        value: `${replicasLabel(service)} of its containers`,
                    },
                    { label: 'CPU now', value: percentLabel(usage.cpu) },
                    { label: 'Memory now', value: percentLabel(usage.memory) },
                    {
                        label: 'Connected to',
                        value: `${String(connectionCount(service, links))} services`,
                    },
                ]}
            />

            <Trend samples={samples} />

            <Block title="If this goes down">
                <p className="text-sm font-medium">
                    {blastSentence(affected.length)}
                </p>
                {affected.length > 0 ? (
                    <ul className="mt-2 flex flex-wrap gap-2">
                        {affected.map((name) => (
                            <li key={name}>
                                <Button
                                    size="sm"
                                    variant="quiet"
                                    onClick={() => {
                                        onSelect(name)
                                    }}
                                >
                                    {name}
                                </Button>
                            </li>
                        ))}
                    </ul>
                ) : null}
            </Block>

            <Block
                title="Uses"
                hint="From the platform’s deployment definition; the engine does not report connections."
            >
                <LinkList
                    rows={own.out}
                    side="to"
                    onSelect={onSelect}
                    none="It does not call another platform service."
                />
            </Block>
            <Block title="Used by">
                <LinkList
                    rows={own.in}
                    side="from"
                    onSelect={onSelect}
                    none="No other platform service calls it."
                />
            </Block>

            <Block title="Published ports">
                {service.ports.length === 0 ? (
                    <p className="text-muted-foreground text-sm">
                        It exposes no port.
                    </p>
                ) : (
                    <ul className="space-y-1 text-sm">
                        {service.ports.map((port) => (
                            <li
                                key={`${String(port.container)}/${port.protocol}`}
                            >
                                {portLabel(port)}
                            </li>
                        ))}
                    </ul>
                )}
            </Block>

            <Block title={`Containers (${String(service.processes.length)})`}>
                {service.processes.length === 0 ? (
                    <p className="text-muted-foreground text-sm">
                        The engine reported no container for it.
                    </p>
                ) : (
                    <ul className="space-y-3">
                        {service.processes.map((process) => (
                            <li key={process.id}>
                                <ProcessCard process={process} />
                            </li>
                        ))}
                    </ul>
                )}
            </Block>
        </div>
    )
}

function Block({
    title,
    hint,
    children,
}: {
    title: string
    hint?: string
    children: ReactNode
}) {
    return (
        <section className="space-y-2">
            <h3 className="text-base font-semibold">{title}</h3>
            {hint ? (
                <p className="text-muted-foreground text-xs">{hint}</p>
            ) : null}
            {children}
        </section>
    )
}

function LinkList({
    rows,
    side,
    none,
    onSelect,
}: {
    rows: InternalLink[]
    /** Which end is the other service: `to` for links out, `from` for links in. */
    side: 'from' | 'to'
    none: string
    onSelect: (name: string) => void
}) {
    if (rows.length === 0)
        return <p className="text-muted-foreground text-sm">{none}</p>
    return (
        <ul className="divide-border border-border divide-y rounded-lg border">
            {rows.map((link) => {
                const other = link[side]
                return (
                    <li
                        key={`${link.from}>${link.to}:${link.kind}:${link.label}`}
                    >
                        <button
                            type="button"
                            onClick={() => {
                                onSelect(other)
                            }}
                            className="hover:bg-muted flex w-full flex-wrap items-baseline justify-between gap-x-4 gap-y-0.5 px-3 py-2 text-left text-sm"
                        >
                            <span className="font-medium">{other}</span>
                            <span className="text-muted-foreground text-xs">
                                {link.label} · {KIND_LABEL[link.kind]}
                            </span>
                        </button>
                    </li>
                )
            })}
        </ul>
    )
}

function ProcessCard({ process }: { process: InternalProcess }) {
    const state = processState(process)
    return (
        <div className="border-border space-y-2 rounded-lg border p-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="min-w-0 truncate text-sm font-semibold">
                    {process.containerName}
                </p>
                <StatusMark tone={state.tone} word={state.word} />
            </div>
            <KeyValueList
                items={[
                    {
                        label: 'Health check',
                        value:
                            process.health === '' ? undefined : process.health,
                    },
                    {
                        label: 'Image',
                        value: process.image ?? undefined,
                        mono: true,
                    },
                    {
                        label: 'Restarts',
                        value:
                            process.restartCount === null
                                ? 'unknown'
                                : String(process.restartCount),
                    },
                    { label: 'CPU', value: percentLabel(process.cpuPercent) },
                    {
                        label: 'Memory',
                        value: percentLabel(process.memoryPercent),
                    },
                    {
                        label: 'Started',
                        value: process.startedAt ? (
                            <Time value={process.startedAt} />
                        ) : undefined,
                    },
                    {
                        label: 'Ports',
                        value:
                            process.ports.length === 0
                                ? undefined
                                : process.ports
                                      .map((port) => portLabel(port))
                                      .join('; '),
                    },
                ]}
            />
        </div>
    )
}

// ── trend ────────────────────────────────────────────────────────────────────

function range(values: number[]): string {
    const last = values[values.length - 1] ?? 0
    return `now ${percentLabel(last)}, low ${percentLabel(Math.min(...values))}, high ${percentLabel(Math.max(...values))}`
}

function Trend({ samples }: { samples: ServiceSample[] }) {
    const cpu = samples.flatMap((sample) =>
        sample.cpu === null ? [] : [sample.cpu]
    )
    const memory = samples.flatMap((sample) =>
        sample.memory === null ? [] : [sample.memory]
    )
    return (
        <Block
            title="Since you opened this page"
            hint="The engine gives the current value only, so this is what this page has seen, one read every 10 seconds."
        >
            {samples.length < 2 ? (
                <p className="text-muted-foreground text-sm">
                    Collecting. Figures appear after a few reads.
                </p>
            ) : (
                <ul className="space-y-1 text-sm">
                    <li>CPU: {cpu.length < 2 ? 'not reported' : range(cpu)}</li>
                    <li>
                        Memory:{' '}
                        {memory.length < 2 ? 'not reported' : range(memory)}
                    </li>
                    <li className="text-muted-foreground text-xs">
                        {String(samples.length)} reads
                    </li>
                </ul>
            )}
        </Block>
    )
}

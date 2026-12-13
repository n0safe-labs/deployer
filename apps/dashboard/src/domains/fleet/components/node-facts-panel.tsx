import {
    Badge,
    InlineAlert,
    KeyValueList,
    Panel,
    StatusMark,
} from '@deployer/ui/dashboard'

import {
    capacityArithmetic,
    formatBytes,
    formatMillicores,
    hardwareRows,
    labelRows,
    placementExplanation,
    unknownFields,
    type NodeCapacityView,
    type NodeHardwareView,
} from '@/domains/fleet/models/node-facts-model'

/**
 * What the engine reports about one node — its hardware facts, the static
 * capacity left to schedule on it, and which of its labels placement used.
 * Purely presentational: the caller passes the hardware view, the capacity
 * forecast and the node's labels; this panel fetches nothing and invents
 * nothing (an unknown fact reads "Unknown" with the reason the probe gave).
 *
 * `Badge` in this design system has no tone prop, so it stays the plain
 * neutral chip; fit / over-commit state goes through `StatusMark`, whose
 * tones are `live` / `motion` / `fault` / `idle`.
 */
export function NodeFactsPanel({
    labels,
    hardware,
    capacity,
}: {
    labels: Readonly<Record<string, string>>
    hardware: NodeHardwareView
    capacity: NodeCapacityView
}) {
    const rows = hardwareRows(hardware)
    const unknowns = unknownFields(hardware)
    const arithmetic =
        capacity.status === 'ok' ? capacityArithmetic(capacity) : null
    const explanation = placementExplanation(capacity)
    const labelList = labelRows(labels, capacity)

    return (
        <Panel
            title="Hardware and capacity"
            description="What the engine reports about this node, and what is left to schedule on it."
            padded
        >
            <div className="space-y-8">
                <section className="space-y-3">
                    <h3 className="font-medium">Hardware</h3>
                    <KeyValueList
                        items={rows.map((row) => ({
                            label: row.label,
                            value: row.value ?? <Badge>Unknown</Badge>,
                        }))}
                    />
                    {unknowns.length > 0 ? (
                        <ul className="text-muted-foreground list-disc space-y-1 pl-5 text-sm">
                            {unknowns.map((field) => (
                                <li key={field.label}>
                                    {field.label} —{' '}
                                    {field.unknownReason ??
                                        'no reason was reported'}
                                </li>
                            ))}
                        </ul>
                    ) : null}
                </section>

                <section className="space-y-3">
                    <h3 className="font-medium">Capacity forecast</h3>
                    {capacity.status === 'refused' ? (
                        <InlineAlert tone="warn" title={capacity.code}>
                            {capacity.reason}
                        </InlineAlert>
                    ) : arithmetic !== null ? (
                        <div className="space-y-3">
                            <KeyValueList
                                items={[
                                    {
                                        label: 'Ceiling',
                                        value: `${arithmetic.ceilingCpu} CPU · ${arithmetic.ceilingMemory ?? '—'} memory`,
                                    },
                                    {
                                        label: 'Reserved',
                                        value: `${arithmetic.reservedCpu} CPU · ${arithmetic.reservedMemory ?? '—'} memory · ${String(capacity.reserved.services)} ${capacity.reserved.services === 1 ? 'service' : 'services'}`,
                                    },
                                    {
                                        label: 'Remaining',
                                        value: arithmetic.overCommitted ? (
                                            <span className="inline-flex flex-wrap items-center gap-2">
                                                <span>
                                                    {arithmetic.remainingCpu}{' '}
                                                    CPU ·{' '}
                                                    {arithmetic.remainingMemory ??
                                                        '—'}{' '}
                                                    memory
                                                </span>
                                                <StatusMark
                                                    tone="fault"
                                                    word="Over-committed"
                                                />
                                            </span>
                                        ) : (
                                            `${arithmetic.remainingCpu} CPU · ${arithmetic.remainingMemory ?? '—'} memory`
                                        ),
                                    },
                                ]}
                            />
                            <p className="text-muted-foreground text-sm">
                                {capacity.note}
                            </p>
                            {capacity.largest === null ? (
                                <p className="text-muted-foreground text-sm">
                                    {capacity.largestUnknownReason ??
                                        'No largest workload is known.'}
                                </p>
                            ) : (
                                <div className="space-y-3">
                                    <KeyValueList
                                        items={[
                                            {
                                                label: 'Largest workload',
                                                value: capacity.largest
                                                    .serviceName,
                                            },
                                            {
                                                label: 'Its footprint',
                                                value: `${formatMillicores(capacity.largest.cpuMillicores)} CPU · ${formatBytes(capacity.largest.memoryMb * 1_048_576) ?? '—'} memory`,
                                            },
                                            {
                                                label: 'After it',
                                                value:
                                                    capacity.afterLargest ===
                                                    null ? (
                                                        <span className="text-muted-foreground">
                                                            Fit is unknown.
                                                        </span>
                                                    ) : (
                                                        <span className="inline-flex flex-wrap items-center gap-2">
                                                            <span>
                                                                {
                                                                    arithmetic.afterLargestCpu
                                                                }{' '}
                                                                CPU ·{' '}
                                                                {arithmetic.afterLargestMemory ??
                                                                    '—'}{' '}
                                                                memory
                                                            </span>
                                                            <StatusMark
                                                                tone={
                                                                    capacity
                                                                        .afterLargest
                                                                        .fits
                                                                        ? 'live'
                                                                        : 'fault'
                                                                }
                                                                word={
                                                                    capacity
                                                                        .afterLargest
                                                                        .fits
                                                                        ? 'Fits'
                                                                        : 'Does not fit'
                                                                }
                                                            />
                                                        </span>
                                                    ),
                                            },
                                        ]}
                                    />
                                    {explanation.length > 0 ? (
                                        <ul className="text-muted-foreground list-disc space-y-1 pl-5 text-sm">
                                            {explanation.map((line) => (
                                                <li key={line}>{line}</li>
                                            ))}
                                        </ul>
                                    ) : (
                                        <p className="text-muted-foreground text-sm">
                                            No placement constraint matched a
                                            label on this node.
                                        </p>
                                    )}
                                </div>
                            )}
                        </div>
                    ) : null}
                </section>

                <section className="space-y-3">
                    <h3 className="font-medium">Labels used for scheduling</h3>
                    {labelList.length === 0 ? (
                        <p className="text-muted-foreground text-sm">
                            No labels. Services can only target this node by
                            role or hostname.
                        </p>
                    ) : (
                        <KeyValueList
                            items={labelList.map((row) => ({
                                label: row.key,
                                value: row.usedByPlacement ? (
                                    <span className="inline-flex flex-wrap items-center gap-2">
                                        <span>{row.value}</span>
                                        <Badge>used by placement</Badge>
                                    </span>
                                ) : (
                                    row.value
                                ),
                            }))}
                        />
                    )}
                </section>
            </div>
        </Panel>
    )
}

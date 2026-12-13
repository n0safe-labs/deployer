'use client'

import { useId, useMemo } from 'react'

import type { FleetNetwork } from '@/domains/fleet/hooks/swarm-hooks'

const WIDTH = 760
const LEFT = 170
const TOP = 96
const BAND = 40
const RIGHT = 24

/**
 * Networks as horizontal bands, their attached containers as dots on them, a line through every
 * network a container is attached to. It is a picture of what the table beside it lists, so it is
 * not itself a control: the table is the keyboard path (select a network there and its band is
 * highlighted here), and a pointer can click a band as a shortcut.
 */
export function NetworkTopology({
    networks,
    selected,
    onSelect,
}: {
    networks: readonly FleetNetwork[]
    selected: string | null
    onSelect: (name: string) => void
}) {
    const titleId = useId()
    const descId = useId()
    const drawn = useMemo(
        () => networks.filter((network) => network.driver !== 'host'),
        [networks]
    )
    const members = useMemo(() => {
        const names = new Set<string>()
        for (const network of networks) {
            for (const attachment of network.attachments)
                names.add(attachment.name)
        }
        return [...names].sort()
    }, [networks])

    const step =
        members.length === 0 ? 0 : (WIDTH - LEFT - RIGHT) / members.length
    const xOf = (index: number) => LEFT + step * index + step / 2
    const yOf = (index: number) => TOP + index * BAND + BAND / 2
    const height = TOP + Math.max(1, drawn.length) * BAND + 16

    const summary = `${String(members.length)} containers across ${String(drawn.length)} networks. ${drawn
        .map(
            (network) =>
                `${network.name}: ${String(network.attachmentCount)} attached`
        )
        .join('; ')}.`

    if (drawn.length === 0 || members.length === 0) {
        return (
            <p className="text-muted-foreground px-4 py-6 text-sm">
                Nothing to draw yet. Containers appear here once they attach to
                a network.
            </p>
        )
    }

    return (
        <div className="overflow-x-auto px-4 py-4">
            <svg
                role="img"
                aria-labelledby={`${titleId} ${descId}`}
                viewBox={`0 0 ${String(WIDTH)} ${String(height)}`}
                className="min-w-[640px] w-full"
            >
                <title id={titleId}>Network topology</title>
                <desc id={descId}>
                    {summary} Use the table to inspect a network.
                </desc>

                {drawn.map((network, row) => {
                    const active = selected === network.name
                    return (
                        <g
                            key={network.id}
                            className="cursor-pointer"
                            onClick={() => {
                                onSelect(network.name)
                            }}
                        >
                            <rect
                                x={0}
                                y={yOf(row) - BAND / 2 + 4}
                                width={WIDTH}
                                height={BAND - 8}
                                rx={8}
                                className={
                                    active
                                        ? 'fill-muted stroke-primary'
                                        : 'fill-muted stroke-border'
                                }
                                strokeWidth={active ? 2 : 1}
                            />
                            <text
                                x={12}
                                y={yOf(row) + 4}
                                className="fill-foreground text-[13px]"
                                style={{ fontWeight: active ? 600 : 400 }}
                            >
                                {network.name.length > 18
                                    ? `${network.name.slice(0, 17)}…`
                                    : network.name}
                            </text>
                            <text
                                x={LEFT - 12}
                                y={yOf(row) + 4}
                                textAnchor="end"
                                className="fill-muted-foreground text-[12px]"
                            >
                                {network.driver}
                            </text>
                        </g>
                    )
                })}

                {members.map((member, column) => {
                    const rows = drawn
                        .map((network, row) =>
                            network.attachments.some(
                                (attachment) => attachment.name === member
                            )
                                ? row
                                : -1
                        )
                        .filter((row) => row >= 0)
                    const first = rows[0]
                    const last = rows[rows.length - 1]
                    const x = xOf(column)
                    return (
                        <g key={member}>
                            <text
                                transform={`translate(${String(x)} ${String(TOP - 10)}) rotate(-35)`}
                                className="fill-foreground text-[12px]"
                            >
                                {member.length > 16
                                    ? `${member.slice(0, 15)}…`
                                    : member}
                            </text>
                            {first !== undefined &&
                            last !== undefined &&
                            first !== last ? (
                                <line
                                    x1={x}
                                    x2={x}
                                    y1={yOf(first)}
                                    y2={yOf(last)}
                                    className="stroke-muted-foreground"
                                    strokeWidth={1.5}
                                />
                            ) : null}
                            {rows.map((row) => (
                                <circle
                                    key={row}
                                    cx={x}
                                    cy={yOf(row)}
                                    r={6}
                                    className="fill-primary stroke-card"
                                    strokeWidth={2}
                                />
                            ))}
                        </g>
                    )
                })}
            </svg>
        </div>
    )
}

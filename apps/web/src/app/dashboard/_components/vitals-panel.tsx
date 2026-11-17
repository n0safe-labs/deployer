'use client'

import {
    ArrowUpRight,
    Cpu,
    Globe,
    HardDrive,
    Info,
    Server,
    ShieldCheck,
    Waypoints,
    type LucideIcon,
} from 'lucide-react'

import { cn } from '@/lib/utils'
import { DashboardAnalytics } from '@/routes'

import { Hint } from './hint'
import { Panel, PanelHeader } from './panel'

import type { ReactNode } from 'react'

export interface Vitals {
    nodes?: { live: number; total: number }
    managers?: number
    exposure?: { label: string; hint: string }
    mesh?: { members: number; up: boolean }
    /** Only set when the metrics source is real (`dataSource !== 'unavailable'`). */
    system?: { cpu: number; memory: number }
}

interface VitalRow {
    key: string
    icon: LucideIcon
    label: string
    value: ReactNode
    suffix?: string
    className?: string
    help: string
}

function Row({ row }: { row: VitalRow }) {
    const Icon = row.icon
    return (
        <div className="flex items-baseline justify-between gap-3 px-4 py-2.5">
            <dt className="text-muted-foreground flex min-w-0 items-center gap-1.5 text-xs">
                <Icon className="size-3.5 shrink-0" aria-hidden />
                <span className="truncate">{row.label}</span>
                <Hint content={row.help}>
                    <Info className="size-3 shrink-0 opacity-60" aria-hidden />
                </Hint>
            </dt>
            <dd
                className={cn(
                    'text-right text-sm font-medium tabular-nums',
                    row.className
                )}
            >
                {row.value}
                {row.suffix ? (
                    <span className="text-muted-foreground ml-1 hidden text-xs font-normal sm:inline">
                        {row.suffix}
                    </span>
                ) : null}
            </dd>
        </div>
    )
}

/**
 * Platform figures, as rows rather than a KPI card strip.
 *
 * Every figure here is one the verdict above may rest on, so it sits in the
 * reader's eye-line next to the verdict instead of claiming a strip of its own
 * at the top of the page. A figure with no source is omitted, never faked.
 */
export function VitalsPanel({ vitals }: { vitals: Vitals }) {
    const rows: VitalRow[] = []

    if (vitals.nodes) {
        rows.push({
            key: 'nodes',
            icon: Server,
            label: 'Nodes live',
            value: `${String(vitals.nodes.live)} / ${String(vitals.nodes.total)}`,
            className:
                vitals.nodes.live === vitals.nodes.total &&
                vitals.nodes.total > 0
                    ? undefined
                    : 'text-status-pending',
            help: 'Nodes seen recently, out of every node registered in the Swarm inventory.',
        })
    }
    if (vitals.managers !== undefined) {
        rows.push({
            key: 'managers',
            icon: ShieldCheck,
            label: 'Managers',
            value: vitals.managers,
            help: 'Swarm managers hold the cluster state. Keep an odd number (3 or 5) so a majority (quorum) survives a failure.',
        })
    }
    if (vitals.exposure) {
        rows.push({
            key: 'exposure',
            icon: Globe,
            label: 'Reachable from',
            value: vitals.exposure.label,
            suffix: vitals.exposure.hint,
            help: 'Which ingress lanes are on: local (this machine), private (mesh members) and public (the internet, through the edge).',
        })
    }
    if (vitals.mesh) {
        rows.push({
            key: 'mesh',
            icon: Waypoints,
            label: 'Mesh',
            value: vitals.mesh.up
                ? `${String(vitals.mesh.members)} members`
                : 'not running',
            className: vitals.mesh.up ? undefined : 'text-status-pending',
            help: 'The WireGuard network nodes use to talk to each other. Members are nodes and operators that joined it.',
        })
    }
    if (vitals.system) {
        rows.push(
            {
                key: 'cpu',
                icon: Cpu,
                label: 'Container CPU',
                value: `${vitals.system.cpu.toFixed(0)}%`,
                className:
                    vitals.system.cpu > 80
                        ? 'text-status-pending'
                        : undefined,
                help: 'Average CPU of containers on the node serving this console. Not fleet-wide.',
            },
            {
                key: 'memory',
                icon: HardDrive,
                label: 'Container memory',
                value: `${vitals.system.memory.toFixed(0)}%`,
                className:
                    vitals.system.memory > 80
                        ? 'text-status-pending'
                        : undefined,
                help: 'Container memory in use versus their limits, on the node serving this console. Not fleet-wide.',
            }
        )
    }

    return (
        <Panel>
            <PanelHeader
                title="Platform"
                meta="nodes · edge · this machine"
                action={
                    vitals.system ? (
                        <DashboardAnalytics.Link className="text-muted-foreground hover:text-foreground inline-flex items-center gap-0.5 text-xs font-medium">
                            Analytics
                            <ArrowUpRight className="size-3" aria-hidden />
                        </DashboardAnalytics.Link>
                    ) : undefined
                }
            />
            {rows.length === 0 ? (
                <p className="text-muted-foreground px-4 py-4 text-sm">
                    No platform figures yet.
                </p>
            ) : (
                <dl className="divide-border/40 divide-y">
                    {rows.map((row) => (
                        <Row key={row.key} row={row} />
                    ))}
                </dl>
            )}
        </Panel>
    )
}

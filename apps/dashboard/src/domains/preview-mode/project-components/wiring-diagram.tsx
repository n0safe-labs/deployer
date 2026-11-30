'use client'

import { connectedTo, serviceName, sortedWiring, targetKind, TARGET_WORD, type TargetKind } from './wiring-model'

import type { PreviewDeployment, PreviewState } from '../types'

/**
 * A small wiring diagram: the previewed service on the left, one line to each thing it is
 * connected to on the right. Plain SVG, no library.
 *
 * Each kind of target has its own line (solid, dotted, dashed) and its own words, so nothing
 * depends on colour. A line that reaches production is heavier and red, and says so.
 */

const ROW = 60
const TOP = 16
const WIDTH = 640
const LEFT_X = 8
const LEFT_W = 164
const RIGHT_X = 300
const RIGHT_W = 332
const NODE_H = 44

interface LineStyle {
    className: string
    /** The same colour as a fill, for the text under a node (written out so Tailwind finds it). */
    fill: string
    dash: string | undefined
    width: number
}

const LINE: Record<TargetKind, LineStyle> = {
    baseline: { className: 'text-muted-foreground', fill: 'fill-muted-foreground', dash: undefined, width: 1.5 },
    environment: { className: 'text-muted-foreground', fill: 'fill-muted-foreground', dash: undefined, width: 1.5 },
    production: { className: 'text-fault', fill: 'fill-fault', dash: undefined, width: 3 },
    peer: { className: 'text-live', fill: 'fill-live', dash: undefined, width: 2 },
    own: { className: 'text-muted-foreground', fill: 'fill-muted-foreground', dash: '2 4', width: 2 },
    stub: { className: 'text-muted-foreground', fill: 'fill-muted-foreground', dash: '6 4', width: 1.5 },
    external: { className: 'text-muted-foreground', fill: 'fill-muted-foreground', dash: '6 4', width: 1.5 },
    denied: { className: 'text-fault', fill: 'fill-fault', dash: '2 3', width: 2 },
}

function clip(text: string, max: number): string {
    return text.length <= max ? text : `${text.slice(0, max - 1)}…`
}

export function WiringDiagram({ state, deployment }: { state: PreviewState; deployment: PreviewDeployment }) {
    const wirings = sortedWiring(state, deployment)
    const owner = serviceName(state, deployment.serviceId)
    if (wirings.length === 0) {
        return <p className="text-muted-foreground text-sm">{owner} has no dependencies, so there is nothing to draw.</p>
    }

    const height = TOP * 2 + wirings.length * ROW - (ROW - NODE_H)
    const centre = height / 2
    const summary = wirings.map((wiring) => `${serviceName(state, wiring.dependencyId)}: ${connectedTo(wiring.resolved, state)}`).join('. ')

    return (
        <figure className="space-y-2">
            <div className="overflow-x-auto">
                <svg role="img" aria-label={`Wiring of the ${owner} preview. ${summary}`} viewBox={`0 0 ${String(WIDTH)} ${String(height)}`} className="h-auto w-full min-w-[560px]">
                    <title>{`Wiring of the ${owner} preview`}</title>

                    {wirings.map((wiring, index) => {
                        const kind = targetKind(state, deployment, wiring.resolved)
                        const style = LINE[kind]
                        const y = TOP + index * ROW + NODE_H / 2
                        const mid = (LEFT_X + LEFT_W + RIGHT_X) / 2
                        return (
                            <g key={wiring.dependencyId} className={style.className}>
                                <path d={`M ${String(LEFT_X + LEFT_W)} ${String(centre)} C ${String(mid)} ${String(centre)}, ${String(mid)} ${String(y)}, ${String(RIGHT_X)} ${String(y)}`} fill="none" stroke="currentColor" strokeWidth={style.width} strokeDasharray={style.dash} />
                                <circle cx={RIGHT_X} cy={y} r={3.5} fill="currentColor" />
                            </g>
                        )
                    })}

                    <g>
                        <rect x={LEFT_X} y={centre - NODE_H / 2} width={LEFT_W} height={NODE_H} rx={8} className="fill-card stroke-border" />
                        <text x={LEFT_X + 12} y={centre - 3} className="fill-foreground text-[14px] font-semibold">
                            {clip(owner, 18)}
                        </text>
                        <text x={LEFT_X + 12} y={centre + 14} className="fill-muted-foreground text-[12px]">
                            {deployment.ref.prNumber === null ? 'preview' : `preview #${String(deployment.ref.prNumber)}`}
                        </text>
                    </g>

                    {wirings.map((wiring, index) => {
                        const kind = targetKind(state, deployment, wiring.resolved)
                        const style = LINE[kind]
                        const top = TOP + index * ROW
                        const prod = kind === 'production'
                        return (
                            <g key={wiring.dependencyId}>
                                <rect x={RIGHT_X} y={top} width={RIGHT_W} height={NODE_H} rx={8} className={prod ? 'fill-card stroke-fault' : 'fill-card stroke-border'} strokeWidth={prod ? 2 : 1} />
                                <text x={RIGHT_X + 12} y={top + 18} className="fill-foreground text-[14px] font-semibold">
                                    {clip(serviceName(state, wiring.dependencyId), 14)}
                                    <tspan className="fill-muted-foreground text-[12px] font-normal">{`  ${TARGET_WORD[kind]}${prod ? ': reaches production' : ''}`}</tspan>
                                </text>
                                <text x={RIGHT_X + 12} y={top + 35} className={`${style.fill} text-[12px]`}>
                                    {clip(connectedTo(wiring.resolved, state), 50)}
                                </text>
                            </g>
                        )
                    })}
                </svg>
            </div>
            <figcaption className="text-muted-foreground text-xs">Solid line: an instance or a peer preview. Dotted: its own copy. Dashed: a stub, an external address or a refusal. Heavy red line: reaches production.</figcaption>
        </figure>
    )
}

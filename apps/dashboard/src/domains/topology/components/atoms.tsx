import { Badge, ProgressBar, cn } from '@deployer/ui/dashboard'

import { EXPOSURE_LABEL, primitiveInfo } from '../types'

import type { DetectionSource, Exposure, PortDecl, Primitive } from '../types'

/**
 * Small pieces every topology screen shows the same way, so "public" and "detected" read
 * identically on the service page, the network map and the import wizard.
 */

export function PrimitiveBadge({ primitive }: { primitive: Primitive }) {
    return <Badge>{primitiveInfo(primitive).label}</Badge>
}

const EXPOSURE_CLASS: Record<Exposure, string> = {
    process: 'text-muted-foreground',
    service: 'text-muted-foreground',
    project: 'text-foreground',
    global: 'text-motion',
    public: 'text-fault',
}

/**
 * How far a port reaches, as a word plus a shape-free colour cue. The colour never carries the
 * meaning alone: the label always says it.
 */
export function ExposureLabel({ exposure, className }: { exposure: Exposure; className?: string }) {
    return (
        <span className={cn('inline-flex items-center gap-1.5 text-sm', EXPOSURE_CLASS[exposure], className)}>
            <span aria-hidden className="inline-block size-1.5 rounded-full bg-current" />
            {EXPOSURE_LABEL[exposure]}
        </span>
    )
}

export const SOURCE_LABEL: Record<DetectionSource, string> = {
    declared: 'You declared it',
    image: 'From the image',
    dockerfile: 'From the Dockerfile',
    compose: 'From the compose file',
    procfile: 'From the Procfile',
    env: 'From an environment variable',
    framework: 'Framework default',
    label: 'From a label',
    listening: 'Seen listening',
    probe: 'Found by probing',
}

export function SourceLabel({ source }: { source: DetectionSource }) {
    return <span className="text-muted-foreground text-sm">{SOURCE_LABEL[source]}</span>
}

/** A detection's trustworthiness: the number says how sure, the label says what to do about it. */
export function ConfidenceBar({ port }: { port: Pick<PortDecl, 'confidence' | 'confirmed' | 'source'> }) {
    if (port.source === 'declared' || port.confirmed) {
        return <span className="text-muted-foreground text-sm">Confirmed</span>
    }
    const percent = Math.round(port.confidence * 100)
    return (
        <div className="w-28">
            <ProgressBar
                value={percent}
                label={`Detection confidence ${String(percent)} percent`}
                tone={port.confidence >= 0.85 ? 'live' : 'idle'}
                showValue
            />
        </div>
    )
}

/** `http 3000`, `postgres 5432`: the way a port is named in a sentence or a table. */
export function PortChip({ port }: { port: Pick<PortDecl, 'name' | 'number' | 'protocol'> }) {
    return (
        <span className="bg-muted text-foreground inline-flex items-center gap-1.5 rounded-md px-2 py-0.5 font-mono text-xs">
            <span>{port.name}</span>
            <span className="text-muted-foreground">{port.number}</span>
            {port.protocol === 'udp' ? <span className="text-muted-foreground">udp</span> : null}
        </span>
    )
}

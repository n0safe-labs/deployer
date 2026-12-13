import { Badge, cn } from '@deployer/ui/dashboard'

import { EXPOSURE_LABEL, primitiveInfo } from '../core/types'

import type { Exposure, PortDecl, Primitive } from '../core/types'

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
export function ExposureLabel({
    exposure,
    className,
}: {
    exposure: Exposure
    className?: string
}) {
    return (
        <span
            className={cn(
                'inline-flex items-center gap-1.5 text-sm',
                EXPOSURE_CLASS[exposure],
                className
            )}
        >
            <span
                aria-hidden
                className="inline-block size-1.5 rounded-full bg-current"
            />
            {EXPOSURE_LABEL[exposure]}
        </span>
    )
}

/** `http 3000`, `postgres 5432`: the way a port is named in a sentence or a table. */
export function PortChip({
    port,
}: {
    port: Pick<PortDecl, 'name' | 'number' | 'protocol'>
}) {
    return (
        <span className="bg-muted text-foreground inline-flex items-center gap-1.5 rounded-md px-2 py-0.5 font-mono text-xs">
            <span>{port.name}</span>
            <span className="text-muted-foreground">{port.number}</span>
            {port.protocol === 'udp' ? (
                <span className="text-muted-foreground">udp</span>
            ) : null}
        </span>
    )
}

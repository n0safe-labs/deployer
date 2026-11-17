'use client'

import {
    MinusCircle,
    Network,
    ShieldCheck,
    TriangleAlert,
    type LucideIcon,
} from 'lucide-react'

import type { IngressState } from '@deployer/fleet-contracts/modules/reachability/index'
import {
    Card,
    CardContent,
    CardDescription,
    CardHeader,
    CardTitle,
} from '@n0safe-labs/ui/components/shadcn/card'
import { cn } from '@n0safe-labs/ui/lib/utils'

type ExposureState = 'public' | 'local' | 'none'

/** The row already names the fact, so the cell answers yes or no — never `public`/`local`/`none`. */
const STATE_LABEL: Record<ExposureState, string> = {
    public: 'Yes',
    local: 'Yes',
    none: 'No',
}

const STATE_DISPLAY: Record<
    ExposureState,
    { icon: LucideIcon; className: string }
> = {
    public: { icon: TriangleAlert, className: 'text-status-pending' },
    local: { icon: Network, className: 'text-status-busy' },
    none: { icon: MinusCircle, className: 'text-status-idle' },
}

/**
 * Plain answers about exposure, computed by the API from the lanes and the edge
 * provider's descriptor — the page never re-derives them, so it cannot disagree
 * with what the supervisors actually do.
 */
export function ExposureCard({
    exposure,
}: {
    exposure: IngressState['exposure']
}) {
    const rows: { label: string; state: ExposureState }[] = [
        {
            label: 'Reachable from the internet',
            state: exposure.reachableFromInternet ? 'public' : 'none',
        },
        {
            label: 'Reachable from another machine',
            state: exposure.reachableOffMachine ? 'local' : 'none',
        },
        {
            label: 'A node opens an inbound port',
            state: exposure.opensInboundPorts ? 'public' : 'none',
        },
        {
            label: 'A node binds its LAN address (same-network join)',
            state: exposure.reachableOnLan ? 'local' : 'none',
        },
        {
            label: 'A provider account carries public traffic',
            state: exposure.usesProviderAccount ? 'public' : 'none',
        },
    ]
    return (
        <Card>
            <CardHeader>
                <CardTitle className="flex items-center gap-2">
                    <ShieldCheck className="size-4" />
                    Exposure
                </CardTitle>
                <CardDescription>
                    What the current lanes add up to.
                </CardDescription>
            </CardHeader>
            <CardContent>
                <ul className="flex flex-col gap-2 text-sm">
                    {rows.map((row) => {
                        const display = STATE_DISPLAY[row.state]
                        const Icon = display.icon
                        return (
                            <li
                                key={row.label}
                                className="flex items-center justify-between gap-4"
                            >
                                <span>{row.label}</span>
                                <span
                                    className={cn(
                                        'flex items-center gap-1',
                                        display.className
                                    )}
                                >
                                    <Icon
                                        className="size-4"
                                        aria-hidden="true"
                                    />
                                    {STATE_LABEL[row.state]}
                                </span>
                            </li>
                        )
                    })}
                </ul>
            </CardContent>
        </Card>
    )
}

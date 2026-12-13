'use client'

import type { RouteErrorProps } from '@/components/states/route-error'
import { ZonesError } from '@/domains/network/zones/panels/zones-error'

/** Renders inside the account's layout, so it must not draw a second frame or title. */
export default function SegmentError(props: RouteErrorProps) {
    return (
        <ZonesError
            {...props}
            area="tunnels"
            reassurance="Your tunnels are not affected."
        />
    )
}

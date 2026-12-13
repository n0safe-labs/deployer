'use client'

import type { RouteErrorProps } from '@/components/states/route-error'
import { ZonesError } from '@/domains/network/zones/panels/zones-error'

export default function SegmentError(props: RouteErrorProps) {
    return (
        <ZonesError
            {...props}
            area="domains"
            reassurance="Your DNS records and group settings are not affected."
        />
    )
}

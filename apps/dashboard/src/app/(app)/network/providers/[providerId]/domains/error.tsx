'use client'

import { ZonesError } from '@/domains/network/zones/zones-error'

import type { RouteErrorProps } from '@/components/states/route-error'

export default function SegmentError(props: RouteErrorProps) {
    return <ZonesError {...props} area="domains" reassurance="Your DNS records and group settings are not affected." />
}

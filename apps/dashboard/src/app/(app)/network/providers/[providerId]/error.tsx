'use client'

import { ZonesError } from '@/domains/network/zones/zones-error'

import type { RouteErrorProps } from '@/components/states/route-error'

/** Renders inside the account's layout, so the header and tabs stay on screen (no second frame or title). */
export default function SegmentError(props: RouteErrorProps) {
    return <ZonesError {...props} area="provider account page" reassurance="The account is not affected." />
}

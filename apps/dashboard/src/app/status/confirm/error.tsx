'use client'

import {
    RouteError,
    type RouteErrorProps,
} from '@/components/states/route-error'

export default function SegmentError(props: RouteErrorProps) {
    return <RouteError {...props} area="subscription confirmation" fullPage />
}

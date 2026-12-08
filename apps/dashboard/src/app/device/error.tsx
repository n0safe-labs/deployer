'use client'

import {
    RouteError,
    type RouteErrorProps,
} from '@/components/states/route-error'

export default function DeviceError(props: RouteErrorProps) {
    return <RouteError {...props} area="CLI approval" fullPage />
}

'use client'

import {
    RouteError,
    type RouteErrorProps,
} from '@/components/states/route-error'

export default function StatusPageError(props: RouteErrorProps) {
    return <RouteError {...props} area="status page" fullPage />
}

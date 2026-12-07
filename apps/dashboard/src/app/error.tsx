'use client'

import {
    RouteError,
    type RouteErrorProps,
} from '@/components/states/route-error'

/** The last boundary inside the root layout: a failure outside the shell's own routes. */
export default function RootError(props: RouteErrorProps) {
    return <RouteError {...props} area="application" fullPage />
}

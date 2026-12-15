'use client'

import {
    RouteError,
    type RouteErrorProps,
} from '@/components/states/route-error'

import { copy } from '@/domains/runbooks/copy'

export default function SegmentError(props: RouteErrorProps) {
    return <RouteError {...props} area={copy.routes.errorArea} />
}

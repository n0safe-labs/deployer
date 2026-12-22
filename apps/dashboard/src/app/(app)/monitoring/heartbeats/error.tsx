'use client'

import {
    RouteError,
    type RouteErrorProps,
} from '@/components/states/route-error'
import { heartbeatCopy } from '@/domains/monitoring/copy'

export default function SegmentError(props: RouteErrorProps) {
    return <RouteError {...props} area={heartbeatCopy.errorArea} />
}

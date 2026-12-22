'use client'

import {
    RouteError,
    type RouteErrorProps,
} from '@/components/states/route-error'
import { CONNECTORS_COPY } from '@/domains/connectors/copy'

export default function SegmentError(props: RouteErrorProps) {
    return <RouteError {...props} area={CONNECTORS_COPY.errorArea} />
}

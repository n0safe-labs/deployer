'use client'

import {
    RouteError,
    type RouteErrorProps,
} from '@/components/states/route-error'
import { compactCopy } from '@/domains/on-call/copy'

export default function SegmentError(props: RouteErrorProps) {
    return <RouteError {...props} area={compactCopy.page.errorArea} />
}

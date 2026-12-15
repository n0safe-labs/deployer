'use client'

import {
    RouteError,
    type RouteErrorProps,
} from '@/components/states/route-error'
import { copy } from '@/domains/secret-rotation/copy'

export default function SegmentError(props: RouteErrorProps) {
    return <RouteError {...props} area={copy.page.errorArea} />
}

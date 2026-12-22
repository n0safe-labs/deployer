'use client'

import {
    RouteError,
    type RouteErrorProps,
} from '@/components/states/route-error'
import { CONFIG_REPO_COPY } from '@/domains/config-repo/models/config-repo-model'

export default function SegmentError(props: RouteErrorProps) {
    return <RouteError {...props} area={CONFIG_REPO_COPY.errorArea} />
}

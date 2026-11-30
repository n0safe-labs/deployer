'use server'

import { InternalMiddlewareErrorHealthCheck } from '@/routes'

export default InternalMiddlewareErrorHealthCheck.Route(
    function HealthCheckPage({
        searchParams,
    }: {
        searchParams: { json?: string }
    }) {
        return searchParams.json ?? '{status: "ko"}'
    }
)

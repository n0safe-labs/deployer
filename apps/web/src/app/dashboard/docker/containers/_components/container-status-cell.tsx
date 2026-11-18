import { Status } from '@/components/dashboard/status/Status'

import type { ContainerRow } from '../_models/container-list.model'

/** Container state with its health check suffix when one is configured. */
export function ContainerStatusCell({
    row,
}: {
    row: Pick<ContainerRow, 'status' | 'health'>
}) {
    return (
        <div className="flex flex-wrap items-center gap-1.5">
            <Status model="container" value={row.status} size="sm" />
            {row.health !== 'none' ? (
                <Status
                    model="containerHealth"
                    value={row.health}
                    form="inline"
                    size="sm"
                />
            ) : null}
        </div>
    )
}

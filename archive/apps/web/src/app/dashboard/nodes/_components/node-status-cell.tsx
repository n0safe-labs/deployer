import { Status } from '@/components/dashboard/status/Status'
import { formatAbsolute } from '@/lib/format/time'

import type { NodeStatus } from '../_utils/node-status'

/**
 * One machine, one cell: its presence word, then the engine's scheduling word
 * only when it is not schedulable. The registry status is never a second
 * vocabulary here — a revoked machine reads "Offline" with the evidence in the
 * title, and the classifier keeps `pause` apart from `drain`.
 */
export function NodeStatusCell({
    status,
    lastSeenAt,
}: {
    status: NodeStatus
    lastSeenAt: string | null
}) {
    const scheduling =
        status.scheduling !== null && status.scheduling !== 'schedulable'
            ? status.scheduling
            : null
    const evidence = status.revoked
        ? 'The registry revoked this node: it is a record, not an incident.'
        : status.presence === 'this-node'
          ? 'This node serves the console you are using.'
          : lastSeenAt === null
            ? 'This node has never reported.'
            : `Last seen ${formatAbsolute(lastSeenAt)}.`
    return (
        <span className="inline-flex flex-wrap items-center gap-x-2 gap-y-1">
            <Status
                model="nodePresence"
                value={status.presence}
                size="sm"
                title={evidence}
            />
            {scheduling === null ? null : (
                <Status
                    model="nodeScheduling"
                    value={scheduling}
                    form="inline"
                    size="sm"
                    title={
                        scheduling === 'paused'
                            ? 'Scheduling is paused: existing tasks stay, new tasks are not placed.'
                            : 'Draining: new tasks are not placed here.'
                    }
                />
            )}
        </span>
    )
}

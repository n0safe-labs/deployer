/**
 * Explicit platform role ceiling for heartbeat monitors.
 *
 * Operators may read monitors, ping history, timelines and evaluator status;
 * admins and superAdmins write. The tenant still comes from
 * `currentOrganizationId()`, never from a caller-supplied organization id.
 */
export const HEARTBEAT_MONITOR_READ_ROLES = [
    'superAdmin',
    'admin',
    'operator',
] as const
export const HEARTBEAT_MONITOR_WRITE_ROLES = ['superAdmin', 'admin'] as const

export function heartbeatMonitorCanRead(
    role: string | null | undefined
): boolean {
    return (
        role !== null &&
        role !== undefined &&
        (HEARTBEAT_MONITOR_READ_ROLES as readonly string[]).includes(role)
    )
}

export function heartbeatMonitorCanWrite(
    role: string | null | undefined
): boolean {
    return (
        role !== null &&
        role !== undefined &&
        (HEARTBEAT_MONITOR_WRITE_ROLES as readonly string[]).includes(role)
    )
}

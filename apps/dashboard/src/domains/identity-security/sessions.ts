export interface DeviceSession {
    readonly id: string
    readonly token: string
    readonly createdAt: string | Date
    readonly updatedAt?: string | Date | null
    readonly expiresAt: string | Date
    readonly ipAddress?: string | null
    readonly userAgent?: string | null
    readonly impersonatedBy?: string | null
}

export interface DeviceRow extends DeviceSession {
    readonly current: boolean
    /** `updatedAt` is the last refresh (Better Auth updates at most once a day); fall back to createdAt. */
    readonly lastUsedAt: string | Date
}

function timeOf(value: string | Date | null | undefined): number {
    if (value === null || value === undefined) return Number.NaN
    return value instanceof Date ? value.getTime() : new Date(value).getTime()
}

export function devicesOf(
    rows: readonly DeviceSession[],
    currentSessionId: string | null | undefined
): DeviceRow[] {
    return rows
        .map((row) => ({
            ...row,
            current:
                currentSessionId !== null &&
                currentSessionId !== undefined &&
                row.id === currentSessionId,
            lastUsedAt: row.updatedAt ?? row.createdAt,
        }))
        .sort((a, b) => {
            const aTime = timeOf(a.createdAt)
            const bTime = timeOf(b.createdAt)
            const aInvalid = Number.isNaN(aTime)
            const bInvalid = Number.isNaN(bTime)
            if (aInvalid && bInvalid) return 0
            if (aInvalid) return 1
            if (bInvalid) return -1
            return bTime - aTime
        })
}

export function otherDevicesOf(rows: readonly DeviceRow[]): DeviceRow[] {
    return rows.filter((row) => !row.current)
}

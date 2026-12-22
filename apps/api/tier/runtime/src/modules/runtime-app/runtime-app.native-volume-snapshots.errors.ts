/** Typed native volume snapshot failures shared by adapters and service. */
export class NativeVolumeSnapshotError extends Error {
    readonly code: string
    readonly reason: string
    readonly statusCode: number
    readonly details: Record<string, unknown>

    constructor(
        code: string,
        reason: string,
        statusCode: number,
        details: Record<string, unknown> = {}
    ) {
        super(reason)
        this.name = 'NativeVolumeSnapshotError'
        this.code = code
        this.reason = reason
        this.statusCode = statusCode
        this.details = details
    }
}

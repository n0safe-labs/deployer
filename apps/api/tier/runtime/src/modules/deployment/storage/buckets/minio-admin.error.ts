/**
 * A MinIO admin/STS call failed. The message names the status and a bounded S3
 * error code; it never contains the root secret or the Authorization header.
 */
export class MinioAdminRequestError extends Error {
    constructor(
        readonly status: number,
        readonly code: string | null,
        detail: string
    ) {
        super(
            `MinIO admin request failed (HTTP ${String(status)}${code === null ? '' : ` ${code}`})${detail === '' ? '' : `: ${detail}`}`
        )
        this.name = 'MinioAdminRequestError'
    }
}

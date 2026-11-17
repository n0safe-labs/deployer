import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'

import { Context, Effect } from 'effect'

export type UploadBundleRecord = {
    uploadId: string
    uploadPath: string
    fileName: string
    fileSize: number
    mimeType: string
    uploadedAt: string
}

export type UploadBundleRegistryShape = {
    readonly register: (
        record: Omit<UploadBundleRecord, 'uploadedAt'> & { uploadedAt?: string }
    ) => Effect.Effect<UploadBundleRecord>
    readonly findByUploadId: (
        uploadId: string
    ) => Effect.Effect<UploadBundleRecord | null>
}

/** Default durable volume; the env override lets a deployment point at its own mount. */
export const DEFAULT_UPLOADS_DIR =
    // eslint-disable-next-line turbo/no-undeclared-env-vars -- runtime volume path, not a build variable
    process.env.DEPLOYER_UPLOADS_DIR ?? '/app/uploads'

function sidecarPath(dir: string, uploadId: string): string | null {
    // `uploadId` is a server-generated UUID; validate anyway so a corrupt job payload can
    // never turn a lookup into a path traversal.
    return /^[A-Za-z0-9-]+$/.test(uploadId)
        ? path.join(dir, `${uploadId}.json`)
        : null
}

function isUploadBundleRecord(value: unknown): value is UploadBundleRecord {
    if (typeof value !== 'object' || value === null) return false
    const record = value as Record<string, unknown>
    return (
        typeof record.uploadId === 'string' &&
        typeof record.uploadPath === 'string' &&
        typeof record.fileName === 'string' &&
        typeof record.fileSize === 'number' &&
        typeof record.mimeType === 'string' &&
        typeof record.uploadedAt === 'string'
    )
}

/**
 * DEPLOY-032: the registry is durable. Each record is a JSON sidecar next to the archive
 * on the uploads volume, so a restart (or a retry after one) still finds the bundle. The
 * map is only a read cache; the directory is constructor state so a spec can isolate it.
 */
export class UploadBundleRegistry extends Context.Service<
    UploadBundleRegistry,
    UploadBundleRegistryShape
>()('runtime/UploadBundleRegistry') {
    static readonly live = class UploadBundleRegistryImpl implements UploadBundleRegistryShape {
        private readonly recordsByUploadId = new Map<
            string,
            UploadBundleRecord
        >()

        constructor(private readonly dir: string = DEFAULT_UPLOADS_DIR) {}

        register(
            record: Omit<UploadBundleRecord, 'uploadedAt'> & {
                uploadedAt?: string
            }
        ): ReturnType<UploadBundleRegistryShape['register']> {
            return Effect.sync(() => {
                const nextRecord: UploadBundleRecord = {
                    ...record,
                    uploadedAt: record.uploadedAt ?? new Date().toISOString(),
                }
                this.recordsByUploadId.set(nextRecord.uploadId, nextRecord)
                const file = sidecarPath(this.dir, nextRecord.uploadId)
                if (file !== null) {
                    mkdirSync(this.dir, { recursive: true })
                    writeFileSync(file, JSON.stringify(nextRecord), 'utf8')
                }
                return nextRecord
            })
        }

        findByUploadId(
            uploadId: string
        ): ReturnType<UploadBundleRegistryShape['findByUploadId']> {
            return Effect.sync(() => {
                const cached = this.recordsByUploadId.get(uploadId)
                if (cached) return cached
                const file = sidecarPath(this.dir, uploadId)
                if (file === null || !existsSync(file)) return null
                try {
                    const parsed: unknown = JSON.parse(
                        readFileSync(file, 'utf8')
                    )
                    if (!isUploadBundleRecord(parsed)) return null
                    this.recordsByUploadId.set(uploadId, parsed)
                    return parsed
                } catch {
                    return null
                }
            })
        }
    }
}

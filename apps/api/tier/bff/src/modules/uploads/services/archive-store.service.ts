import { createHash } from 'node:crypto'
import { basename, extname } from 'node:path'

import { Context, Effect } from 'effect'

import {
    UPLOAD_ARCHIVE_EXTENSIONS,
    UPLOAD_ARCHIVE_MAX_BYTES,
    type UploadArchiveView,
} from '@deployer/bff-contracts/modules/uploads'

import {
    UploadArchiveConflictError,
    UploadArchiveInvalidError,
    UploadArchiveNotFoundError,
} from '../uploads.errors'

/**
 * An archive the add-service form uploaded.
 *
 * ── WHAT IS STORED, AND FOR HOW LONG ────────────────────────────────────────
 * The bytes live in this process, keyed by the id the client generated, until the
 * TTL or the memory budget evicts them. That is enough to prove the whole path
 * (file in, validated, addressable by a stable id) while the service record still
 * has no field for an archive. It is NOT durable: a restart loses every entry,
 * which is why the dashboard keeps the tab's `File` too and says so.
 *
 * ── WHY THE VALIDATION IS HERE AND NOT ONLY IN ZOD ──────────────────────────
 * `.max()` on `z.file()` reads the file to test its length. The extension, the
 * declared MIME and the magic bytes are checked after the bytes are read, so a
 * `.zip` that is really an executable is refused before it is stored. The client
 * checks the same three things early, for a message before the round trip.
 *
 * ── WHY IT IS IN MEMORY ─────────────────────────────────────────────────────
 * The durable upload path (`runtime`'s `/upload-bundle` → `DEPLOYER_UPLOADS_DIR`)
 * belongs to a service that does not exist yet. When the service record can name
 * an archive, this store is replaced by that one; until then, a bounded map is
 * the smallest thing that keeps a real file.
 */

/** 192 MiB across all entries; the oldest are dropped to stay under it. */
const MAX_STORE_BYTES = 192 * 1024 * 1024

/** An hour is a test window, not a promise: the archive is not a deliverable yet. */
const TTL_MS = 60 * 60 * 1000

const MIME_TYPES = new Set([
    'application/zip',
    'application/x-zip-compressed',
    'application/gzip',
    'application/x-gzip',
    'application/x-tar',
    'application/octet-stream',
])

interface StoredArchive {
    readonly archiveId: string
    readonly fileName: string
    readonly mimeType: string
    readonly fileSize: number
    readonly sha256: string
    readonly storedAt: string
    readonly expiresAt: string
    readonly storedAtMs: number
    readonly bytes: Uint8Array
}

/** `.tar.gz` reports `.gz`, which is in the allowlist, so one lookup covers both. */
function isAllowedExtension(fileName: string): boolean {
    const extension = extname(fileName.toLowerCase())
    return (UPLOAD_ARCHIVE_EXTENSIONS as readonly string[]).includes(extension)
}

/** Zip local/central headers, gzip's magic, or a tar header at offset 257. */
function matchesMagic(fileName: string, bytes: Uint8Array): boolean {
    const extension = extname(fileName.toLowerCase())
    if (extension === '.zip' && bytes.byteLength >= 4) {
        const [a, b, c, d] = bytes
        return (
            a === 0x50 &&
            b === 0x4b &&
            (c === 0x03 || c === 0x05 || c === 0x07) &&
            (d === 0x04 || d === 0x06 || d === 0x08)
        )
    }
    if (extension === '.gz' && bytes.byteLength >= 2) {
        return bytes[0] === 0x1f && bytes[1] === 0x8b
    }
    if (bytes.byteLength >= 262) {
        return new TextDecoder().decode(bytes.subarray(257, 262)) === 'ustar'
    }
    return false
}

function summaryOf(entry: StoredArchive): UploadArchiveView {
    return {
        archiveId: entry.archiveId,
        fileName: entry.fileName,
        fileSize: entry.fileSize,
        mimeType: entry.mimeType,
        sha256: entry.sha256,
        storedAt: entry.storedAt,
        expiresAt: entry.expiresAt,
    }
}

class ArchiveStoreServiceImpl {
    /** State as constructor arguments with defaults, so a spec passes its own. */
    constructor(
        private readonly entries = new Map<string, StoredArchive>(),
        private readonly maxStoreBytes = MAX_STORE_BYTES,
        private readonly ttlMs = TTL_MS
    ) {}

    private purge(now = Date.now()): void {
        for (const [id, entry] of this.entries) {
            if (entry.storedAtMs + this.ttlMs <= now) this.entries.delete(id)
        }
    }

    private totalBytes(): number {
        let total = 0
        for (const entry of this.entries.values()) total += entry.fileSize
        return total
    }

    /** Oldest-first eviction, so one large test upload cannot leave the store over budget. */
    private evictFor(size: number): void {
        while (this.totalBytes() + size > this.maxStoreBytes) {
            const oldest = this.entries.keys().next()
            if (oldest.done === true) return
            this.entries.delete(oldest.value)
        }
    }

    put(
        archiveId: string,
        file: File
    ): Effect.Effect<
        UploadArchiveView,
        UploadArchiveInvalidError | UploadArchiveConflictError
    > {
        return Effect.gen({ self: this }, function* () {
            this.purge()

            const fileName = basename(file.name.trim())
            if (fileName === '' || fileName === '.' || fileName === '..') {
                return yield* new UploadArchiveInvalidError({
                    reason: 'The archive has no file name.',
                })
            }
            if (!isAllowedExtension(fileName)) {
                return yield* new UploadArchiveInvalidError({
                    reason: 'The archive is a .zip, .tar, .tgz or .tar.gz file.',
                })
            }
            if (file.size <= 0) {
                return yield* new UploadArchiveInvalidError({
                    reason: 'The archive is empty.',
                })
            }
            if (file.size > UPLOAD_ARCHIVE_MAX_BYTES) {
                return yield* new UploadArchiveInvalidError({
                    reason: 'The archive is larger than the 64 MiB limit.',
                })
            }
            if (file.size > this.maxStoreBytes) {
                return yield* new UploadArchiveInvalidError({
                    reason: `The archive is larger than the ${String(Math.round(this.maxStoreBytes / 1024 / 1024))} MiB preview store.`,
                })
            }
            const declared = file.type.trim().toLowerCase()
            if (declared !== '' && !MIME_TYPES.has(declared)) {
                return yield* new UploadArchiveInvalidError({
                    reason: `${declared} is not an archive type.`,
                })
            }

            const bytes = yield* Effect.tryPromise({
                try: () => file.arrayBuffer(),
                catch: () =>
                    new UploadArchiveInvalidError({
                        reason: 'The archive could not be read in the browser.',
                    }),
            }).pipe(Effect.map((buffer) => new Uint8Array(buffer)))

            if (bytes.byteLength !== file.size) {
                return yield* new UploadArchiveInvalidError({
                    reason: 'The archive was cut short while uploading.',
                })
            }
            const extension = extname(fileName.toLowerCase())
            if (!matchesMagic(fileName, bytes)) {
                return yield* new UploadArchiveInvalidError({
                    reason: `The file does not look like ${extension}. Upload the archive itself, not a renamed file.`,
                })
            }

            const sha256 = createHash('sha256').update(bytes).digest('hex')
            const existing = this.entries.get(archiveId)
            if (existing !== undefined) {
                // A retry of the same selection: answer with what is already stored.
                if (existing.sha256 === sha256) return summaryOf(existing)
                return yield* new UploadArchiveConflictError({ archiveId })
            }

            this.evictFor(bytes.byteLength)

            const storedAtMs = Date.now()
            const entry: StoredArchive = {
                archiveId,
                fileName,
                fileSize: bytes.byteLength,
                mimeType:
                    declared === '' ? 'application/octet-stream' : declared,
                sha256,
                storedAt: new Date(storedAtMs).toISOString(),
                expiresAt: new Date(storedAtMs + this.ttlMs).toISOString(),
                storedAtMs,
                bytes,
            }
            this.entries.set(archiveId, entry)
            return summaryOf(entry)
        })
    }

    get(
        archiveId: string
    ): Effect.Effect<UploadArchiveView, UploadArchiveNotFoundError> {
        return Effect.gen({ self: this }, function* () {
            this.purge()
            const entry = this.entries.get(archiveId)
            if (entry === undefined) {
                return yield* new UploadArchiveNotFoundError({ archiveId })
            }
            return summaryOf(entry)
        })
    }
}

export type ArchiveStoreShape = ArchiveStoreServiceImpl

export class ArchiveStoreService extends Context.Service<
    ArchiveStoreService,
    ArchiveStoreShape
>()('bff/ArchiveStoreService') {
    static readonly live = ArchiveStoreServiceImpl
}

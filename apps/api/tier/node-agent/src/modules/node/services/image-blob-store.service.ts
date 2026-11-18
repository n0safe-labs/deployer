import { createHash, randomUUID } from 'node:crypto'
import {
    chmod,
    mkdir,
    readFile,
    readdir,
    rename,
    unlink,
    writeFile,
} from 'node:fs/promises'
import { join } from 'node:path'

import { Context, Effect } from 'effect'

import { resolveDataDir } from '../../../config/node-agent.env'

import {
    ImageDigestInvalid,
    ImageDigestMismatch,
    ImageStoreUnavailable,
} from '../image-distribution.errors'

/**
 * The node's digest-addressed image store (NET-079).
 *
 * A blob is addressed by the sha256 of its bytes, and it is hashed BEFORE it is written: bytes that do not match the
 * digest they were offered as never reach the disk, so nothing the runner later loads can be a different image than
 * the one it asked for. Reads re-hash on the caller's side (the mesh fetch verifies again), which makes a corrupted
 * local file a refusal rather than a wrong image under a right name.
 *
 * Files, not a registry: one node's store is `images/sha256/<hex>.blob` under its state directory, 0600 in a 0700
 * directory. The same bytes a peer serves are the same address everywhere, so distribution needs no manifest.
 */

const DIGEST = /^sha256:([0-9a-f]{64})$/

/** 64 MiB: the same ceiling the mesh contract enforces, so a blob that can be sent can be stored. */
export const MAX_IMAGE_BLOB_BYTES = 64 * 1024 * 1024

export type ImageBlob = {
    readonly digest: string
    readonly data: Uint8Array
}

export type ImageBlobStoreShape = {
    /** Verifies, then writes atomically. A duplicate is `stored: false` and rewrites nothing. */
    readonly put: (
        digest: string,
        data: Uint8Array
    ) => Effect.Effect<
        {
            readonly digest: string
            readonly size: number
            readonly stored: boolean
        },
        ImageDigestInvalid | ImageDigestMismatch | ImageStoreUnavailable
    >
    readonly has: (digest: string) => Effect.Effect<boolean>
    /** The bytes, or null when this node does not hold that digest. */
    readonly get: (
        digest: string
    ) => Effect.Effect<ImageBlob | null, ImageStoreUnavailable>
    readonly list: () => Effect.Effect<readonly string[], ImageStoreUnavailable>
    readonly remove: (digest: string) => Effect.Effect<boolean>
}

const hexOf = (digest: string): string | null =>
    DIGEST.exec(digest)?.[1] ?? null

export class ImageBlobStore extends Context.Service<
    ImageBlobStore,
    ImageBlobStoreShape
>()('node-agent/ImageBlobStore') {
    static readonly live = class ImageBlobStoreImpl implements ImageBlobStoreShape {
        private readonly root: string

        constructor(
            stateDir: string = resolveDataDir({
                NODE_AGENT_DATA_DIR: process.env.NODE_AGENT_DATA_DIR,
            })
        ) {
            this.root = join(stateDir, 'images', 'sha256')
        }

        private pathFor(digest: string): string | null {
            const hex = hexOf(digest)
            return hex === null ? null : join(this.root, `${hex}.blob`)
        }

        put(
            digest: string,
            data: Uint8Array
        ): ReturnType<ImageBlobStoreShape['put']> {
            return Effect.gen({ self: this }, function* () {
                const path = this.pathFor(digest)
                if (path === null)
                    return yield* new ImageDigestInvalid({ digest })
                if (data.byteLength > MAX_IMAGE_BLOB_BYTES)
                    return yield* new ImageDigestMismatch({
                        digest,
                        actual: `${String(data.byteLength)} bytes (over the ${String(MAX_IMAGE_BLOB_BYTES)} limit)`,
                    })
                const actual = `sha256:${createHash('sha256').update(data).digest('hex')}`
                if (actual !== digest)
                    return yield* new ImageDigestMismatch({ digest, actual })

                const exists = yield* this.has(digest)
                if (exists)
                    return { digest, size: data.byteLength, stored: false }

                yield* this.io('put', async () => {
                    await mkdir(this.root, { recursive: true, mode: 0o700 })
                    // A temp name in the same directory: rename is atomic, so a half-written blob is never a blob.
                    const temp = join(this.root, `.${randomUUID()}.tmp`)
                    await writeFile(temp, data, { mode: 0o600 })
                    await chmod(temp, 0o600)
                    await rename(temp, path)
                })
                return { digest, size: data.byteLength, stored: true }
            })
        }

        has(digest: string): ReturnType<ImageBlobStoreShape['has']> {
            return Effect.gen({ self: this }, function* () {
                const path = this.pathFor(digest)
                if (path === null) return false
                return yield* Effect.tryPromise({
                    try: async () => {
                        const bytes = await readFile(path)
                        return bytes.byteLength > 0
                    },
                    catch: () => false,
                }).pipe(Effect.orElseSucceed(() => false))
            })
        }

        get(digest: string): ReturnType<ImageBlobStoreShape['get']> {
            return Effect.gen({ self: this }, function* () {
                const path = this.pathFor(digest)
                if (path === null) return null
                return yield* this.io('read', async () => {
                    try {
                        const data = await readFile(path)
                        return { digest, data: new Uint8Array(data) }
                    } catch (error) {
                        if (
                            typeof error === 'object' &&
                            error !== null &&
                            'code' in error &&
                            error.code === 'ENOENT'
                        )
                            return null
                        throw error
                    }
                }).pipe(
                    Effect.catchTag('ImageStoreUnavailable', () =>
                        Effect.succeed(null)
                    )
                )
            })
        }

        list(): ReturnType<ImageBlobStoreShape['list']> {
            return Effect.gen({ self: this }, function* () {
                return yield* this.io('list', async () => {
                    try {
                        const entries = await readdir(this.root)
                        return entries
                            .filter((entry) => entry.endsWith('.blob'))
                            .map((entry) => `sha256:${entry.slice(0, -5)}`)
                            .sort()
                    } catch (error) {
                        if (
                            typeof error === 'object' &&
                            error !== null &&
                            'code' in error &&
                            error.code === 'ENOENT'
                        )
                            return []
                        throw error
                    }
                })
            })
        }

        remove(digest: string): ReturnType<ImageBlobStoreShape['remove']> {
            return Effect.gen({ self: this }, function* () {
                const path = this.pathFor(digest)
                if (path === null) return false
                return yield* Effect.tryPromise({
                    try: async () => {
                        await unlink(path)
                        return true
                    },
                    catch: () => false,
                }).pipe(Effect.orElseSucceed(() => false))
            })
        }

        /** Every filesystem failure becomes the one typed error, naming the operation: a path is never echoed back. */
        private io<A>(
            operation: string,
            run: () => Promise<A>
        ): Effect.Effect<A, ImageStoreUnavailable> {
            return Effect.tryPromise({
                try: run,
                catch: () => new ImageStoreUnavailable({ operation }),
            })
        }
    }
}

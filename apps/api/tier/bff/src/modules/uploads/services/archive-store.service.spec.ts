import { Effect } from 'effect'
import { describe, expect, it } from 'vitest'

import {
    UploadArchiveConflictError,
    UploadArchiveInvalidError,
} from '../uploads.errors'

import { ArchiveStoreService } from './archive-store.service'

const ID = '123e4567-e89b-42d3-a456-426614174000'

/** The four local-file-header bytes a real zip starts with; the store reads no further. */
const ZIP = new Uint8Array([0x50, 0x4b, 0x03, 0x04, 0x14, 0x00])

function archive(name: string, bytes: Uint8Array<ArrayBuffer> = ZIP): File {
    return new File([bytes], name, { type: 'application/zip' })
}

const store = new ArchiveStoreService.live()

describe('ArchiveStoreService', () => {
    it('keeps the bytes under the client id and answers again by it', async () => {
        const file = archive('api-2.4.zip')
        const stored = await Effect.runPromise(store.put(ID, file))
        expect(stored).toMatchObject({
            archiveId: ID,
            fileName: 'api-2.4.zip',
            fileSize: ZIP.byteLength,
            mimeType: 'application/zip',
        })
        expect(stored.sha256).toMatch(/^[0-9a-f]{64}$/)

        const read = await Effect.runPromise(store.get(ID))
        expect(read.sha256).toBe(stored.sha256)
    })

    it('refuses a file that is renamed rather than archived', async () => {
        const outcome = await Effect.runPromise(
            store
                .put(
                    '223e4567-e89b-42d3-a456-426614174000',
                    archive('notes.zip', new TextEncoder().encode('not a zip'))
                )
                .pipe(
                    Effect.match({
                        onFailure: (error) => error,
                        onSuccess: () => null,
                    })
                )
        )
        expect(outcome).toBeInstanceOf(UploadArchiveInvalidError)
    })

    it('refuses a different file under an id already used', async () => {
        const id = '323e4567-e89b-42d3-a456-426614174001'
        await Effect.runPromise(store.put(id, archive('api-2.5.zip')))
        const outcome = await Effect.runPromise(
            store
                .put(
                    id,
                    archive(
                        'api-2.6.zip',
                        new Uint8Array([0x50, 0x4b, 0x05, 0x06])
                    )
                )
                .pipe(
                    Effect.match({
                        onFailure: (error) => error,
                        onSuccess: () => null,
                    })
                )
        )
        expect(outcome).toBeInstanceOf(UploadArchiveConflictError)
    })
})

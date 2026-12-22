import { Effect } from 'effect'
import { describe, expect, it, vi } from 'vitest'

import { StorageBucketClientsPort } from '../storage-buckets.clients.port'

import { StorageBucketsService } from './storage-buckets.service'

/**
 * Forwarding only: the runtime owns project/operator access and every bucket
 * and object rule. The BFF must pass the exact input and surface the runtime's
 * own refusal unchanged.
 */
function makeService(runtime: Record<string, unknown>) {
    return {
        service: new StorageBucketsService.live(),
        run: <A, E>(effect: Effect.Effect<A, E, unknown>) =>
            Effect.runPromise(
                effect.pipe(
                    Effect.provideService(StorageBucketClientsPort, {
                        effectFor: () => runtime,
                    } as never)
                ) as Effect.Effect<A, E>
            ),
    }
}

describe('StorageBucketsService object browser forwarding', () => {
    it('forwards object list and stat inputs unchanged', async () => {
        const list = vi.fn(() => Effect.succeed({ objects: [] }))
        const stat = vi.fn(() =>
            Effect.succeed({ key: 'reports/a.csv', etag: 'e1' })
        )
        const { service, run } = makeService({
            objects: { list, stat },
        })
        const listInput = {
            params: { bucketId: 'bucket-1' },
            query: {
                prefix: 'reports',
                delimiter: '/',
                continuationToken: 'tok',
                limit: 25,
            },
        }
        await expect(run(service.objectsList(listInput))).resolves.toEqual({
            objects: [],
        })
        expect(list).toHaveBeenCalledWith(listInput)

        const statInput = {
            params: { bucketId: 'bucket-1' },
            query: { key: 'reports/a.csv' },
        }
        await expect(
            run(service.objectsStat(statInput))
        ).resolves.toMatchObject({ key: 'reports/a.csv' })
        expect(stat).toHaveBeenCalledWith(statInput)
    })

    it('forwards download, upload, presign and guarded delete operations', async () => {
        const download = vi.fn(() =>
            Effect.succeed({ key: 'a.txt', bodyBase64: 'aGVsbG8=' })
        )
        const upload = vi.fn(() =>
            Effect.succeed({ key: 'a.txt', sizeBytes: 5, etag: 'e1' })
        )
        const presignGet = vi.fn(() =>
            Effect.succeed({ url: 'https://s3.test/get', method: 'GET' })
        )
        const presignPut = vi.fn(() =>
            Effect.succeed({ url: 'https://s3.test/put', method: 'PUT' })
        )
        const remove = vi.fn(() =>
            Effect.succeed({ success: true, key: 'a.txt' })
        )
        const { service, run } = makeService({
            objects: {
                download,
                upload,
                presignGet,
                presignPut,
                delete: remove,
            },
        })

        const downloadInput = {
            params: { bucketId: 'bucket-1' },
            body: { key: 'a.txt' },
        }
        await run(service.objectsDownload(downloadInput))
        expect(download).toHaveBeenCalledWith(downloadInput)

        const uploadInput = {
            params: { bucketId: 'bucket-1' },
            body: { key: 'a.txt', bodyBase64: 'aGVsbG8=' },
        }
        await run(service.objectsUpload(uploadInput))
        expect(upload).toHaveBeenCalledWith(uploadInput)

        const presignGetInput = {
            params: { bucketId: 'bucket-1' },
            body: { key: 'a.txt', expiresSeconds: 60 },
        }
        await run(service.objectsPresignGet(presignGetInput))
        expect(presignGet).toHaveBeenCalledWith(presignGetInput)

        const presignPutInput = {
            params: { bucketId: 'bucket-1' },
            body: {
                key: 'a.txt',
                expiresSeconds: 60,
                contentType: 'text/plain',
            },
        }
        await run(service.objectsPresignPut(presignPutInput))
        expect(presignPut).toHaveBeenCalledWith(presignPutInput)

        const deleteInput = {
            params: { bucketId: 'bucket-1' },
            body: { key: 'a.txt', confirm: true as const, expectedEtag: 'e1' },
        }
        await run(service.objectsDelete(deleteInput))
        expect(remove).toHaveBeenCalledWith(deleteInput)
    })

    it('forwards measure-all input/actor behavior and the run ledger unchanged', async () => {
        const measureAll = vi.fn(() =>
            Effect.succeed({ runId: 'run-1', status: 'partial' })
        )
        const measureRuns = vi.fn(() =>
            Effect.succeed({ data: [], lease: null })
        )
        const { service, run } = makeService({ measureAll, measureRuns })
        const input = {
            params: {},
            query: {},
            body: { trigger: 'manual' as const },
        }
        await run(service.measureAll(input as never))
        expect(measureAll).toHaveBeenCalledWith(input)
        await run(
            service.measureRuns({
                query: { limit: 10 },
            })
        )
        expect(measureRuns).toHaveBeenCalledWith({ query: { limit: 10 } })
    })

    it('propagates a runtime dependency/conflict refusal instead of faking an empty page', async () => {
        const refusal = new Error(
            'ObjectStorageUnavailable: dependency: object-storage provider'
        )
        const { service, run } = makeService({
            objects: { list: vi.fn(() => Effect.fail(refusal)) },
        })
        await expect(
            run(
                service.objectsList({
                    params: { bucketId: 'bucket-1' },
                    query: { limit: 100 },
                })
            )
        ).rejects.toBe(refusal)
    })
})

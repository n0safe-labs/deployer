import { Effect } from 'effect'
import { describe, expect, it, vi } from 'vitest'

import { StorageBucketClientsPort } from '../storage-buckets.clients.port'

import { StorageProductsService } from './storage-products.service'

/**
 * Forwarding only: the runtime owns the S3 apply and every access rule. The
 * BFF must pass the exact input and hand back the runtime's own shape, so a
 * policy refusal or a recorded-only revocation is never softened here.
 */
function makeService(runtime: Record<string, unknown>) {
    return {
        service: new StorageProductsService.live(),
        run: <A, E>(effect: Effect.Effect<A, E, unknown>) =>
            Effect.runPromise(
                effect.pipe(
                    Effect.provideService(StorageBucketClientsPort, {
                        bindEffect: () => runtime,
                    } as never)
                ) as Effect.Effect<A, E>
            ),
    }
}

describe('StorageProductsService forwarding', () => {
    it('forwards a policy read with its params', async () => {
        const get = vi.fn(() =>
            Effect.succeed({ policy: { status: 'applied' } })
        )
        const { service, run } = makeService({
            policy: { get },
            credentials: {},
        })
        const result = await run(
            service.getPolicy({ params: { bucketId: 'bucket-1' } })
        )
        expect(get).toHaveBeenCalledWith({
            params: { bucketId: 'bucket-1' },
        })
        expect(result).toEqual({ policy: { status: 'applied' } })
    })

    it('forwards a policy write body unchanged', async () => {
        const put = vi.fn(() =>
            Effect.succeed({ bucketId: 'bucket-1', status: 'applied' })
        )
        const { service, run } = makeService({
            policy: { put },
            credentials: {},
        })
        const body = { visibility: 'public-read' as const }
        await run(
            service.putPolicy({
                params: { bucketId: 'bucket-1' },
                body,
            })
        )
        expect(put).toHaveBeenCalledWith({
            params: { bucketId: 'bucket-1' },
            body,
        })
    })

    it('forwards a policy removal with its params', async () => {
        const remove = vi.fn(() => Effect.succeed({ removed: true as const }))
        const { service, run } = makeService({
            policy: { delete: remove },
            credentials: {},
        })
        const result = await run(
            service.removePolicy({ params: { bucketId: 'bucket-1' } })
        )
        expect(remove).toHaveBeenCalledWith({
            params: { bucketId: 'bucket-1' },
        })
        expect(result).toEqual({ removed: true })
    })

    it('forwards a credential list with its params', async () => {
        const list = vi.fn(() =>
            Effect.succeed({
                data: [{ accessKeyId: 'LIVEKEY', status: 'active' }],
            })
        )
        const { service, run } = makeService({
            policy: {},
            credentials: { list },
        })
        const result = await run(
            service.listCredentials({ params: { bucketId: 'bucket-1' } })
        )
        expect(list).toHaveBeenCalledWith({
            params: { bucketId: 'bucket-1' },
        })
        expect(result).toEqual({
            data: [{ accessKeyId: 'LIVEKEY', status: 'active' }],
        })
        expect(JSON.stringify(result)).not.toContain('secret')
    })

    it('forwards a credential rotation with its body unchanged', async () => {
        const rotate = vi.fn(() =>
            Effect.succeed({
                credential: { accessKeyId: 'NEWKEY', status: 'active' },
                notes: ['minted'],
            })
        )
        const { service, run } = makeService({
            policy: {},
            credentials: { rotate },
        })
        await run(
            service.rotateCredential({
                params: { bucketId: 'bucket-1' },
                body: { expiresSeconds: 3600 },
            })
        )
        expect(rotate).toHaveBeenCalledWith({
            params: { bucketId: 'bucket-1' },
            body: { expiresSeconds: 3600 },
        })
    })

    it('propagates a runtime refusal unchanged instead of softening it', async () => {
        const refusal = new Error(
            'HTTP 403: the object store refused the policy'
        )
        const put = vi.fn(() => Effect.fail(refusal))
        const { service, run } = makeService({
            policy: { put },
            credentials: {},
        })
        const error = await run(
            service.putPolicy({
                params: { bucketId: 'bucket-1' },
                body: { visibility: 'public-read' as const },
            })
        ).catch((cause: unknown) => cause)
        expect(error).toBe(refusal)
    })

    it('forwards a recorded-only revocation unchanged', async () => {
        const revoke = vi.fn(() =>
            Effect.succeed({
                credential: { accessKeyId: 'OLDKEY', status: 'revoked' },
                backendRevocation: 'recorded-only',
                reason: 'MinIO STS has no per-key revoke',
            })
        )
        const { service, run } = makeService({
            policy: {},
            credentials: { revoke },
        })
        const result = await run(
            service.revokeCredential({
                params: { bucketId: 'bucket-1' },
                body: { accessKeyId: 'OLDKEY' },
            })
        )
        expect(revoke).toHaveBeenCalledWith({
            params: { bucketId: 'bucket-1' },
            body: { accessKeyId: 'OLDKEY' },
        })
        expect(result).toEqual({
            credential: { accessKeyId: 'OLDKEY', status: 'revoked' },
            backendRevocation: 'recorded-only',
            reason: 'MinIO STS has no per-key revoke',
        })
    })
})

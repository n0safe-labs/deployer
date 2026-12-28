import { Context, Effect } from 'effect'

import { storageContract } from '@deployer/bff-contracts/modules/storage'

import { StorageBucketClientsPort } from '../storage-buckets.clients.port'

import type { ContractRouterClient } from '@orpc/contract'

type StorageProductClient = ContractRouterClient<typeof storageContract>
type PolicyGetInput = Parameters<StorageProductClient['policy']['get']>[0]
type PolicyPutInput = Parameters<StorageProductClient['policy']['put']>[0]
type PolicyDeleteInput = Parameters<StorageProductClient['policy']['delete']>[0]
type CredentialListInput = Parameters<
    StorageProductClient['credentials']['list']
>[0]
type CredentialRotateInput = Parameters<
    StorageProductClient['credentials']['rotate']
>[0]
type CredentialRevokeInput = Parameters<
    StorageProductClient['credentials']['revoke']
>[0]

function storageProductClient() {
    return Effect.gen(function* () {
        const clients = yield* StorageBucketClientsPort
        return clients.bindEffect('runtime', storageContract)
    })
}

/**
 * The runtime's policy/credential surface, forwarded with the caller's
 * credentials.
 *
 * The runtime owns every rule: project/operator access, the real S3 `?policy`
 * apply, the MinIO STS mint and the external-S3 refusal. The BFF re-shapes
 * nothing and never sees a secret; a failed apply reaches the person with the
 * runtime's sentence.
 */
class StorageProductsServiceImpl {
    getPolicy(input: PolicyGetInput) {
        return Effect.gen(function* () {
            const runtime = yield* storageProductClient()
            return yield* runtime.policy.get(input)
        })
    }

    putPolicy(input: PolicyPutInput) {
        return Effect.gen(function* () {
            const runtime = yield* storageProductClient()
            return yield* runtime.policy.put(input)
        })
    }

    removePolicy(input: PolicyDeleteInput) {
        return Effect.gen(function* () {
            const runtime = yield* storageProductClient()
            return yield* runtime.policy.delete(input)
        })
    }

    listCredentials(input: CredentialListInput) {
        return Effect.gen(function* () {
            const runtime = yield* storageProductClient()
            return yield* runtime.credentials.list(input)
        })
    }

    rotateCredential(input: CredentialRotateInput) {
        return Effect.gen(function* () {
            const runtime = yield* storageProductClient()
            return yield* runtime.credentials.rotate(input)
        })
    }

    revokeCredential(input: CredentialRevokeInput) {
        return Effect.gen(function* () {
            const runtime = yield* storageProductClient()
            return yield* runtime.credentials.revoke(input)
        })
    }
}

export type StorageProductsServiceShape = StorageProductsServiceImpl

export class StorageProductsService extends Context.Service<
    StorageProductsService,
    StorageProductsServiceShape
>()('bff/StorageProductsService') {
    static readonly live = StorageProductsServiceImpl
}

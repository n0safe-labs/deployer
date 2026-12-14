import { Controller } from '@nestjs/common'
import { Implement } from '@orpc/nest'

import { storageContract } from '@deployer/bff-contracts/modules/storage'
import { accessDelegated, procedure } from '@deployer/nest-effect'

import { requireAuth } from '@deployer/shared/core/modules/auth/orpc/middlewares/middlewares'

import { StorageProductsService } from '../services/storage-products.service'

/**
 * Bucket access policy and credentials — the runtime's C08 surface.
 *
 * The runtime owns project/operator access and the real backend apply; the BFF
 * forwards the caller's credentials and the runtime's own shapes. A refusal (a
 * failed policy apply, the external-S3 rotation rule) reaches the person
 * unchanged, and no procedure here can return a secret.
 */
const DELEGATED =
    'the runtime owns project/operator access and every bucket policy/credential rule; the BFF forwards the caller credentials'

@Controller()
export class StorageProductsController {
    @Implement(storageContract.policy.get)
    getPolicy() {
        return procedure(storageContract.policy.get)
            .use(requireAuth())
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const products = yield* StorageProductsService
                return yield* products.getPolicy(input)
            })
    }

    @Implement(storageContract.policy.put)
    putPolicy() {
        return procedure(storageContract.policy.put)
            .use(requireAuth())
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const products = yield* StorageProductsService
                return yield* products.putPolicy(input)
            })
    }

    @Implement(storageContract.policy.delete)
    removePolicy() {
        return procedure(storageContract.policy.delete)
            .use(requireAuth())
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const products = yield* StorageProductsService
                return yield* products.removePolicy(input)
            })
    }

    @Implement(storageContract.credentials.list)
    listCredentials() {
        return procedure(storageContract.credentials.list)
            .use(requireAuth())
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const products = yield* StorageProductsService
                return yield* products.listCredentials(input)
            })
    }

    @Implement(storageContract.credentials.rotate)
    rotateCredential() {
        return procedure(storageContract.credentials.rotate)
            .use(requireAuth())
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const products = yield* StorageProductsService
                return yield* products.rotateCredential(input)
            })
    }

    @Implement(storageContract.credentials.revoke)
    revokeCredential() {
        return procedure(storageContract.credentials.revoke)
            .use(requireAuth())
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const products = yield* StorageProductsService
                return yield* products.revokeCredential(input)
            })
    }
}
